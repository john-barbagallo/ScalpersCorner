// ERASE — this device's Lab histories (IndexedDB). No React, no network, no console.
//
// Scope: ONLY the signed-in user's partition (storageScope.js): tcrl-<scope> (original history + account list) and
// tcrl-<scope>-h-<16 hex> (every later history). Another sign-in's partition on the same browser has a different
// digest and is never listed, opened or deleted here. The unscoped legacy copy is touched only when the owner opts in.
//
// Inventory and verification open a database WITHOUT creating it (an absent database is aborted in its upgrade, so a
// count never creates storage). Deletion is indexedDB.deleteDatabase: other tabs' connections receive `versionchange`
// and close (localHistory.js closes on it), then the delete runs. A tab that does not let go leaves the request
// 'blocked' — reported, never counted as erased; the queued delete still finishes when that tab closes, and a retry
// (or the verification) reads the truth.
//
// The ERASE TOMBSTONE lives in its own database tcrl-<scope>-erase (store 'erase', record 'epoch'), which the erase
// never deletes: { id: 'epoch', eraseId, phase: 'erasing'|'done', startedAt, finishedAt, receipt } — the receipt is
// content-free (catalog.js). Every tab of the scope compares it with the epoch it started under (guard.js), so a
// stale tab — even one that missed the broadcast while asleep — locks instead of writing old trades back.

import { parseArchive } from '../review/archive.js'
import { scopeDbName, isScope, chartsDbName } from '../review/storageScope.js'
import { LEGACY_DB_NAME } from '../review/localHistory.js'
import { sha256Hex } from '../review/sha256.js'

export const DELETE_BLOCKED_MS = 4000
const HID = /^h-[0-9a-f]{16}$/
const reqP = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error) })

export const tombstoneDbName = (scope) => (isScope(scope) ? `${scopeDbName(scope)}-erase` : null)
export const eraseChannelName = tombstoneDbName

// Open an EXISTING database (never creates one). -> Promise<{ db } | { absent: true } | { failed: true }>
export function openExisting(idb, name, timeoutMs = 8000) {
  return new Promise((done) => {
    let settled = false
    const finish = (r) => {
      if (settled) { if (r.db) { try { r.db.close() } catch { /* closed */ } } return }
      settled = true; clearTimeout(timer); done(r)
    }
    const timer = setTimeout(() => finish({ failed: true }), timeoutMs)
    let req
    try { req = idb.open(name) } catch { return finish({ failed: true }) }
    let absent = false
    req.onupgradeneeded = (ev) => { if (ev.oldVersion === 0) { absent = true; try { req.transaction.abort() } catch { /* aborting */ } } }
    req.onerror = (ev) => { if (ev && typeof ev.preventDefault === 'function') ev.preventDefault(); finish(absent ? { absent: true } : { failed: true }) }
    req.onsuccess = () => {
      const db = req.result
      if (absent) { try { db.close() } catch { /* closed */ } return finish({ absent: true }) }
      db.onversionchange = () => { try { db.close() } catch { /* closed */ } }
      finish({ db })
    }
  })
}

// The database names of THIS scope's Lab histories (and its chart attachments) present on the device. Uses indexedDB.databases(); where that is
// not offered, the original database plus every history its account list names. -> Promise<{ names } | { failed }>
export async function listScopeDatabases(idb, scope) {
  const base = scopeDbName(scope)
  if (!base || !idb) return { failed: true }
  const names = new Set()
  // the scope's chart attachments (review/chartAttachmentStore.js) go with its Lab histories: listed, counted, erased
  const charts = chartsDbName(scope)
  let listed = false
  if (typeof idb.databases === 'function') {
    try {
      const list = await idb.databases()
      listed = Array.isArray(list)
      for (const d of list || []) {
        const n = d && d.name
        if (typeof n !== 'string') continue
        if (n === base || n === charts || (n.startsWith(base + '-') && HID.test(n.slice(base.length + 1)))) names.add(n)
      }
    } catch { listed = false }
  }
  // the account list can name histories the listing missed (or the listing is unsupported): read it, never create
  const o = await openExisting(idb, base)
  if (o.failed && !listed) return { failed: true }
  if (!listed) {
    const ch = await openExisting(idb, charts)
    if (ch.failed) return { failed: true }
    if (ch.db) { names.add(charts); try { ch.db.close() } catch { /* closed */ } }
  }
  if (o.db) {
    names.add(base)
    try {
      if (o.db.objectStoreNames.contains('history')) {
        const reg = await reqP(o.db.transaction(['history'], 'readonly').objectStore('history').get('accounts'))
        for (const h of (reg && Array.isArray(reg.histories) ? reg.histories : [])) if (h && HID.test(String(h.id))) names.add(`${base}-${h.id}`)
      }
    } catch { /* an unreadable list adds nothing; the listing still counts */ }
    try { o.db.close() } catch { /* closed */ }
  }
  return { names: [...names].sort() }
}

