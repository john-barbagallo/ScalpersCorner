// Trade Review Lab — ACCOUNT HISTORIES on this device: "Start fresh account" keeps every earlier account's history,
// archived, and starts an empty one. No React, no network, no console.
//
// Owner-ratified (2026-10-16): starting fresh is NOT a delete and does NOT touch the real broker / TakeProfitTrader
// account — it only changes which LOCAL history the Lab shows and imports into.
//
// Storage — no new financial model and no migration. Every history is exactly the device copy localHistory.js already
// keeps (the verified Trading History Archive v1 text, compare-and-swap writes, corruption checks, set-aside copies),
// each in its OWN database of the same signed-in user:
//   the original history  tcrl-<scope>                 (the database that already exists — untouched, same name)
//   every newer history   tcrl-<scope>-h-<16 hex>       (same stores, same record format, DB version 1)
// The ACCOUNT LIST is one extra record, id 'accounts', in the original database's 'history' store. The existing
// reader only ever reads the 'current' / 'previous' / 'legacy-decision' records, so the stored histories are read
// exactly as before. Until the trader first starts a fresh account (or names a history) NO account list exists and
// nothing is written: the one history is shown as "unnamed" (no silent migration).
//
// Account list record:
//   { id: 'accounts', registrySchema: 1, revision, activeId, updatedAt,
//     histories: [{ id, label, type, status: 'active'|'archived', createdAt, archivedAt, broker }] }
//   id      stable internal identity ('h-primary' for the original database, 'h-<16 hex>' otherwise) — never a name
//   label   what the trader calls it (names may repeat; the id tells them apart)
//   type    'tpt-eval' | 'tpt-pro' | 'other'
//   broker  null (not linked: the CSV carries no account number) or { accountId, name, linkedAt } chosen from the
//           broker's OWN account list while it was connected — never typed or guessed
// Every change is ONE readwrite transaction that refuses unless the stored revision is the one this tab read
// (another tab's change -> 'conflict', nothing written). Other tabs hear only { type: 'accounts', revision }.

import { openLocalHistory, loadLocal, writeLocal, defaultIdb, safeCheck, recordFingerprint, sealHistory, unsealHistory, readSeal } from './localHistory.js'
import { parseArchive, archiveFilename } from './archive.js'
import { deriveLab } from './index.js'
import { rateEvidenceStatus } from './feeRates.js'
import { PRIMARY_HISTORY_ID, isHistoryId, historyDbName, registryChannelName } from './storageScope.js'
import { tradingDayOf } from './time.js'

// V2.1: account labels compared as a person reads them — "Eval 2", "eval 2" and "Eval  2 " are one label (financial review L1)
const labelKey = (l) => String(l ?? '').trim().replace(/\s+/g, ' ').toLowerCase()

export { PRIMARY_HISTORY_ID, historyDbName }

export const REGISTRY_RECORD_ID = 'accounts'
// V2.2 EVALUATION LINKS — which cloud evaluation (workspace/evaluations.js) each history on this device belongs to. A
// SEPARATE record in the same store (id 'eval-links'): the V2.1 reader never reads it and the V2.1 writer never rewrites
// it, so running an older build keeps the links intact. { id, linksSchema: 1, revision, links: { [historyId]: evalId } }.
// A link, once made, is never changed to another evaluation (a history's records belong to one evaluation for ever).
export const LINKS_RECORD_ID = 'eval-links'
const EVAL_RE = /^e-[0-9a-f]{16}$/
export function validateLinks(rec) {
  if (rec === undefined || rec === null) return { links: {}, revision: 0 }
  if (!rec || typeof rec !== 'object' || rec.linksSchema !== 1 || !Number.isSafeInteger(rec.revision) || rec.revision < 1 || !rec.links || typeof rec.links !== 'object') return { error: 'the evaluation links on this device are not readable' }
  const links = {}
  for (const [h, e] of Object.entries(rec.links)) {
    if (!isHistoryId(h) || typeof e !== 'string' || !EVAL_RE.test(e)) return { error: 'the evaluation links on this device are malformed' }
    links[h] = e
  }
  return { links, revision: rec.revision }
}
export const REGISTRY_SCHEMA = 1
export const MAX_HISTORIES = 200
export const MAX_LABEL = 60
export const ACCOUNT_TYPES = [
  { value: 'tpt-eval', label: 'TPT Evaluation' },
  { value: 'tpt-pro', label: 'TPT PRO' },
  { value: 'other', label: 'Other' },
]
export const typeLabel = (t) => (ACCOUNT_TYPES.find((x) => x.value === t) || { label: 'Account type not set' }).label
const isIso = (v) => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v))

