// Trade Review Lab — the trading history saved ON THIS DEVICE (browser IndexedDB). No React, no network, no console.
//
// Owner-authorised (2026-10-15): the Trading History Archive v1 (archive.js, docs/cockpit2/HISTORY_ARCHIVE_SPEC.md) is
// kept automatically in this browser profile so the Lab reopens where the trader left it. The stored value IS the
// verified archive text — the same canonical file "Save trading history" downloads — so there is one financial data
// model, one validator and one reconstruction. Nothing here leaves the browser: no Firebase, no Tradovate, no sync.
//
// One database PER SIGNED-IN USER, named `tcrl-<scope>` (storageScope.js: a salted digest of the uid; the dev preview
// uses `tcrl-preview`), version 1 (DB_VERSION). The unscoped `trading-cockpit-review-lab` of the first candidate is
// only ever read (probeLegacy). Object stores:
//   history     keyPath 'id' — 'current' (the latest committed copy), 'previous' (the copy it replaced) and
//               'legacy-decision' (this user's answer about the legacy unscoped copy: imported / declined + fingerprint)
//   quarantine  autoIncrement — device copies that could not be read, set aside (never deleted) when the trader
//               chose to save a new history over them; at most MAX_QUARANTINE are kept
// A record: { id, storeSchema: 1, localRevision, archiveText, archiveId, archiveRevision, payloadSha256, savedAt, tabId }
//   'status'    present only once the history is ARCHIVED (histories.js "Start fresh account"): { id: 'status',
//               status: 'archived', sealId, sealedAt }. Every write below checks it IN ITS OWN TRANSACTION and refuses
//               ('archived'), so no tab — however stale its view — can add to an archived history. Absent = writable
//               (a history from before account histories is simply current). Same store, same DB version: no migration.
//
// Every write is ONE readwrite transaction that (1) reads 'current', (2) refuses unless its localRevision is the one
// this tab last committed or loaded (compare-and-swap: a stale tab can never overwrite a newer copy), (3) moves
// 'current' to 'previous' and (4) puts the new 'current'. The write counts only when the transaction's `complete`
// event fires; an aborted or interrupted transaction (quota, crash, reload, closed tab) leaves the old copy intact.
//
// Migration rules: storeSchema 1 / DB version 1 is the first version. A later version must read version-1 records
// (or refuse them with a message) and may only replace a record after its successor is committed; a version-1 reader
// refuses any other storeSchema and any newer database version as "saved by a newer version" and never writes over it.

import { parseArchive, MAX_ARCHIVE_CHARS } from './archive.js'
import { sha256Hex } from './sha256.js'

// The UNSCOPED database of the first candidate (one per browser profile, before histories were separated per sign-in).
// It is never written and never claimed automatically: probeLegacy() only reads it, and the trader may import it
// explicitly. Every live copy lives in a per-user database (storageScope.js: scopeDbName).
export const LEGACY_DB_NAME = 'trading-cockpit-review-lab'
export const DB_VERSION = 1
export const STORE_SCHEMA = 1
export const MAX_QUARANTINE = 3
export const MAX_LOCAL_CHARS = MAX_ARCHIVE_CHARS
export const OPEN_TIMEOUT_MS = 8000
const HISTORY = 'history'
const QUARANTINE = 'quarantine'

const errName = (e) => (e && (e.name || (e.error && e.error.name))) || ''
const isQuota = (e) => /QuotaExceeded/i.test(errName(e)) || /quota/i.test(String(e && e.message))

// -> Promise<{ ok: true, db } | { ok: false, reason: 'unavailable'|'incompatible', message }>. Never rejects.
// timeoutMs: an open that neither succeeds nor fails (e.g. blocked by another tab's upgrade) gives up as 'unavailable'
// instead of leaving the Lab on "Opening…"; a connection that arrives later is closed at once.
// name: the scoped database (storageScope.scopeDbName) — required; no name = no storage, never a shared default.
// The browser's IndexedDB factory, or undefined. Reading the global can THROW where storage is blocked (e.g. a
// SecurityError in some privacy modes): that is treated exactly like "not offered" (no storage), never a crash.
export function defaultIdb() {
  try { return typeof indexedDB !== 'undefined' ? indexedDB : undefined } catch { return undefined }
}

