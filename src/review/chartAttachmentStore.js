// Trade Review Lab — where CHART ATTACHMENTS are kept: this browser's IndexedDB, never the cloud. No React, no network,
// no console. Pure rules (validation, limits, backup) are in chartAttachments.js.
//
// One database PER SIGNED-IN USER: `tcrl-<scope>-charts` (storageScope.js digest; the dev preview's 'preview' scope
// too). It is SEPARATE from the history databases (tcrl-<scope>[-h-<id>], DB version 1, unchanged), so no history record
// format or database version changes. Object store 'attachments' (keyPath 'id', index 'h' = the account history id).
// Every record names its history (and evaluation, when linked); a read returns only the asked history's records, so
// another history, evaluation or sign-in never sees them. Erase (erase/local.js) lists and deletes this database with
// the scope's Lab histories.
//
// Reads never create the database (an absent one reads as empty); the first attachment creates it. Every write is one
// readwrite transaction that re-reads the history's records and re-checks the limits inside it, so two tabs cannot
// together pass a limit. Connections are opened per operation and closed after it (an erase in another tab is never
// blocked by a connection left open here).

import { chartsDbName, isHistoryId } from './storageScope.js'
import { recordError, capError, inHistory, buildBackup } from './chartAttachments.js'
import { defaultIdb } from './localHistory.js'

export const CHARTS_DB_VERSION = 1
const STORE = 'attachments'
export { chartsDbName }

const reqP = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error) })