// Content-free counts of one Lab database. -> { exists, records, histories, trips, lots, imports, ideas, notes, setAside, unreadable }
// `records` = every stored record (history store + set-aside store) — what "empty" is verified against.
export async function countDb(idb, name) {
  const o = await openExisting(idb, name)
  if (o.failed) return { failed: true }
  if (o.absent) return { exists: false, records: 0, histories: 0, trips: 0, lots: 0, imports: 0, ideas: 0, notes: 0, setAside: 0, unreadable: 0 }
  const db = o.db
  try {
    const stores = [...db.objectStoreNames]
    const c = { exists: true, records: 0, histories: 0, trips: 0, lots: 0, imports: 0, ideas: 0, notes: 0, setAside: 0, unreadable: 0 }
    if (!stores.length) return c
    const tx = db.transaction(stores, 'readonly')
    for (const s of stores) c.records += await reqP(tx.objectStore(s).count())
    if (stores.includes('quarantine')) c.setAside = await reqP(tx.objectStore('quarantine').count())
    c.ident = `${c.records}:${c.setAside}:-:-` // any layout: record counts at least (refined below for a Lab history)
    if (stores.includes('history')) {
      const cur = await reqP(tx.objectStore('history').get('current'))
      // content-free identity of what is stored (revision + digest + record counts), compared in memory only — so a
      // change that keeps the record count (another tab's import into 'current') is still seen as a change
      c.ident = `${c.records}:${c.setAside}:${cur && Number.isSafeInteger(cur.localRevision) ? cur.localRevision : '-'}:${cur && typeof cur.payloadSha256 === 'string' ? cur.payloadSha256 : '-'}`
      if (cur !== undefined) {
        c.histories = 1
        let p = null
        try { p = cur && typeof cur.archiveText === 'string' ? parseArchive(cur.archiveText) : null } catch { p = null }
        const m = p && !p.error && p.restored && p.restored.manifest
        if (m && m.counts) { c.trips = m.counts.trips; c.lots = m.counts.lots; c.imports = m.counts.imports; c.ideas = m.counts.ideas; c.notes = m.counts.tripNotes }
        else c.unreadable = 1
      }
    }
    return c
  } catch { return { failed: true } } finally { try { db.close() } catch { /* closed */ } }
}