export function openLocalHistory(idb = defaultIdb(), name, timeoutMs = OPEN_TIMEOUT_MS) {
  return new Promise((done) => {
    if (!idb || typeof idb.open !== 'function') return done({ ok: false, reason: 'unavailable', message: 'this browser does not offer local storage here' })
    if (typeof name !== 'string' || !name || name === LEGACY_DB_NAME) return done({ ok: false, reason: 'unavailable', message: 'no signed-in history to open' })
    let settled = false
    const timer = setTimeout(() => resolve({ ok: false, reason: 'unavailable', message: 'local storage did not respond (another cockpit tab may be updating it) — close other cockpit tabs and reload' }), timeoutMs)
    const resolve = (r) => {
      if (settled) { if (r.ok) { try { r.db.close() } catch { /* closed */ } } return }
      settled = true
      clearTimeout(timer)
      done(r)
    }
    let req
    try { req = idb.open(name, DB_VERSION) } catch (e) { return resolve({ ok: false, reason: 'unavailable', message: 'this browser blocked local storage' }) }
    req.onupgradeneeded = (ev) => {
      const db = req.result
      // version 0 -> 1: create the stores. (Future versions: add, never drop, until the successor is committed.)
      if (ev.oldVersion < 1) {
        if (!db.objectStoreNames.contains(HISTORY)) db.createObjectStore(HISTORY, { keyPath: 'id' })
        if (!db.objectStoreNames.contains(QUARANTINE)) db.createObjectStore(QUARANTINE, { autoIncrement: true })
      }
    }
    req.onsuccess = () => {
      const db = req.result
      // another tab needs a newer version: let it upgrade; this tab stops writing (its writes then fail closed)
      db.onversionchange = () => { try { db.close() } catch { /* already closed */ } }
      resolve({ ok: true, db })
    }
    req.onerror = (ev) => {
      if (ev && typeof ev.preventDefault === 'function') ev.preventDefault()
      const n = errName(req.error)
      if (n === 'VersionError') resolve({ ok: false, reason: 'incompatible', message: 'the history on this device was saved by a newer version of the cockpit' })
      else resolve({ ok: false, reason: 'unavailable', message: 'this browser could not open local storage' })
    }
    req.onblocked = () => { /* an older tab still has the database open; open() continues when it closes (or times out) */ }
  })
}

// Check a stored record and rebuild its history with the accepted archive validator.
// -> { kind: 'ok', record, restored } | { kind: 'corrupt'|'incompatible', record, message }
// checkRecord that never throws (a hostile stored value is simply unreadable)
export function safeCheck(record) {
  try { return checkRecord(record) } catch { return { kind: 'corrupt', record, message: 'the saved record could not be read' } }
}
export function checkRecord(record) {
  if (!record || typeof record !== 'object') return { kind: 'corrupt', record, message: 'the saved record is not readable' }
  if (record.storeSchema !== STORE_SCHEMA) {
    return Number.isSafeInteger(record.storeSchema) && record.storeSchema > STORE_SCHEMA
      ? { kind: 'incompatible', record, message: `it was saved by a newer version of the cockpit (format ${record.storeSchema}; this version reads ${STORE_SCHEMA})` }
      : { kind: 'corrupt', record, message: 'the saved record has an unknown format' }
  }
  if (!Number.isSafeInteger(record.localRevision) || record.localRevision < 1) return { kind: 'corrupt', record, message: 'the saved record has no valid revision' }
  if (typeof record.archiveText !== 'string' || record.archiveText.length > MAX_LOCAL_CHARS) return { kind: 'corrupt', record, message: 'the saved history is missing or too large' }
  const p = parseArchive(record.archiveText)
  if (p.error) {
    return /unsupported archive version/.test(p.error)
      ? { kind: 'incompatible', record, message: p.error }
      : { kind: 'corrupt', record, message: p.error }
  }
  if (p.restored.meta.archiveId !== record.archiveId || p.restored.meta.payloadSha256 !== record.payloadSha256) {
    return { kind: 'corrupt', record, message: 'the saved history does not match its own record' }
  }
  return { kind: 'ok', record, restored: p.restored }
}