export function newHistoryId(rand = randomHex) { return 'h-' + rand(8) }
function randomHex(bytes) {
  const a = new Uint8Array(bytes)
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(a)
  else for (let i = 0; i < bytes; i++) a[i] = Math.floor(Math.random() * 256)
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// A name the trader typed: trimmed, inner whitespace collapsed. -> { label } | { error }
export function cleanLabel(raw) {
  const label = String(raw ?? '').replace(/\s+/g, ' ').trim()
  if (!label) return { error: 'Enter a name for the account.' }
  if (label.length > MAX_LABEL) return { error: `Use at most ${MAX_LABEL} characters.` }
  // '|' separates account and fill ids inside the history file, so it cannot be part of a name used for imports
  if (/[|\u0000-\u001f\u007f]/.test(label)) return { error: 'The name cannot contain "|" or control characters.' }
  return { label }
}

// The account list as it stands when nothing has been written yet: the original history, unnamed and active.
export function implicitRegistry() {
  return { revision: 0, activeId: PRIMARY_HISTORY_ID, implicit: true, histories: [{ id: PRIMARY_HISTORY_ID, label: null, type: null, status: 'active', createdAt: null, archivedAt: null, broker: null }] }
}

// Check a stored account list. -> { registry } | { error }. Never throws.
export function validateRegistry(rec) {
  try {
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return { error: 'the account list is not readable' }
    if (rec.registrySchema !== REGISTRY_SCHEMA) {
      return { error: Number.isSafeInteger(rec.registrySchema) && rec.registrySchema > REGISTRY_SCHEMA ? 'the account list was saved by a newer version of the cockpit' : 'the account list has an unknown format', newer: Number.isSafeInteger(rec.registrySchema) && rec.registrySchema > REGISTRY_SCHEMA }
    }
    if (!Number.isSafeInteger(rec.revision) || rec.revision < 1) return { error: 'the account list has no valid revision' }
    if (!Array.isArray(rec.histories) || !rec.histories.length || rec.histories.length > MAX_HISTORIES) return { error: 'the account list is empty or too long' }
    const ids = new Set()
    let active = 0
    const histories = []
    for (const h of rec.histories) {
      if (!h || typeof h !== 'object' || !isHistoryId(h.id) || ids.has(h.id)) return { error: 'an account in the list is malformed or repeated' }
      ids.add(h.id)
      const c = cleanLabel(h.label)
      if (c.error || c.label !== h.label) return { error: 'an account name in the list is malformed' }
      if (!ACCOUNT_TYPES.some((t) => t.value === h.type)) return { error: 'an account type in the list is malformed' }
      if (h.status !== 'active' && h.status !== 'archived') return { error: 'an account status in the list is malformed' }
      if (h.status === 'active') active++
      if (!(h.createdAt === null || isIso(h.createdAt))) return { error: 'an account creation time is malformed' }
      if (h.status === 'archived' ? !isIso(h.archivedAt) : h.archivedAt !== null) return { error: 'an account archive time is malformed' }
      const b = h.broker
      if (!(b === null || (b && typeof b === 'object' && typeof b.accountId === 'string' && b.accountId.length > 0 && b.accountId.length <= 40 && typeof b.name === 'string' && b.name.length <= 80 && isIso(b.linkedAt)))) return { error: 'an account broker link is malformed' }
      histories.push({ id: h.id, label: h.label, type: h.type, status: h.status, createdAt: h.createdAt, archivedAt: h.archivedAt, broker: b ? { accountId: b.accountId, name: b.name, linkedAt: b.linkedAt } : null })
    }
    if (active !== 1) return { error: 'the account list does not name exactly one current account' }
    if (!ids.has(rec.activeId) || histories.find((h) => h.id === rec.activeId).status !== 'active') return { error: 'the account list points at an account that is not current' }
    return { registry: { revision: rec.revision, activeId: rec.activeId, updatedAt: isIso(rec.updatedAt) ? rec.updatedAt : null, histories } }
  } catch { return { error: 'the account list could not be checked safely' } }
}

const reqP = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error) })

// -> Promise<{ kind: 'none' } | { kind: 'ok', registry } | { kind: 'corrupt'|'incompatible', message } | { kind: 'failed', message }>
export async function readRegistry(db) {
  try {
    const rec = await reqP(db.transaction(['history'], 'readonly').objectStore('history').get(REGISTRY_RECORD_ID))
    if (rec === undefined) return { kind: 'none' }
    const v = validateRegistry(rec)
    if (v.error) return { kind: v.newer ? 'incompatible' : 'corrupt', message: v.error, fingerprint: recordFingerprint(rec) }
    return { kind: 'ok', registry: v.registry }
  } catch { return { kind: 'failed', message: 'the browser could not read the account list' } }
}

// Compare-and-swap write of the whole account list. expectedRevision: the revision this tab read (0 = none yet).
// -> Promise<{ ok: true, revision } | { ok: false, reason: 'conflict'|'invalid'|'quota'|'failed', message }>
export function writeRegistry(db, { activeId, histories, updatedAt }, expectedRevision, { _onTx } = {}) {
  return new Promise((resolve) => {
    const rec = { id: REGISTRY_RECORD_ID, registrySchema: REGISTRY_SCHEMA, revision: (expectedRevision || 0) + 1, activeId, histories, updatedAt }
    const v = validateRegistry(rec)
    if (v.error) return resolve({ ok: false, reason: 'invalid', message: v.error })
    let tx
    try { tx = db.transaction(['history'], 'readwrite') } catch { return resolve({ ok: false, reason: 'failed', message: 'local storage is closed — reload the page' }) }
    let outcome = null
    const store = tx.objectStore('history')
    const g = store.get(REGISTRY_RECORD_ID)
    g.onsuccess = () => {
      const cur = g.result
      const curRev = cur === undefined ? 0 : cur && Number.isSafeInteger(cur.revision) && cur.revision > 0 && validateRegistry(cur).registry ? cur.revision : -1
      if (curRev !== (expectedRevision || 0)) {
        outcome = { ok: false, reason: 'conflict', message: curRev === -1 ? 'the account list on this device could not be read' : 'the account list was changed in another tab or window' }
        tx.abort()
        return
      }
      store.put(rec)
      if (_onTx) _onTx(tx) // test hook: interrupt the transaction before it commits
    }
    tx.oncomplete = () => resolve({ ok: true, revision: rec.revision })
    tx.onabort = () => {
      if (outcome) return resolve(outcome)
      const n = (tx.error && tx.error.name) || ''
      resolve(/Quota/i.test(n) ? { ok: false, reason: 'quota', message: 'browser storage is full — nothing was changed' } : { ok: false, reason: 'failed', message: 'the browser did not complete the change — nothing was changed' })
    }
  })
}