const SUM_KEYS = ['records', 'histories', 'trips', 'lots', 'imports', 'ideas', 'notes', 'setAside', 'unreadable']
// Inventory of this scope's Lab histories (+ the legacy copy, reported separately). Never creates storage.
// -> { histories: { count, databases, ...sums } | { failed }, legacy: { count, ...} | { failed } }
export async function inventoryLocal(idb, scope) {
  const out = {}
  const l = await listScopeDatabases(idb, scope)
  if (l.failed) out.histories = { failed: true, count: null }
  else {
    const sum = Object.fromEntries(SUM_KEYS.map((k) => [k, 0]))
    let failed = false
    const idents = []
    for (const n of l.names) {
      const c = await countDb(idb, n)
      if (c.failed) { failed = true; continue }
      for (const k of SUM_KEYS) sum[k] += c[k]
      idents.push(`${n}|${c.ident ?? 'empty'}`)
    }
    out.histories = failed ? { failed: true, count: null, databases: l.names.length } : { count: sum.records, databases: l.names.length, ...sum, fingerprint: sha256Hex(idents.sort().join('|')) }
  }
  const lg = await legacyPresent(idb)
  if (lg === null) out.legacy = { failed: true, count: null }
  else if (!lg) out.legacy = { count: 0, records: 0 }
  else { const c = await countDb(idb, LEGACY_DB_NAME); out.legacy = c.failed ? { failed: true, count: null } : { count: c.records, ...c, fingerprint: sha256Hex(String(c.ident)) } }
  return out
}
async function legacyPresent(idb) {
  if (typeof idb.databases === 'function') {
    try { const list = await idb.databases(); return Array.isArray(list) && list.some((d) => d && d.name === LEGACY_DB_NAME) } catch { /* fall through */ }
  }
  const o = await openExisting(idb, LEGACY_DB_NAME)
  if (o.failed) return null
  if (o.db) { try { o.db.close() } catch { /* closed */ } return true }
  return false
}

// Delete one database. -> Promise<{ ok: true } | { ok: false, reason: 'blocked'|'failed' }>
// 'blocked': another tab holds it open past timeoutMs. The request stays queued and completes when that tab closes.
export function deleteDb(idb, name, timeoutMs = DELETE_BLOCKED_MS) {
  return new Promise((done) => {
    let settled = false
    const finish = (r) => { if (!settled) { settled = true; clearTimeout(timer); done(r) } }
    let timer = null
    let req
    try { req = idb.deleteDatabase(name) } catch { return finish({ ok: false, reason: 'failed' }) }
    req.onsuccess = () => finish({ ok: true })
    req.onerror = (ev) => { if (ev && typeof ev.preventDefault === 'function') ev.preventDefault(); finish({ ok: false, reason: 'failed' }) }
    req.onblocked = () => { timer = timer || setTimeout(() => finish({ ok: false, reason: 'blocked' }), timeoutMs) }
  })
}

// Erase this scope's Lab histories (and the legacy copy only when includeLegacy). Idempotent: an absent database is
// already erased. -> { histories: { deleted, blocked, failed, names }, legacy?: { ... } }
export async function eraseLocal(idb, scope, { includeLegacy = false, timeoutMs = DELETE_BLOCKED_MS, onStep } = {}) {
  const l = await listScopeDatabases(idb, scope)
  const res = { histories: { deleted: 0, blocked: 0, failed: l.failed ? 1 : 0 } }
  // every later history first, the original (which holds the account list) LAST: if a delete fails part-way, the list
  // that names the remaining histories is still there for the verification and the retry (security review M4)
  const base = scopeDbName(scope)
  const order = [...(l.names || [])].sort((a, b) => (a === base) - (b === base) || (a < b ? -1 : a > b ? 1 : 0))
  for (const n of order) {
    const r = await deleteDb(idb, n, timeoutMs)
    if (r.ok) res.histories.deleted++
    else res.histories[r.reason === 'blocked' ? 'blocked' : 'failed']++
    if (onStep) onStep('lab-histories')
  }
  if (includeLegacy) {
    const present = await legacyPresent(idb)
    res.legacy = { deleted: 0, blocked: 0, failed: present === null ? 1 : 0 }
    if (present) {
      const r = await deleteDb(idb, LEGACY_DB_NAME, timeoutMs)
      if (r.ok) res.legacy.deleted++
      else res.legacy[r.reason === 'blocked' ? 'blocked' : 'failed']++
    }
  }
  return res
}