// Identity of a stored record, as a tab saw it: a write over an unreadable copy is allowed only while the copy is
// still exactly the one the trader was shown (never over a copy another tab has since replaced).
// A stored value can be anything another program put there, so this never throws: every structured-clone type is
// spelled out distinctly (BigInt, Date, Map, Set, typed data, Blob/File by type+size, cycles), so two different
// values cannot share a key the way plain JSON would map a Date or a Map to {}. null = could not be described.
export function structuralKey(value) {
  const seen = new Map()
  let n = 0
  let depth = 0
  const MAX_KEY_DEPTH = 200 // a genuine record nests 1-2 deep (the archive is a string); deeper is not identified (null), never a crash
  const walk = (v) => {
    if (v === null) return 'null'
    const t = typeof v
    if (t === 'undefined') return 'u'
    if (t === 'bigint') return 'n:' + v.toString()
    if (t === 'number') return 'd:' + (Object.is(v, -0) ? '-0' : String(v))
    if (t === 'string') return 's:' + JSON.stringify(v)
    if (t === 'boolean') return 'b:' + v
    if (t !== 'object') return 'x:' + t
    if (seen.has(v)) return 'ref:' + seen.get(v) // a cycle or a shared object, by first-visit order
    if (n >= 5_000_000 || depth >= MAX_KEY_DEPTH) throw new Error('too large or too deep')
    seen.set(v, n++)
    depth++
    try { return walkObject(v) } finally { depth-- }
  }
  const walkObject = (v) => {
    const tag = Object.prototype.toString.call(v)
    if (v instanceof Date) return 'D:' + v.getTime()
    if (v instanceof RegExp) return 'R:' + String(v)
    if (Array.isArray(v)) return '[' + v.map(walk).join(',') + ']'
    if (v instanceof Map) return 'M{' + [...v.entries()].map(([k, x]) => walk(k) + '=>' + walk(x)).join(',') + '}'
    if (v instanceof Set) return 'S{' + [...v.values()].map(walk).join(',') + '}'
    if (ArrayBuffer.isView(v)) return tag + ':' + Array.from(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)).join('.')
    if (v instanceof ArrayBuffer) return 'AB:' + Array.from(new Uint8Array(v)).join('.')
    if (typeof Blob !== 'undefined' && v instanceof Blob) return tag + ':' + v.type + ':' + v.size
    return tag + '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + walk(v[k])).join(',') + '}'
  }
  try { return walk(value) } catch { return null }
}
export function recordFingerprint(record) {
  const k = structuralKey(record)
  return k == null ? null : sha256Hex(k)
}

// Whether a value survives a JSON download unchanged (a set-aside copy may be removed only if its download holds it).
export function survivesJson(value) {
  try { return structuralKey(JSON.parse(JSON.stringify(value))) === structuralKey(value) && structuralKey(value) != null } catch { return false }
}

const reqP = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error) })

// -> Promise<{ kind: 'empty' } | checkRecord(...) | { kind: 'failed', message }>. which: 'current' | 'previous'
export async function loadLocal(db, which = 'current') {
  try {
    const tx = db.transaction([HISTORY], 'readonly')
    const record = await reqP(tx.objectStore(HISTORY).get(which))
    if (record === undefined) return { kind: 'empty' }
    return safeCheck(record)
  } catch (e) {
    return { kind: 'failed', message: 'the browser could not read local storage' }
  }
}