// What one stored history holds, for the account list (rebuilt from the verified archive, never from its claims).
// -> { kind: 'empty' } | { kind: 'ok', trips, firstDay, lastDay, grossCents|null, reconciled, feeDays, tradeDays, savedAt, revision, localRevision }
//    | { kind: 'corrupt'|'incompatible'|'failed', message }
export function summarise(restored, record) {
  const lab = deriveLab(restored.state)
  const days = [...new Set(lab.trips.map((t) => t.tradingDay))].sort()
  const fees = restored.state.external.dayFeesCents || {}
  return {
    kind: 'ok', trips: lab.trips.length, firstDay: days[0] ?? null, lastDay: days[days.length - 1] ?? null,
    reconciled: lab.recon.ok, grossCents: lab.recon.ok ? restored.manifest.grossCents : null,
    tradeDays: days.length, feeDays: days.filter((d) => fees[d] != null).length,
    ideas: restored.manifest.counts.ideas, savedAt: record.savedAt, revision: record.archiveRevision, localRevision: record.localRevision,
  }
}
async function withDb(idb, name, fn) {
  const o = await openLocalHistory(idb, name)
  if (!o.ok) return { kind: o.reason === 'incompatible' ? 'incompatible' : 'failed', message: o.message }
  try { return await fn(o.db) } finally { try { o.db.close() } catch { /* closed */ } }
}