// -> Promise<{ db } | { absent: true } | { failed: true }>. create: false never creates the database.
function open(idb, name, create, timeoutMs = 8000) {
  return new Promise((done) => {
    if (!idb || typeof idb.open !== 'function' || !name) return done({ failed: true })
    let settled = false
    const finish = (r) => {
      if (settled) { if (r.db) { try { r.db.close() } catch { /* closed */ } } return }
      settled = true; clearTimeout(timer); done(r)
    }
    const timer = setTimeout(() => finish({ failed: true }), timeoutMs)
    let req
    try { req = create ? idb.open(name, CHARTS_DB_VERSION) : idb.open(name) } catch { return finish({ failed: true }) }
    let absent = false
    req.onupgradeneeded = (ev) => {
      if (!create && ev.oldVersion === 0) { absent = true; try { req.transaction.abort() } catch { /* aborting */ } return }
      const db = req.result
      if (ev.oldVersion < 1 && !db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' }).createIndex('h', 'h')
    }
    req.onerror = (ev) => { if (ev && typeof ev.preventDefault === 'function') ev.preventDefault(); finish(absent ? { absent: true } : { failed: true }) }
    req.onsuccess = () => {
      const db = req.result
      if (absent) { try { db.close() } catch { /* closed */ } return finish({ absent: true }) }
      db.onversionchange = () => { try { db.close() } catch { /* closed */ } }
      if (!db.objectStoreNames.contains(STORE)) { try { db.close() } catch { /* closed */ } return finish({ failed: true }) }
      finish({ db })
    }
  })
}
const close = (db) => { try { db.close() } catch { /* closed */ } }

// The device store of one sign-in. idb: an IndexedDB factory (tests inject fake-indexeddb).
export function createChartStore({ scope, idb = defaultIdb() } = {}) {
  const name = chartsDbName(scope)
  const available = Boolean(name && idb && typeof idb.open === 'function')

  // -> Promise<{ records, unreadable } | { failed: true }> — ONE history's records (and evaluation's, when given)
  async function list(historyId, evalId = null) {
    if (!available || !isHistoryId(historyId)) return { failed: true }
    const o = await open(idb, name, false)
    if (o.absent) return { records: [], unreadable: 0 }
    if (o.failed) return { failed: true }
    try {
      const all = await reqP(o.db.transaction([STORE], 'readonly').objectStore(STORE).index('h').getAll(historyId))
      const good = all.filter((r) => !recordError(r))
      return { records: inHistory(good, historyId, evalId), unreadable: all.length - good.length }
    } catch { return { failed: true } } finally { close(o.db) }
  }

  // one readwrite transaction over the history's records: fn(records) -> { put: [rec], del: [id] } | { error }
  // allKeys: also read every record id in the database (any history) and pass it as fn's second argument
  async function change(historyId, fn, { allKeys = false } = {}) {
    if (!available || !isHistoryId(historyId)) return { ok: false, message: 'device storage is not available here' }
    const o = await open(idb, name, true)
    if (!o.db) return { ok: false, message: 'this browser could not open device storage' }
    return new Promise((resolve) => {
      let outcome = null
      let tx
      try { tx = o.db.transaction([STORE], 'readwrite') } catch { close(o.db); return resolve({ ok: false, message: 'device storage is closed — reload the page' }) }
      const st = tx.objectStore(STORE)
      const g = st.index('h').getAll(historyId)
      g.onsuccess = () => {
        const go = (keys) => {
          let plan
          try { plan = fn(g.result.filter((r) => !recordError(r, { content: false })), keys) } catch { plan = { error: 'the change could not be prepared' } }
          if (plan.error) { outcome = { ok: false, message: plan.error }; tx.abort(); return }
          for (const r of plan.put || []) st.put(r)
          for (const id of plan.del || []) st.delete(id)
          outcome = { ok: true, ...(plan.result || {}) }
        }
        if (!allKeys) return go(null)
        const k = st.getAllKeys()
        k.onsuccess = () => go(new Set(k.result))
      }
      tx.oncomplete = () => { close(o.db); resolve(outcome || { ok: true }) }
      tx.onabort = () => {
        close(o.db)
        const quota = tx.error && /Quota/i.test(tx.error.name || '')
        resolve(outcome && !outcome.ok ? outcome : { ok: false, message: quota ? 'browser storage is full — nothing was saved' : 'the browser did not complete the change — nothing was changed' })
      }
    })
  }

  // add one validated record (chartAttachments.buildAttachment) — limits re-checked inside the transaction
  const add = (rec) => {
    const e = rec && !rec.error ? recordError(rec) : 'the screenshot is not valid'
    if (e) return Promise.resolve({ ok: false, message: e })
    return change(rec.h, (mine) => { const c = capError(mine, rec); return c ? { error: c } : { put: [rec] } })
  }
  // remove one record of this history (by id; another history's record with that id is never touched)
  const remove = (historyId, id) => change(historyId, (mine) => (mine.some((r) => r.id === id) ? { del: [id] } : { error: 'that screenshot is no longer on this device' }))
  // re-point to the same trade under its new key after a re-import (the trader confirmed it) — like plans' relink
  const relink = (historyId, id, trip) => change(historyId, (mine) => {
    const r = mine.find((x) => x.id === id)
    if (!r) return { error: 'that screenshot is no longer on this device' }
    if (String(trip.fillIds[0]) !== r.link.firstFill) return { error: 'that is not the same trade' }
    return { put: [{ ...r, link: { tripKey: trip.tripKey, firstFill: r.link.firstFill } }] }
  })
  // additive restore: chartAttachments.planRestore(...).add — limits re-checked against what is stored NOW
  // (Gate 1 review M) the id is the database key across ALL histories: an id held by another history is refused, never
  // overwritten (it would silently move that history's screenshot)
  const restore = (historyId, recs) => change(historyId, (mine, keys) => {
    const work = [...mine]
    for (const r of recs) {
      if (r.h !== historyId || recordError(r)) return { error: 'the backup could not be restored (a screenshot failed its checks)' }
      if (work.some((x) => x.id === r.id)) return { error: 'this device changed meanwhile — try the restore again' }
      if (keys && keys.has(r.id)) return { error: 'a screenshot in the backup is already kept under another account history on this device — nothing was restored' }
      const c = capError(work, r)
      if (c) return { error: c }
      work.push(r)
    }
    return { put: recs, result: { added: recs.length } }
  }, { allKeys: true })

  // Every record of one history, for the "all histories" bundle (historyBundle.js): ALL evaluations, packed with
  // buildBackup. -> { kind: 'none', fp } | { kind: 'ok', text, unreadable, fp } | { kind: 'failed' }. fp identifies what
  // was on the device (every record's id + checksum, the unreadable ones too) so the caller can refuse a bundle when a
  // screenshot was added or removed while it was being packed.
  async function snapshot(historyId, { owner, createdAt }) {
    if (!isHistoryId(historyId)) return { kind: 'failed' }
    if (!available) return { kind: 'none', fp: '' } // no device storage here: no screenshot can have been kept in this browser
    const o = await open(idb, name, false)
    if (o.absent) return { kind: 'none', fp: '' }
    if (o.failed) return { kind: 'failed' }
    let all
    try { all = await reqP(o.db.transaction([STORE], 'readonly').objectStore(STORE).index('h').getAll(historyId)) } catch { return { kind: 'failed' } } finally { close(o.db) }
    const fp = all.map((r) => JSON.stringify([r && r.id, r && r.sha256, r && r.h, r && r.e, r && r.link, r && r.caption])).sort().join('|')
    const good = all.filter((r) => !recordError(r) && r.h === historyId)
    const unreadable = all.length - good.length
    if (!all.length) return { kind: 'none', fp }
    try { return { kind: 'ok', text: buildBackup(good, { owner, historyId, evalId: null, createdAt }).text, unreadable, fp } } catch { return { kind: 'failed' } }
  }

  return { available, name, list, add, remove, relink, restore, snapshot }
}

// The screenshots of every listed history, for prepareHistoryBundle's meta.charts. store: createChartStore(...) or null
// (no store = the bundle is made without screenshots, version 1, and the caller says so).
// -> { charts: { [historyId]: snapshot }, fps: { [historyId]: fp | null } }
export async function collectBundleCharts(store, historyIds, { owner, createdAt }) {
  const charts = {}, fps = {}
  for (const id of historyIds) {
    const s = await store.snapshot(id, { owner, createdAt })
    charts[id] = s
    fps[id] = s.kind === 'failed' ? null : s.fp
  }
  return { charts, fps }
}

// After the bundle was packed: does the device still hold exactly the screenshots that were read? -> boolean
export async function bundleChartsUnchanged(store, fps, { owner, createdAt }) {
  for (const id of Object.keys(fps)) {
    if (fps[id] === null) continue // reported as unreadable in the bundle already
    const s = await store.snapshot(id, { owner, createdAt })
    if (s.kind === 'failed' || s.fp !== fps[id]) return false
  }
  return true
}