// Commit one history copy. expectedRevision = the localRevision this tab last committed or loaded (0 = none yet).
// quarantineCurrent: the fingerprint (recordFingerprint) of the unreadable 'current' the trader chose to save over.
// It is set aside first (never deleted) — and only if 'current' is STILL that unreadable copy; otherwise 'conflict'.
// -> Promise<{ ok: true, localRevision, savedAt } | { ok: false, reason: 'conflict'|'quota'|'too-large'|'quarantine-full'|'failed', currentRevision?, message }>
export function writeLocal(db, { expectedRevision, archiveText, archiveId, archiveRevision, payloadSha256, savedAt, tabId }, { quarantineCurrent = null, _onTx } = {}) {
  return new Promise((resolve) => {
    if (typeof archiveText !== 'string' || archiveText.length > MAX_LOCAL_CHARS) {
      return resolve({ ok: false, reason: 'too-large', message: 'the history is larger than this device copy can hold (50 MB) — use Save trading history' })
    }
    let tx
    try { tx = db.transaction([HISTORY, QUARANTINE], 'readwrite') } catch (e) {
      return resolve({ ok: false, reason: 'failed', message: 'local storage is closed (another tab may be updating it) — reload the page' })
    }
    let outcome = null
    let newRevision = null
    const store = tx.objectStore(HISTORY)
    // the seal is read first in the same transaction: requests run in order, so it is known before 'current' is
    let sealed = null
    const getStatus = store.get(STATUS)
    getStatus.onsuccess = () => { sealed = isSeal(getStatus.result) ? getStatus.result : null }
    const put = (cur, rev) => {
      newRevision = rev
      if (cur && !quarantineCurrent) store.put({ ...cur, id: 'previous' })
      store.put({ id: 'current', storeSchema: STORE_SCHEMA, localRevision: rev, archiveText, archiveId, archiveRevision, payloadSha256, savedAt, tabId: tabId ?? null })
      if (_onTx) _onTx(tx) // test hook: lets a test interrupt the transaction before it commits
    }
    const getCur = store.get('current')
    getCur.onsuccess = () => {
      if (sealed) {
        outcome = { ok: false, reason: 'archived', message: 'this account history was archived (a fresh account was started, perhaps in another tab) — nothing more is saved into it' }
        tx.abort()
        return
      }
      const cur = getCur.result
      const curRev = cur && Number.isSafeInteger(cur.localRevision) && cur.localRevision > 0 ? cur.localRevision : cur ? -1 : 0
      if (!quarantineCurrent) {
        // compare-and-swap: only the copy this tab last saw may be replaced
        if (curRev !== (expectedRevision || 0)) {
          outcome = { ok: false, reason: 'conflict', currentRevision: curRev, message: 'the history on this device was changed in another tab or window' }
          tx.abort()
          return
        }
        put(cur, curRev + 1)
        return
      }
      // the trader chose to save over an unreadable copy: it must still be THAT copy, and still unreadable
      // (another tab may have kept its own history meanwhile — never set a valid history aside)
      const fp = cur ? recordFingerprint(cur) : null
      if (!cur || fp == null || fp !== quarantineCurrent || safeCheck(cur).kind === 'ok') {
        outcome = { ok: false, reason: 'conflict', currentRevision: curRev, message: 'the history on this device was changed in another tab or window' }
        tx.abort()
        return
      }
      const q = tx.objectStore(QUARANTINE)
      const countReq = q.count()
      countReq.onsuccess = () => {
        if (countReq.result >= MAX_QUARANTINE) {
          outcome = { ok: false, reason: 'quarantine-full', message: `${MAX_QUARANTINE} unreadable copies are already set aside on this device — nothing was replaced` }
          tx.abort()
          return
        }
        q.add({ setAsideAt: savedAt, record: cur })
        put(null, Math.max(curRev, 0) + 1)
      }
    }
    tx.oncomplete = () => resolve({ ok: true, localRevision: newRevision, savedAt })
    tx.onabort = () => {
      if (outcome) return resolve(outcome)
      if (isQuota(tx.error)) return resolve({ ok: false, reason: 'quota', message: 'browser storage is full — nothing was changed; free space or use Save trading history' })
      resolve({ ok: false, reason: 'failed', message: 'the browser did not complete the save — nothing was changed' })
    }
    // no tx.onerror handler: a failed request must keep its default action (abort the whole transaction) so a
    // partial write can never complete and be reported as saved
  })
}