// ---- tombstone -------------------------------------------------------------------------------------------------
function openTombstone(idb, scope) {
  const name = tombstoneDbName(scope)
  return new Promise((done) => {
    if (!name || !idb) return done(null)
    let req
    try { req = idb.open(name, 1) } catch { return done(null) }
    req.onupgradeneeded = () => { const db = req.result; if (!db.objectStoreNames.contains('erase')) db.createObjectStore('erase', { keyPath: 'id' }) }
    req.onsuccess = () => { const db = req.result; db.onversionchange = () => { try { db.close() } catch { /* closed */ } }; done(db) }
    req.onerror = (ev) => { if (ev && typeof ev.preventDefault === 'function') ev.preventDefault(); done(null) }
  })
}
// -> Promise<{ none: true } | { eraseId, phase, startedAt, finishedAt, receipt } | { failed: true }>. Never creates the
// tombstone database (a tab that has never seen an erase must not leave one behind just by checking).
export async function readTombstone(idb, scope) {
  const name = tombstoneDbName(scope)
  if (!name || !idb) return { failed: true }
  const o = await openExisting(idb, name, 4000)
  if (o.failed) return { failed: true }
  if (o.absent) return { none: true }
  try {
    if (!o.db.objectStoreNames.contains('erase')) return { none: true }
    const r = await reqP(o.db.transaction(['erase'], 'readonly').objectStore('erase').get('epoch'))
    if (!r || typeof r.eraseId !== 'string') return { none: true }
    return { eraseId: r.eraseId, phase: r.phase === 'done' ? 'done' : 'erasing', mode: r.mode === 'all' ? 'all' : 'device', startedAt: r.startedAt ?? null, finishedAt: r.finishedAt ?? null, receipt: r.receipt ?? null }
  } catch { return { failed: true } } finally { try { o.db.close() } catch { /* closed */ } }
}
export async function writeTombstone(idb, scope, rec) {
  const db = await openTombstone(idb, scope)
  if (!db) return false
  try {
    return await new Promise((resolve) => {
      let tx
      try { tx = db.transaction(['erase'], 'readwrite') } catch { return resolve(false) }
      tx.objectStore('erase').put({ id: 'epoch', eraseId: rec.eraseId, phase: rec.phase, mode: rec.mode === 'all' ? 'all' : 'device', startedAt: rec.startedAt ?? null, finishedAt: rec.finishedAt ?? null, receipt: rec.receipt ?? null })
      tx.oncomplete = () => resolve(true)
      tx.onabort = () => resolve(false)
    })
  } finally { try { db.close() } catch { /* closed */ } }
}

// ---- server-reset acknowledgement (docs/cockpit2/SERVER_RESET_ARCHITECTURE.md §7) ------------------------------
// The reset GENERATION whose device erase finished on this browser (record 'reset-ack' in the tombstone database).
// A cloud generation above it means this device's Lab copies predate a reset made here or elsewhere: the cockpit
// locks until they are cleared, and nothing from this device goes to the cloud. Content-free: a number only.
// -> Promise<{ generation } | { none: true } | { failed: true }>. Never creates the database.
export async function readResetAck(idb, scope) {
  const name = tombstoneDbName(scope)
  if (!name || !idb) return { failed: true }
  const o = await openExisting(idb, name, 4000)
  if (o.failed) return { failed: true }
  if (o.absent) return { none: true }
  try {
    if (!o.db.objectStoreNames.contains('erase')) return { none: true }
    const r = await reqP(o.db.transaction(['erase'], 'readonly').objectStore('erase').get('reset-ack'))
    return r && Number.isSafeInteger(r.generation) && r.generation >= 0 ? { generation: r.generation } : { none: true }
  } catch { return { failed: true } } finally { try { o.db.close() } catch { /* closed */ } }
}
export async function writeResetAck(idb, scope, generation) {
  if (!Number.isSafeInteger(generation) || generation < 0) return false
  const db = await openTombstone(idb, scope)
  if (!db) return false
  try {
    return await new Promise((resolve) => {
      let tx
      try { tx = db.transaction(['erase'], 'readwrite') } catch { return resolve(false) }
      tx.objectStore('erase').put({ id: 'reset-ack', generation })
      tx.oncomplete = () => resolve(true)
      tx.onabort = () => resolve(false)
    })
  } finally { try { db.close() } catch { /* closed */ } }
}