// options: scope (storageScope.js), idb, now() -> Date, channelName (override for tests; null = none)
export function createHistoryManager({ scope = null, idb = defaultIdb(), now = () => new Date(), channelName } = {}) {
  const primaryName = historyDbName(scope, PRIMARY_HISTORY_ID)
  let db = null
  let closed = false
  let channel = null
  // noStorage: this browser offers no IndexedDB here at all (or no signed-in scope) — the one in-tab history is all
  // there can be. Any OTHER 'unavailable' (a timed-out open, a failed read) may hide an existing account list, so the
  // cockpit keeps the Lab closed and offers a retry rather than guessing which history is current.
  const noStorage = !(idb && typeof idb.open === 'function' && primaryName)
  let state = {
    phase: noStorage ? 'unavailable' : 'starting', // starting | ready | unavailable | corrupt | incompatible
    noStorage, registry: implicitRegistry(), message: noStorage ? 'this browser does not offer local storage here' : null, busy: false, externalChange: 0,
    links: {}, linksRevision: 0, linksError: null,
  }
  const listeners = new Set()
  const set = (patch) => { state = { ...state, ...patch }; for (const fn of listeners) fn(state) }

  const listen = () => {
    const name = channelName === undefined ? registryChannelName(scope) : channelName
    try { channel = name && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(name) : null } catch { channel = null }
    if (!channel) return
    channel.onmessage = (ev) => {
      const m = ev && ev.data
      if (!closed && m && m.type === 'eval-links' && Number.isSafeInteger(m.revision) && m.revision > state.linksRevision) { loadLinks(); return }
      if (closed || !m || m.type !== 'accounts' || !Number.isSafeInteger(m.revision) || m.revision <= state.registry.revision) return
      reload().then(() => { if (!closed) set({ externalChange: state.externalChange + 1 }) })
    }
  }
  let shownFp = null // fingerprint of the damaged list the trader was shown (rebuild replaces exactly that one)
  const apply = (r) => {
    if (r.kind === 'corrupt' || r.kind === 'incompatible') { shownFp = r.fingerprint || null; found() }
    if (r.kind === 'none') set({ phase: 'ready', registry: implicitRegistry(), message: null })
    else if (r.kind === 'ok') set({ phase: 'ready', registry: r.registry, message: null })
    else if (r.kind === 'failed') set({ phase: 'unavailable', message: r.message })
    else set({ phase: r.kind, message: r.message })
  }
  // Re-read the list (another tab changed it). A read that FAILS keeps the last list read — never a guess — after one
  // attempt on a fresh connection (another tab's upgrade may have closed this one).
  // -> true when the list was read now (false: kept the last one read, or closed)
  async function reload() {
    if (!db || closed) return false
    let r = await readRegistry(db)
    if (r.kind === 'failed') {
      const o = await openLocalHistory(idb, primaryName)
      if (closed) { if (o.ok) { try { o.db.close() } catch { /* closed */ } } return false }
      if (o.ok) { try { db.close() } catch { /* closed */ } db = o.db; r = await readRegistry(db) }
    }
    if (r.kind === 'failed') { set({ message: 'the account list could not be re-read; showing the last one read' }); return false }
    apply(r)
    await loadLinks()
    return true
  }
  // V2.2: read the evaluation links (never fails the Lab: an unreadable record = no links, reported in linksError)
  async function loadLinks() {
    if (!db || closed) return
    try {
      const rec = await reqP(db.transaction(['history'], 'readonly').objectStore('history').get(LINKS_RECORD_ID))
      const v = validateLinks(rec)
      set(v.error ? { links: {}, linksRevision: -1, linksError: v.error } : { links: v.links, linksRevision: v.revision, linksError: null })
    } catch { set({ links: {}, linksRevision: -1, linksError: 'the evaluation links on this device could not be read' }) }
  }
  // Add links { historyId: evalId } in ONE transaction. Refused ('conflict') if another tab changed the links since this
  // tab read them, or if a history is already linked to a DIFFERENT evaluation. -> { ok } | { ok: false, reason, message }
  function linkEvaluations(patch) {
    return new Promise((resolve) => {
      if (!db || closed) return resolve({ ok: false, reason: 'failed', message: 'local storage is not open' })
      if (state.linksRevision < 0) return resolve({ ok: false, reason: 'invalid', message: state.linksError || 'the evaluation links are not readable' })
      for (const [h, e] of Object.entries(patch || {})) if (!isHistoryId(h) || typeof e !== 'string' || !EVAL_RE.test(e)) return resolve({ ok: false, reason: 'invalid', message: 'a link is malformed' })
      let tx
      try { tx = db.transaction(['history'], 'readwrite') } catch { return resolve({ ok: false, reason: 'failed', message: 'local storage is closed — reload the page' }) }
      let outcome = null
      const store = tx.objectStore('history')
      const g = store.get(LINKS_RECORD_ID)
      g.onsuccess = () => {
        const v = validateLinks(g.result)
        if (v.error || v.revision !== state.linksRevision) { outcome = { ok: false, reason: 'conflict', message: 'the evaluation links were changed in another tab — reload and try again' }; tx.abort(); return }
        for (const [h, e] of Object.entries(patch)) {
          if (v.links[h] && v.links[h] !== e) { outcome = { ok: false, reason: 'conflict', message: 'a history on this device already belongs to another evaluation' }; tx.abort(); return }
        }
        const rec = { id: LINKS_RECORD_ID, linksSchema: 1, revision: v.revision + 1, links: { ...v.links, ...patch } }
        store.put(rec)
        outcome = { ok: true, revision: rec.revision, links: rec.links }
      }
      tx.oncomplete = () => {
        if (outcome && outcome.ok) { set({ links: outcome.links, linksRevision: outcome.revision, linksError: null }); try { if (channel) channel.postMessage({ type: 'eval-links', revision: outcome.revision }) } catch { /* closed */ } }
        resolve(outcome || { ok: false, reason: 'failed', message: 'the links could not be saved' })
      }
      tx.onabort = () => resolve(outcome || { ok: false, reason: 'failed', message: 'the links could not be saved' })
      tx.onerror = () => { /* onabort follows */ }
    })
  }
  // Try again after a failed start (e.g. another tab was upgrading the database).
  function retry() {
    if (closed || state.noStorage || state.phase !== 'unavailable') return Promise.resolve(state)
    started = null
    set({ phase: 'starting', message: null })
    return start()
  }

  let started = null
  function start() {
    return started || (started = (async () => {
      if (state.phase !== 'starting') return state
      const o = await openLocalHistory(idb, primaryName)
      if (closed) { if (o.ok) { try { o.db.close() } catch { /* closed */ } } return state }
      if (!o.ok) { set({ phase: o.reason === 'incompatible' ? 'incompatible' : 'unavailable', message: o.message }); return state }
      db = o.db
      apply(await readRegistry(db))
      await loadLinks()
      listen()
      return state
    })().catch(() => { set({ phase: 'unavailable', message: 'the account list could not be read safely' }); return state }))
  }

  const nameOf = (id) => historyDbName(scope, id)
  const find = (id) => state.registry.histories.find((h) => h.id === id) || null
  // Only histories in the list are ever opened (opening a database creates it). With a DAMAGED list, the histories this
  // user's scope actually has on the device (found by name, read-only) can still be downloaded — see found().
  let foundIds = []
  const known = (id) => (state.phase === 'ready' ? Boolean(find(id)) : (state.phase === 'corrupt' || state.phase === 'incompatible') && foundIds.includes(id))
  // -> the history ids of this scope present on the device (original + 'h-…'), for a damaged list. Never creates one.
  async function found() {
    const ids = [PRIMARY_HISTORY_ID]
    try {
      const list = typeof idb.databases === 'function' ? await idb.databases() : []
      const pre = primaryName + '-'
      for (const d of list) if (d && typeof d.name === 'string' && d.name.startsWith(pre) && /^h-[0-9a-f]{16}$/.test(d.name.slice(pre.length))) ids.push(d.name.slice(pre.length))
    } catch { /* listing unsupported: the original history only */ }
    foundIds = ids
    return ids
  }

  // One history's content summary (opens its database read-only in effect: nothing is written).
  function describe(id) {
    const name = nameOf(id)
    if (!name || !known(id)) return Promise.resolve({ kind: 'failed', message: 'local storage is unavailable' })
    return withDb(idb, name, async (hdb) => {
      const r = await loadLocal(hdb)
      if (r.kind === 'ok') return summarise(r.restored, r.record)
      return r.kind === 'empty' ? { kind: 'empty' } : { kind: r.kind, message: r.message }
    }).catch(() => ({ kind: 'failed', message: 'the history could not be read' }))
  }

  // The stored history file of one history, exactly as saved (it IS a Trading History Archive v1 — restorable with
  // "Restore trading history"). -> { ok: true, text, name } | { ok: false, message }
  function exportBackup(id) {
    const name = nameOf(id)
    if (!name || !known(id)) return Promise.resolve({ ok: false, message: 'local storage is unavailable' })
    return withDb(idb, name, async (hdb) => {
      const r = await loadLocal(hdb)
      if (r.kind === 'ok') return { ok: true, text: r.record.archiveText, name: archiveFilename(r.record.savedAt, r.record.archiveRevision) }
      if (r.kind === 'empty') return { ok: false, message: 'this history has nothing saved yet' }
      return { ok: false, message: `this history cannot be read (${r.message}) — open it in the Lab to download the unreadable copy` }
    }).then((r) => (r.kind ? { ok: false, message: r.message } : r)).catch(() => ({ ok: false, message: 'the history could not be read' }))
  }

  // Fill pairs of a CSV that are already in ANOTHER history of this user. Evidence for the trader to decide on —
  // never used to choose a destination (the CSV has no account number, so it proves nothing about ownership).
  // Fails CLOSED: a history that cannot be read is reported as unchecked (the import then waits too).
  // lotKeys: 'buyFillId|sellFillId' strings. -> [{ id, label, status, matches } | { id, label, status, unchecked: true }]
  const keyCache = new Map() // database name -> { rev, sha, keys: Set } (a history's fill pairs, by its stored revision)
  // V2.2 MIGRATION EVIDENCE for one history on this device: the fills its saved rows hold ('label|fillId', label as a person
  // reads it) and the label+trading days it has trades on ('label|YYYY-MM-DD'). Read-only. -> { fills, labelDays } | null
  async function evidenceOf(id) {
    if (!known(id)) return null
    return withDb(idb, nameOf(id), async (hdb) => {
      const rec = await new Promise((res, rej) => { const g = hdb.transaction(['history'], 'readonly').objectStore('history').get('current'); g.onsuccess = () => res(g.result); g.onerror = () => rej(g.error) })
      if (rec === undefined) return { fills: new Set(), labelDays: new Set() }
      const c = safeCheck(rec)
      if (c.kind !== 'ok') return null
      const fills = new Set(), labelDays = new Set()
      for (const l of Object.values(c.restored.state.lots)) {
        if (typeof l.accountLabel !== 'string') continue
        const k = labelKey(l.accountLabel)
        for (const f of [l.buyFillId, l.sellFillId]) if (f != null && f !== '') fills.add(k + '|' + String(f))
        if (Number.isFinite(l.exitMs)) labelDays.add(k + '|' + tradingDayOf(l.exitMs))
      }
      return { fills, labelDays }
    }).then((r) => (r && r.kind ? null : r)).catch(() => null)
  }
  // 2026-11-12 fee reuse: the ACTIVE fee rates of every OTHER listed history of this signed-in user on this device (read-only).
  // A history that cannot be read or checked is skipped (never guessed). -> [{ historyId, label, status, rates }]
  async function ratesElsewhere(exceptId) {
    if (state.phase !== 'ready') return []
    const out = []
    for (const h of state.registry.histories) {
      if (h.id === exceptId || !known(h.id)) continue
      const rates = await withDb(idb, nameOf(h.id), async (hdb) => {
        const rec = await new Promise((res, rej) => { const g = hdb.transaction(['history'], 'readonly').objectStore('history').get('current'); g.onsuccess = () => res(g.result); g.onerror = () => rej(g.error) })
        if (rec === undefined) return []
        const c = safeCheck(rec)
        if (c.kind !== 'ok') return null
        const st = c.restored.state
        const act = (st.feeRates || []).filter((r) => r.status === 'active')
        if (!act.some((r) => r.source === 'calibrated')) return act
        const lab = deriveLab(st)
        return act.map((r) => (r.source === 'calibrated' ? { ...r, evidenceOk: rateEvidenceStatus(r, lab, st).ok } : r))
      }).then((r) => (r && !r.kind ? r : null)).catch(() => null)
      if (rates && rates.length) out.push({ historyId: h.id, label: h.label || '', status: h.status || null, rates })
    }
    return out
  }
  async function fillKeysOf(name) {
    return withDb(idb, name, async (hdb) => {
      const rec = await new Promise((res, rej) => { const g = hdb.transaction(['history'], 'readonly').objectStore('history').get('current'); g.onsuccess = () => res(g.result); g.onerror = () => rej(g.error) })
      if (rec === undefined) return { keys: new Set(), lastDays: new Map() }
      const hit = keyCache.get(name)
      if (hit && rec && hit.rev === rec.localRevision && hit.sha === rec.payloadSha256) return { keys: hit.keys, lastDays: hit.lastDays }
      const c = safeCheck(rec)
      if (c.kind !== 'ok') return { unchecked: true }
      const lots = Object.values(c.restored.state.lots)
      const keys = new Set(lots.map((l) => l.lotKey))
      // V2.1: the LAST trading day of each account label in this history (its evaluation's period, from its own rows)
      const lastDays = new Map()
      for (const l of lots) {
        if (typeof l.accountLabel !== 'string' || !Number.isFinite(l.exitMs)) continue
        const d = tradingDayOf(l.exitMs), k = labelKey(l.accountLabel)
        if (!lastDays.has(k) || lastDays.get(k) < d) lastDays.set(k, d)
      }
      keyCache.set(name, { rev: rec.localRevision, sha: rec.payloadSha256, keys, lastDays })
      return { keys, lastDays }
    }).then((r) => (r.kind ? { unchecked: true } : r)).catch(() => ({ unchecked: true }))
  }
  // V2.1 incoming: { accountLabel, days: [trading day of each incoming row] } — rows under the SAME account label dated on or
  // before an ARCHIVED history's last trading day for that label are reported too (overlap: { accountLabel, lastDay, rows }):
  // one account is not in two evaluations at once, so they are most likely the archived evaluation's trades (a reused label).
  async function findElsewhere(lotKeys, exceptId, incoming = null) {
    if (state.phase !== 'ready' || !lotKeys.length) return []
    const out = []
    for (const h of state.registry.histories) {
      if (h.id === exceptId) continue
      const label = h.label || 'your earlier history'
      const r = await fillKeysOf(nameOf(h.id))
      if (r.unchecked) { out.push({ id: h.id, label, status: h.status, unchecked: true }); continue }
      let matches = 0
      for (const k of lotKeys) if (r.keys.has(k)) matches++
      let overlap = null
      const last = incoming && h.status === 'archived' && r.lastDays ? r.lastDays.get(labelKey(incoming.accountLabel)) : undefined
      if (last && Array.isArray(incoming.days)) {
        const rows = incoming.days.filter((d) => typeof d === 'string' && d <= last).length
        if (rows) overlap = { accountLabel: incoming.accountLabel, lastDay: last, rows }
      }
      if (matches || overlap) out.push({ id: h.id, label, status: h.status, matches, ...(overlap ? { overlap } : {}) })
    }
    return out
  }

  // Is this history STILL the current one? Re-reads the list first (another tab may have started a fresh account).
  // Fails CLOSED: a list that could not be re-read now answers "no" (the import waits; nothing lands on a stale answer).
  async function isCurrent(id) {
    const fresh = await reload()
    return fresh === true && state.phase === 'ready' && state.registry.activeId === id
  }

  // ---- changes to the account list (each one compare-and-swap; nothing partial) -------------------------------
  const busy = async (fn) => {
    if (state.busy) return { ok: false, message: 'another account change is still running' }
    set({ busy: true })
    try { return await fn() } catch { return { ok: false, message: 'the change could not be completed safely — nothing was changed' } } finally { if (!closed) set({ busy: false }) }
  }
  const announce = (revision) => { try { if (channel) channel.postMessage({ type: 'accounts', revision }) } catch { /* no other tabs */ } }
  const histOut = (hs) => hs.map((h) => ({ id: h.id, label: h.label, type: h.type, status: h.status, createdAt: h.createdAt, archivedAt: h.archivedAt, broker: h.broker }))
  async function commit(histories, activeId, expected, _opts = {}) {
    const res = await writeRegistry(db, { activeId, histories: histOut(histories), updatedAt: now().toISOString() }, expected, _opts)
    if (!res.ok) { if (res.reason === 'conflict') await reload(); return res }
    // verify what is now stored, then tell other tabs
    const back = await readRegistry(db)
    if (back.kind !== 'ok' || back.registry.revision < res.revision || (back.registry.revision === res.revision && back.registry.activeId !== activeId)) { await reload(); return { ok: false, reason: 'verify', message: 'the account list did not read back as written — the change may or may not have been saved; check the list below' } }
    set({ registry: back.registry })
    announce(res.revision)
    return { ok: true, revision: res.revision }
  }

  // START FRESH ACCOUNT. input: { label, type, broker?, previousLabel?, previousType? } (previous*: names the current
  // history when it has none yet). flushLab: () => Promise<{ ok, localRevision?, historyId?, message? }> — finishes the
  // Lab's pending saves first (labBridge.js). Steps, in order; any failure leaves the current history active and unchanged:
  //   1 the Lab's pending saves complete  2 the current history reads back verified and holds what the Lab saved
  //   3 the new history's database is created and is empty  4 ONE account-list write: old -> archived, new -> active
  //   5 the list reads back as written. -> { ok: true, id } | { ok: false, step, message }
  function startFresh(input, flushLab, _opts = {}) {
    return busy(async () => {
      if (state.phase !== 'ready' || !db) return { ok: false, step: 'ready', message: state.phase === 'unavailable' ? 'this browser is not keeping histories on this device, so the current one could not be kept safely' : `the account list cannot be used (${state.message || state.phase})` }
      const lab = cleanLabel(input.label)
      if (lab.error) return { ok: false, step: 'input', message: lab.error }
      if (!ACCOUNT_TYPES.some((t) => t.value === input.type)) return { ok: false, step: 'input', message: 'Choose the account type.' }
      const reg = state.registry
      const active = reg.histories.find((h) => h.id === reg.activeId)
      let prevLabel = active.label, prevType = active.type
      if (!prevLabel) {
        const p = cleanLabel(input.previousLabel)
        if (p.error) return { ok: false, step: 'input', message: `Name for the current history: ${p.error}` }
        prevLabel = p.label
        prevType = ACCOUNT_TYPES.some((t) => t.value === input.previousType) ? input.previousType : 'other'
      }
      // 1 pending saves
      const f = flushLab ? await flushLab() : { ok: true, localRevision: null }
      if (!f || !f.ok) return { ok: false, step: 'flush', message: (f && f.message) || 'the Lab could not finish saving' }
      // 2 the current history is readable and holds at least what the Lab saved
      const cur = await withDb(idb, nameOf(active.id), (hdb) => loadLocal(hdb))
      if (cur.kind !== 'ok' && cur.kind !== 'empty') return { ok: false, step: 'verify-current', message: `the current history cannot be read (${cur.message || cur.kind}) — fix it in the Lab first; nothing was changed` }
      if (f.historyId === active.id && Number.isSafeInteger(f.localRevision) && f.localRevision > 0 && (cur.kind !== 'ok' || cur.record.localRevision < f.localRevision)) {
        return { ok: false, step: 'verify-current', message: 'the current history on this device does not yet hold the latest changes — try again' }
      }
      // 2b seal the old history in ITS OWN database (localHistory.js), only while it still holds exactly the verified copy:
      //    from here on no tab can save into it, however stale its view. Undone below if the switch does not complete.
      const t = now().toISOString()
      const sealId = 'seal-' + newHistoryId().slice(2)
      const sealed = await withDb(idb, nameOf(active.id), (hdb) => sealHistory(hdb, { expectedRevision: cur.kind === 'ok' ? cur.record.localRevision : 0, sealId, sealedAt: t }))
      if (!sealed.ok) return { ok: false, step: 'seal', message: `${sealed.message || 'the current history could not be archived'}; nothing was changed` }
      const unseal = () => withDb(idb, nameOf(active.id), (hdb) => unsealHistory(hdb, sealId)).catch(() => false)
      // 3 the new history's own database, empty
      const id = (_opts.newId || newHistoryId)()
      const fresh = await withDb(idb, nameOf(id), (hdb) => loadLocal(hdb))
      if (fresh.kind !== 'empty') {
        if (fresh.kind === 'failed') { try { idb.deleteDatabase(nameOf(id)) } catch { /* left unlisted */ } } // ours, never listed
        const back = await unseal()
        return { ok: false, step: 'create', message: back === true ? 'a new history could not be created on this device — nothing was changed' : 'a new history could not be created, and the current one could not be reopened — reload the page; your history is intact' }
      }
      // 4 one compare-and-swap write of the account list, 5 read back
      const histories = reg.histories.map((h) => (h.id === active.id ? { ...h, label: prevLabel, type: prevType, status: 'archived', archivedAt: t } : h))
      histories.push({ id, label: lab.label, type: input.type, status: 'active', createdAt: t, archivedAt: null, broker: input.broker || null })
      const c = await commit(histories, id, reg.revision, _opts)
      // not switched: the empty database created in step 3 is removed again (it was verified empty and is listed nowhere)
      // and the old history is reopened (its seal undone) — unless the list may in fact hold the switch (uncertain)
      if (!c.ok && c.reason !== 'verify') { try { idb.deleteDatabase(nameOf(id)) } catch { /* left empty and unlisted */ } await unseal() }
      // uncertain read-back: undo only when a FRESH read shows the old history still current
      if (!c.ok && c.reason === 'verify') { const fr = await reload(); if (fr && state.phase === 'ready' && state.registry.activeId === active.id) await unseal() }
      if (c.ok) await withDb(idb, nameOf(active.id), (hdb) => sealHistory(hdb, { expectedRevision: null, sealId, sealedAt: t })).catch(() => null) // 'already' is the normal case
      if (!c.ok) return { ok: false, step: 'switch', uncertain: c.reason === 'verify', message: c.reason === 'conflict' ? 'the accounts were changed in another tab or window — check the list and try again; nothing was changed here' : c.reason === 'verify' ? c.message : `${c.message}; the current history is unchanged` }
      return { ok: true, id }
    })
  }

  // The archive identity a listed history holds now: { archiveId, payloadSha256, revision } | null (empty / unreadable)
  function identityOf(id) {
    return withDb(idb, nameOf(id), async (hdb) => {
      const rec = await new Promise((res, rej) => { const g = hdb.transaction(['history'], 'readonly').objectStore('history').get('current'); g.onsuccess = () => res(g.result); g.onerror = () => rej(g.error) })
      if (rec === undefined) return null // empty: holds no archive
      const c = safeCheck(rec)
      return c.kind === 'ok' ? { archiveId: rec.archiveId, payloadSha256: rec.payloadSha256, revision: rec.archiveRevision } : { unchecked: true }
    }).then((r) => (r && r.kind ? { unchecked: true } : r)).catch(() => ({ unchecked: true }))
  }

  // Reopen a history the account list still names as CURRENT but whose database is sealed (a Start fresh that could
  // not be completed or rolled back). Only on the trader's request, and only after a fresh read of the list says so.
  async function reopen(id) {
    const fresh = await reload()
    if (!fresh || state.phase !== 'ready' || state.registry.activeId !== id) return { ok: false, message: 'that history is archived in the account list, so it stays read-only' }
    const seal = await withDb(idb, nameOf(id), (hdb) => readSeal(hdb)).catch(() => ({ failed: true }))
    if (!seal || seal.failed || seal.kind) return { ok: false, message: 'the history could not be read just now — try again (keep this tab open: your changes are held here)' }
    if (!seal.sealed) return { ok: true } // already open again (e.g. the switch that sealed it was rolled back)
    const done = await withDb(idb, nameOf(id), (hdb) => unsealHistory(hdb, seal.sealId)).catch(() => false)
    if (done !== true) return { ok: false, message: 'it could not be reopened just now — try again (keep this tab open: your changes are held here)' }
    // a Start fresh elsewhere may have archived it meanwhile: if so, seal it again (it stays read-only)
    const after = await reload()
    if (!after || state.registry.activeId !== id) {
      await withDb(idb, nameOf(id), (hdb) => sealHistory(hdb, { expectedRevision: null, sealId: seal.sealId || 'seal-reopen', sealedAt: now().toISOString() })).catch(() => null)
      return { ok: false, message: 'it was archived in another tab meanwhile, so it stays read-only' }
    }
    return { ok: true }
  }

  // Rename / retype one history (or name the original one). -> { ok } | { ok: false, message }
  function editHistory(id, { label, type }) {
    return busy(async () => {
      if (state.phase !== 'ready' || !db) return { ok: false, message: 'the account list cannot be changed right now' }
      const c = cleanLabel(label)
      if (c.error) return { ok: false, message: c.error }
      if (!ACCOUNT_TYPES.some((t) => t.value === type)) return { ok: false, message: 'Choose the account type.' }
      const reg = state.registry
      if (!reg.histories.some((h) => h.id === id)) return { ok: false, message: 'that history is not in the list' }
      const r = await commit(reg.histories.map((h) => (h.id === id ? { ...h, label: c.label, type } : h)), reg.activeId, reg.revision)
      return r.ok ? { ok: true } : { ok: false, message: r.message }
    })
  }

  // Bring a history BACKUP FILE back as an archived history of its own (never merged into the current one).
  // text: the file's content. -> { ok: true, id } | { ok: false, message }
  // previousLabel: names the current history when it has no name yet (the list is then written for the first time).
  // The same archive (same archive id AND same content) already listed -> { ok: false, duplicate: { id, label, status } }
  // (offer "Open existing" / "Cancel"); a DIFFERENT version of a listed history (same archive id, other content) ->
  // { ok: false, conflict: { id, label, status, storedRevision, fileRevision } } unless keepSeparate (an explicit choice to
  // keep both). Matching is by archive identity only — never by name.
  function restoreAsArchived(text, { label, type = 'other', previousLabel, keepSeparate = false, _afterCheck } = {}) {
    return busy(async () => {
      if (state.phase !== 'ready' || !db) return { ok: false, message: 'the account list cannot be changed right now' }
      const p = parseArchive(text)
      if (p.error) return { ok: false, message: `the file was not restored — ${p.error}` }
      const fm = p.restored.meta
      const reg = state.registry // the list the duplicate check is made against — and the one the write must still find
      let conflict = null
      for (const hh of reg.histories) {
        const ident = await identityOf(hh.id)
        // a listed history whose identity cannot be read could BE this backup: never added without asking (fails closed)
        if (ident && ident.unchecked) { conflict = conflict || { id: hh.id, label: hh.label || 'your trading history (unnamed)', status: hh.status, unchecked: true }; continue }
        if (!ident || ident.archiveId !== fm.archiveId) continue
        const who = { id: hh.id, label: hh.label || 'your trading history (unnamed)', status: hh.status }
        if (ident.payloadSha256 === fm.payloadSha256) return { ok: false, duplicate: who, message: `this backup is already here as “${who.label}”` }
        conflict = conflict || { ...who, storedRevision: ident.revision, fileRevision: fm.revision }
      }
      if (_afterCheck) await _afterCheck() // test hook: another tab acts between the duplicate check and the write
      if (conflict && !keepSeparate) return { ok: false, conflict, message: conflict.unchecked ? `“${conflict.label}” could not be checked, so this backup may already be here` : `this backup is a different version of “${conflict.label}”` }
      const c = cleanLabel(label)
      if (c.error) return { ok: false, message: c.error }
      let prev = null
      if (state.registry.implicit) {
        const p0 = cleanLabel(previousLabel)
        if (p0.error) return { ok: false, message: `Name for your current history: ${p0.error}` }
        prev = p0.label
      }
      const id = newHistoryId()
      const t = now().toISOString()
      const m = p.restored.meta
      const written = await withDb(idb, nameOf(id), async (hdb) => {
        const e = await loadLocal(hdb)
        if (e.kind !== 'empty') return { ok: false, message: 'a new history could not be created on this device' }
        return writeLocal(hdb, { expectedRevision: 0, archiveText: String(text), archiveId: m.archiveId, archiveRevision: m.revision, payloadSha256: m.payloadSha256, savedAt: m.savedAt, tabId: null })
      })
      if (!written.ok) {
        try { idb.deleteDatabase(nameOf(id)) } catch { /* left unlisted */ } // ours, never listed
        return { ok: false, message: `the file was not restored — ${written.message || 'it could not be saved on this device'}` }
      }
      // archived from the start: sealed in its own database before it is listed
      const rs = await withDb(idb, nameOf(id), (hdb) => sealHistory(hdb, { expectedRevision: written.localRevision, sealId: 'seal-' + id.slice(2), sealedAt: t }))
      if (!rs.ok) { try { idb.deleteDatabase(nameOf(id)) } catch { /* left unlisted */ } return { ok: false, message: 'the file was not restored — it could not be archived on this device' } }
      let histories = reg.histories
      if (reg.implicit) histories = histories.map((h) => (h.id === PRIMARY_HISTORY_ID ? { ...h, label: prev, type: 'other' } : h))
      const r = await commit([...histories, { id, label: c.label, type: ACCOUNT_TYPES.some((x) => x.value === type) ? type : 'other', status: 'archived', createdAt: t, archivedAt: t, broker: null }], reg.activeId, reg.revision)
      if (r.ok) return { ok: true, id }
      // not listed: remove the copy just written from the trader's own file (the file itself is untouched) — unless the
      // list may in fact hold it (an uncertain read-back)
      if (r.reason !== 'verify') { try { idb.deleteDatabase(nameOf(id)) } catch { /* left unlisted; harmless */ } }
      return { ok: false, message: r.message }
    })
  }

  // A DAMAGED (or newer-version) account list: set it aside — kept, never deleted — and write a new list naming every
  // history found on the device as ARCHIVED plus one new, empty current history (the cockpit does not guess which one was
  // current). Only while the damaged record is still exactly the one shown (fingerprint). -> { ok, id } | { ok: false, message }
  function rebuildDamagedList({ label = 'New account', type = 'other' } = {}) {
    return busy(async () => {
      if ((state.phase !== 'corrupt' && state.phase !== 'incompatible') || !db) return { ok: false, message: 'the account list cannot be rebuilt right now — reload the page' }
      if (!shownFp) return { ok: false, message: 'the damaged list cannot be identified safely, so it is not replaced — download your histories and ask for help' }
      const c = cleanLabel(label)
      if (c.error) return { ok: false, message: c.error }
      const ids = await found()
      const t0 = now().toISOString()
      for (const hid of ids) {
        const s = await withDb(idb, nameOf(hid), (hdb) => sealHistory(hdb, { expectedRevision: null, sealId: 'seal-rebuild', sealedAt: t0 }))
        if (!s.ok && s.reason !== 'already') return { ok: false, message: `a history found on this device could not be archived (${s.message || 'storage error'}) — nothing was rebuilt` }
      }
      const id = newHistoryId()
      const fresh = await withDb(idb, nameOf(id), (hdb) => loadLocal(hdb))
      if (fresh.kind !== 'empty') return { ok: false, message: 'a new history could not be created on this device' }
      const t = now().toISOString()
      const histories = ids.map((hid, i) => ({ id: hid, label: hid === PRIMARY_HISTORY_ID ? 'Original history' : `Recovered history ${i}`, type: 'other', status: 'archived', createdAt: null, archivedAt: t, broker: null }))
      histories.push({ id, label: c.label, type: ACCOUNT_TYPES.some((x) => x.value === type) ? type : 'other', status: 'active', createdAt: t, archivedAt: null, broker: null })
      const res = await new Promise((resolve) => {
        let tx
        try { tx = db.transaction(['history'], 'readwrite') } catch { return resolve({ ok: false, message: 'local storage is closed — reload the page' }) }
        const store = tx.objectStore('history')
        const g = store.get(REGISTRY_RECORD_ID)
        let outcome = null
        g.onsuccess = () => {
          const cur = g.result
          if (cur === undefined || recordFingerprint(cur) !== shownFp) { outcome = { ok: false, message: 'the account list changed in another tab — reload the page' }; tx.abort(); return }
          store.put({ id: `${REGISTRY_RECORD_ID}-set-aside-${t}`, setAsideAt: t, record: cur }) // kept, never deleted
          const prevRev = Number.isSafeInteger(cur.revision) && cur.revision > 0 ? cur.revision : 0
          store.put({ id: REGISTRY_RECORD_ID, registrySchema: REGISTRY_SCHEMA, revision: prevRev + 1, activeId: id, histories, updatedAt: t })
        }
        tx.oncomplete = () => resolve({ ok: true })
        tx.onabort = () => resolve(outcome || { ok: false, message: 'the browser did not complete the change — nothing was changed' })
      })
      if (!res.ok) { try { idb.deleteDatabase(nameOf(id)) } catch { /* left empty */ } return res }
      apply(await readRegistry(db))
      announce(state.registry.revision)
      return { ok: true, id }
    })
  }

  return {
    start, reload, retry, found, rebuildDamagedList, reopen, identityOf, describe, exportBackup, findElsewhere, isCurrent, startFresh, editHistory, restoreAsArchived, find, linkEvaluations, evidenceOf, ratesElsewhere,
    dbName: nameOf,
    get state() { return state },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    close() {
      if (closed) return
      closed = true
      listeners.clear()
      try { if (channel) { channel.onmessage = null; channel.close() } } catch { /* closed */ }
      try { if (db) db.close() } catch { /* closed */ }
      db = null
    },
    get closed() { return closed },
  }
}