// ---- the archive seal ('status' record) ----------------------------------------------------------------------------
const STATUS = 'status'
const isSeal = (r) => Boolean(r && typeof r === 'object' && r.status === 'archived')
// -> Promise<{ sealed: false } | { sealed: true, sealId, sealedAt } | { failed: true }>
export async function readSeal(db) {
  try {
    const r = await reqP(db.transaction([HISTORY], 'readonly').objectStore(HISTORY).get(STATUS))
    return isSeal(r) ? { sealed: true, sealId: typeof r.sealId === 'string' ? r.sealId : null, sealedAt: r.sealedAt ?? null } : { sealed: false }
  } catch { return { failed: true } }
}
// Seal (archive) this history — ONLY while its stored copy is still exactly the one verified (expectedRevision: its
// localRevision, 0 = nothing saved; null = whatever it holds, for a history only found on the device): a write that
// slipped in after the check makes the seal refuse ('changed').
// -> Promise<{ ok: true } | { ok: false, reason: 'changed'|'already'|'failed', message }>
export function sealHistory(db, { expectedRevision, sealId, sealedAt }) {
  return new Promise((resolve) => {
    let tx
    try { tx = db.transaction([HISTORY], 'readwrite') } catch { return resolve({ ok: false, reason: 'failed', message: 'local storage is closed — reload the page' }) }
    const store = tx.objectStore(HISTORY)
    let outcome = null
    let already = false
    const s = store.get(STATUS)
    s.onsuccess = () => { already = isSeal(s.result) }
    const c = store.get('current')
    c.onsuccess = () => {
      if (already) { outcome = { ok: false, reason: 'already', message: 'that history is already archived' }; tx.abort(); return }
      const cur = c.result
      const rev = cur && Number.isSafeInteger(cur.localRevision) ? cur.localRevision : 0
      if (expectedRevision !== null && rev !== (expectedRevision || 0)) { outcome = { ok: false, reason: 'changed', message: 'the current history changed while it was being checked (another tab saved) — try again' }; tx.abort(); return }
      store.put({ id: STATUS, status: 'archived', sealId, sealedAt })
    }
    tx.oncomplete = () => resolve({ ok: true })
    tx.onabort = () => resolve(outcome || { ok: false, reason: 'failed', message: 'the browser did not complete the change — nothing was changed' })
  })
}
// Undo a seal THIS operation made (sealId must match) — the rollback of a Start fresh that did not complete, or the
// trader's explicit "Reopen" of a history the account list still names as current. -> Promise<boolean>
export function unsealHistory(db, sealId) {
  return new Promise((resolve) => {
    let tx
    try { tx = db.transaction([HISTORY], 'readwrite') } catch { return resolve(false) }
    const store = tx.objectStore(HISTORY)
    const s = store.get(STATUS)
    s.onsuccess = () => {
      if (!isSeal(s.result) || (sealId != null && s.result.sealId !== sealId)) { tx.abort(); return }
      store.delete(STATUS)
    }
    tx.oncomplete = () => resolve(true)
    tx.onabort = () => resolve(false)
  })
}

// How many unreadable copies are set aside (for the recovery note).
export async function quarantineCount(db) {
  try { return await reqP(db.transaction([QUARANTINE], 'readonly').objectStore(QUARANTINE).count()) } catch { return null }
}

// The unreadable copies set aside so far (and the unreadable 'current', if any), for the trader to DOWNLOAD — the
// only way they leave the device. -> Promise<{ setAside: [...], current } | null>
export async function readUnreadable(db) {
  try {
    // keys, copies and 'current' from ONE readonly transaction: a copy another tab sets aside afterwards is not in
    // `keys`, so it can never be removed without having been in this download
    const tx = db.transaction([HISTORY, QUARANTINE], 'readonly')
    const q = tx.objectStore(QUARANTINE)
    const [setAside, keys, current] = await Promise.all([reqP(q.getAll()), reqP(q.getAllKeys()), reqP(tx.objectStore(HISTORY).get('current'))])
    return { setAside, keys, current: current !== undefined && safeCheck(current).kind !== 'ok' ? current : null }
  } catch { return null }
}

// Remove the set-aside copies — ONLY on the trader's explicit request after they downloaded them (the UI offers it
// only then). expectedKeys = the exact keys that were downloaded: anything else set aside since -> nothing removed.
// -> Promise<boolean>
export function clearUnreadable(db, expectedKeys) {
  return new Promise((resolve) => {
    let tx
    try { tx = db.transaction([QUARANTINE], 'readwrite') } catch { return resolve(false) }
    const q = tx.objectStore(QUARANTINE)
    const c = q.getAllKeys()
    const want = Array.isArray(expectedKeys) ? expectedKeys.map(String).sort() : null
    c.onsuccess = () => {
      const have = c.result.map(String).sort()
      if (!want || have.length !== want.length || have.some((k, i) => k !== want[i])) { tx.abort(); return }
      q.clear()
    }
    tx.oncomplete = () => resolve(true)
    tx.onabort = () => resolve(false)
  })
}

// ---- the trader's decision about the legacy (unscoped) copy, kept in THEIR scoped database ----------------------
const LEGACY_DECISION = 'legacy-decision'
// -> Promise<{ decision: 'imported'|'declined', fingerprint } | null>
export async function readLegacyDecision(db) {
  try {
    const r = await reqP(db.transaction([HISTORY], 'readonly').objectStore(HISTORY).get(LEGACY_DECISION))
    return r && (r.decision === 'imported' || r.decision === 'declined') && typeof r.fingerprint === 'string' ? { decision: r.decision, fingerprint: r.fingerprint } : null
  } catch { return null }
}
export function writeLegacyDecision(db, decision, fingerprint) {
  return new Promise((resolve) => {
    let tx
    try { tx = db.transaction([HISTORY], 'readwrite') } catch { return resolve(false) }
    tx.objectStore(HISTORY).put({ id: LEGACY_DECISION, decision, fingerprint })
    tx.oncomplete = () => resolve(true)
    tx.onabort = () => resolve(false)
  })
}

// Look for the legacy unscoped copy WITHOUT creating it: opened without a version, a database that does not exist
// arrives in onupgradeneeded with oldVersion 0 — that upgrade is aborted, so nothing is created. Read-only otherwise.
// -> Promise<{ kind: 'none' } | { kind: 'ok', restored, fingerprint } | { kind: 'corrupt'|'incompatible', message, fingerprint } | { kind: 'unavailable' }>
export function probeLegacy(idb = defaultIdb(), timeoutMs = OPEN_TIMEOUT_MS) {
  return new Promise((done) => {
    if (!idb || typeof idb.open !== 'function') return done({ kind: 'unavailable' })
    let settled = false
    const finish = (r, db) => { if (db) { try { db.close() } catch { /* closed */ } } if (!settled) { settled = true; clearTimeout(timer); done(r) } }
    const timer = setTimeout(() => finish({ kind: 'unavailable' }), timeoutMs)
    const openIt = () => {
      let req
      try { req = idb.open(LEGACY_DB_NAME) } catch { return finish({ kind: 'unavailable' }) }
      let absent = false
      req.onupgradeneeded = (ev) => {
        if (ev.oldVersion === 0) { absent = true; try { req.transaction.abort() } catch { /* aborting */ } }
      }
      req.onerror = (ev) => { if (ev && typeof ev.preventDefault === 'function') ev.preventDefault(); finish(absent ? { kind: 'none' } : { kind: 'unavailable' }) }
      req.onsuccess = async () => {
        const db = req.result
        if (absent) return finish({ kind: 'none' }, db)
        try {
          if (!db.objectStoreNames.contains(HISTORY)) return finish({ kind: 'none' }, db)
          const record = await reqP(db.transaction([HISTORY], 'readonly').objectStore(HISTORY).get('current'))
          if (record === undefined) return finish({ kind: 'none' }, db)
          const c = safeCheck(record)
          const fingerprint = recordFingerprint(record) || 'unidentifiable'
          if (c.kind === 'ok') return finish({ kind: 'ok', restored: c.restored, fingerprint }, db)
          return finish({ kind: c.kind, message: c.message, fingerprint }, db)
        } catch { return finish({ kind: 'unavailable' }, db) }
      }
    }
    // where the browser can list its databases, a legacy copy that is not listed is not opened at all (opening a
    // missing one would briefly create it); otherwise, or if listing fails, the open-and-abort probe above
    if (typeof idb.databases === 'function') {
      Promise.resolve().then(() => idb.databases()).then(
        (list) => (Array.isArray(list) && !list.some((d) => d && d.name === LEGACY_DB_NAME) ? finish({ kind: 'none' }) : openIt()),
        () => openIt(),
      )
    } else openIt()
  })
}
