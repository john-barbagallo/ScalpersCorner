// Trade Review Lab — AUTOSAVE controller for the device copy (localHistory.js). No React, no network, no console.
//
// phase (what the device copy can do):
//   starting      reading the device copy; the Lab blocks imports and edits until this ends
//   ready         autosave on
//   unavailable   the browser offers no local storage here: the history lives in this tab only
//   corrupt       the device copy could not be read (kept untouched); autosave off until the trader chooses
//   incompatible  the device copy was saved by a newer version (kept untouched); autosave off
//   conflict      another tab saved a newer copy; this tab stops writing (fail closed) until it loads the latest
//   archived      the history is archived (sealed in its own database, localHistory.js): read-only. A change this tab
//                 still holds is KEPT (hasPending) for the trader to recover explicitly — never written, never dropped
// save (within 'ready'):
//   idle -> saving -> saved            the transaction's `complete` fired: "Saved on this device · <time>"
//            saving -> failed           nothing was written; the previous copy is intact; the next change retries
//   any  -> unsaved                     a change is waiting (only while a write is already in flight)
//
// Writes are SERIALISED: one transaction at a time; changes made meanwhile collapse into one follow-up write of the
// LATEST state, so a slower earlier write can never land after (and over) a newer one. Each write is a
// compare-and-swap on the device revision (localHistory.writeLocal), and every commit is announced to other tabs.

import { prepareArchive, newArchiveId } from './archive.js'
import { defaultIdb, openLocalHistory, loadLocal, writeLocal, recordFingerprint, readUnreadable, clearUnreadable, probeLegacy, readLegacyDecision, writeLegacyDecision, readSeal } from './localHistory.js'
import { scopeDbName, scopeChannelName, PREVIEW_SCOPE } from './storageScope.js'

const randomTab = () => 'tab-' + Math.random().toString(36).slice(2, 10)
// one channel PER SCOPE (storageScope.js) — and per account history (histories.js): a tab signed in as someone else,
// or showing another of the same user's histories, never hears these notices
const scopedChannel = (scope, historyChannel) => {
  const name = historyChannel === undefined ? scopeChannelName(scope) : historyChannel
  try { return name && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(name) : null } catch { return null }
}

// options: scope (storageScope.js — whose copy: picks the database AND the channel; no valid scope = no storage),
//          idb (IndexedDB factory; default the browser's), dbName / channel (override the scope's, for tests),
//          storageManager (navigator.storage-like, for persist()), commit (app build), now() -> Date, tabId,
//          historyChannel (the account history's channel name, histories.js), legacy (offer the legacy unscoped copy:
//          only the original history of a user may claim it)
// The controller is BOUND to one scope and one database handle for its whole life: a change of signed-in user makes
// a new controller (the Lab remounts), so a write captured for one user can never reach another user's database.
// Resolves after the next paint (a task queued from requestAnimationFrame runs after the frame), with a short timer
// fallback. A HIDDEN page does not wait at all — and a page that becomes hidden (tab switch, app switch, pagehide)
// stops waiting at once — because background timers are throttled and the tab may be discarded: the change is saved
// straight away there (nothing is painting anyway).
const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'
const afterPaint = () => new Promise((resolve) => {
  if (isHidden()) { resolve(); return }
  let done = false
  let timer = null
  const go = () => {
    if (done) return
    done = true
    clearTimeout(timer)
    try { document.removeEventListener('visibilitychange', go); window.removeEventListener('pagehide', go) } catch { /* no DOM */ }
    resolve()
  }
  try { document.addEventListener('visibilitychange', go); window.addEventListener('pagehide', go) } catch { /* no DOM */ }
  try { if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(go, 0)) } catch { /* no frames */ }
  timer = setTimeout(go, 100)
})

export function createAutosave({ scope = null, idb = defaultIdb(), dbName = scopeDbName(scope), openTimeoutMs, channel: channelOpt, storageManager = typeof navigator !== 'undefined' ? navigator.storage : undefined, commit = 'unknown', now = () => new Date(), tabId = randomTab(), historyChannel, legacy = true } = {}) {
  let db = null
  let closed = false
  let persistAsked = false
  let unreadableFp = null // fingerprint of the unreadable copy the trader was shown (corrupt / incompatible)
  let current = null // the write in progress (a promise), so close() can wait for it
  let yielding = false // a save is waiting for the next paint (edits made now join it)
  let state = {
    phase: idb && typeof idb.open === 'function' && dbName ? 'starting' : 'unavailable',
    save: 'idle', lastSavedAt: null, error: null, message: !idb ? 'this browser does not offer local storage here' : dbName ? null : 'no signed-in history to open',
    persisted: 'unknown', // navigator.storage.persist(): 'granted' | 'denied' | 'unsupported' once asked
    localRevision: 0, archiveId: null, archiveRevision: 0, otherTabRevision: null, keepRefused: null,
  }
  const listeners = new Set()
  const set = (patch) => { state = { ...state, ...patch }; for (const fn of listeners) fn(state) }
  let pending = null // the latest snapshot not yet written
  let inFlight = false
  let committed = null // the snapshot the device copy holds ({ lab, baseline })
  let onExternal = null

  // the cross-tab channel opens with start() (undefined = the scope's own channel; null = none): a controller that is
  // created but never started — e.g. React StrictMode's discarded first render — holds no channel and no database
  let channel = null
  const listen = () => {
    channel = channelOpt === undefined ? scopedChannel(scope, historyChannel) : channelOpt
    if (!channel) return
    channel.onmessage = (ev) => {
      const m = ev && ev.data
      if (closed || !m || m.type !== 'committed' || m.tabId === tabId || !Number.isSafeInteger(m.localRevision)) return
      if (m.localRevision <= state.localRevision) return
      // another tab committed a newer copy. Without local changes: load it. With local changes: stop writing.
      const clean = !pending && !inFlight && (state.save === 'saved' || state.save === 'idle')
      if (clean && state.phase === 'ready' && onExternal) onExternal(m.localRevision)
      else if (state.phase === 'ready') set({ phase: 'conflict', otherTabRevision: m.localRevision, message: 'the history was changed in another tab or window' })
    }
  }

  // Idempotent: a second call (React StrictMode runs effects twice in development) gets the same read.
  let started = null
  // never rejects: anything unexpected ends as 'unavailable' with an explanation, never an endless "Opening…"
  function start() {
    return started || (started = doStart().catch(() => {
      set({ phase: 'unavailable', message: 'the history on this device could not be read safely' })
      return { kind: 'unavailable', message: state.message }
    }))
  }
  async function doStart() {
    if (state.phase !== 'starting' || closed) return { kind: closed ? 'closed' : state.phase }
    const o = await openLocalHistory(idb, dbName, openTimeoutMs)
    // closed while opening (the user signed out / the Lab unmounted): release the connection, report nothing
    if (closed) { if (o.ok) { try { o.db.close() } catch { /* closed */ } } return { kind: 'closed' } }
    if (!o.ok) { set({ phase: o.reason === 'incompatible' ? 'incompatible' : 'unavailable', message: o.message }); return { kind: state.phase, message: o.message } }
    db = o.db
    const r = await loadLocal(db)
    if (closed) { try { db.close() } catch { /* closed */ } db = null; return { kind: 'closed' } }
    const seal = await readSeal(db)
    if (closed) { try { db.close() } catch { /* closed */ } db = null; return { kind: 'closed' } }
    listen()
    const ro = seal.sealed ? { phase: 'archived', message: 'this account history is archived — read-only' } : { phase: 'ready' }
    if (r.kind === 'empty') { set(ro); return seal.sealed ? { kind: 'empty', archived: true } : { kind: 'empty' } }
    if (r.kind === 'ok') {
      set({ ...ro, save: 'saved', localRevision: r.record.localRevision, archiveId: r.record.archiveId, archiveRevision: r.record.archiveRevision, lastSavedAt: r.record.savedAt })
      return seal.sealed ? { kind: 'ok', restored: r.restored, record: r.record, archived: true } : { kind: 'ok', restored: r.restored, record: r.record }
    }
    if (r.kind === 'failed') { set({ phase: 'unavailable', message: r.message }); return { kind: 'unavailable', message: r.message } }
    // corrupt / incompatible: keep it untouched; its fingerprint lets an explicit "save over it" set exactly it aside
    unreadableFp = recordFingerprint(r.record)
    set({ phase: r.kind, message: r.message, localRevision: r.record && Number.isSafeInteger(r.record.localRevision) ? r.record.localRevision : 0 })
    return { kind: r.kind, message: r.message }
  }

  // The device copy now holds exactly this snapshot (after a load / a restore that came from it).
  function markCommitted(snap) { committed = snap }

  // snap: { lab, baseline, archiveId?, revision? } — the Lab's state after a change (and its archive identity). Latest wins.
  function request(snap) {
    if (closed) return
    if (committed && snap.lab === committed.lab && snap.baseline === committed.baseline) {
      // back to exactly what the device holds: a save in progress must not then write an older pending change over
      // it — the committed state becomes the latest request (re-written once, harmlessly); with nothing in flight,
      // any stale pending change is simply dropped
      pending = inFlight ? snap : null
      // nothing left to write and the device holds exactly this state: the status says so (e.g. after a failed save)
      if (!inFlight && state.phase === 'ready' && state.save !== 'saved') set({ save: 'saved', error: null })
      return
    }
    pending = snap
    if (state.phase !== 'ready') return
    if (inFlight) { if (!yielding) set({ save: 'unsaved' }); return } // an edit made before the deferred save starts joins it
    return pump()
  }

  function pump(opts = {}) {
    if (!pending || inFlight) return current
    current = pumpOnce(opts).finally(() => { if (!inFlight) current = null })
    return current
  }
  async function pumpOnce(opts) {
    if (!pending || inFlight || !db) return
    inFlight = true
    const before = { save: state.save, error: state.error }
    set({ save: 'saving', error: null })
    // Let the change PAINT before the save work: building + verifying the archive is synchronous and grows with the
    // history, and React runs effects from user input before the next paint — so an import's result used to appear
    // only after the save work. The LATEST snapshot is taken after the yield (edits made meanwhile coalesce).
    yielding = true
    try { await afterPaint() } finally { yielding = false }
    // the queue was emptied meanwhile (e.g. a reload of the latest copy, or a close): nothing to write; the status goes
    // back to what it was (never a false "Saved")
    if (!pending) { inFlight = false; if (state.save === 'saving') set(before); return } // only if nothing newer set the status meanwhile
    const snap = pending
    pending = null
    set({ save: 'saving', error: null })
    // the session's archive identity (a restored file keeps its id); revision = one more than any copy of it so far
    const archiveId = snap.archiveId || state.archiveId || newArchiveId()
    const revision = Math.max(state.archiveRevision || 0, snap.revision || 0) + 1
    const savedAt = now().toISOString()
    // the device copy is the verified archive itself: build -> serialise -> parse -> verify (archive.js)
    const prep = prepareArchive(snap.lab, { archiveId, revision, savedAt, commit }, snap.baseline)
    if (prep.error) {
      inFlight = false
      if (!pending) pending = snap // kept for "Try again"; nothing is written while it does not verify
      set({ save: 'failed', error: `not saved: ${prep.error}` })
      return { ok: false, reason: 'invalid' }
    }
    const res = await writeLocal(db, {
      expectedRevision: state.localRevision, archiveText: prep.text, archiveId, archiveRevision: prep.archive.revision,
      payloadSha256: prep.archive.manifest.payloadSha256, savedAt, tabId,
    }, { quarantineCurrent: opts.quarantine ? unreadableFp : null, _onTx: opts._onTx })
    inFlight = false
    if (!res.ok) {
      if (res.reason === 'conflict') { set({ phase: 'conflict', save: 'failed', error: res.message, message: res.message, otherTabRevision: res.currentRevision }); pending = pending || snap; return res }
      // archived meanwhile (another tab started a fresh account): nothing written; the change stays here for recovery
      if (res.reason === 'archived') { pending = pending || snap; set({ phase: 'archived', save: 'failed', error: res.message, message: res.message }); return res }
      if (!pending) pending = snap // retried with the next change (or "Try again")
      set({ save: 'failed', error: res.message })
      return res
    }
    committed = snap
    unreadableFp = null
    set({ phase: 'ready', save: pending ? 'unsaved' : 'saved', lastSavedAt: savedAt, localRevision: res.localRevision, archiveId, archiveRevision: revision, error: null, message: null })
    try { if (channel) channel.postMessage({ type: 'committed', localRevision: res.localRevision, tabId }) } catch { /* no other tabs */ }
    if (pending) return pumpOnce({})
    return res
  }

  // Ask the browser once to keep this site's storage under pressure — called from a user gesture (choosing a CSV or
  // a file to restore, Save trading history), where a browser that prompts allows it. Never fails: a denial or a
  // browser without the API is only reported (state.persisted) so the Lab can say so.
  function askPersistence() {
    if (persistAsked) return
    persistAsked = true
    const sm = storageManager
    if (!sm || typeof sm.persist !== 'function') { set({ persisted: 'unsupported' }); return }
    Promise.resolve()
      .then(() => (typeof sm.persisted === 'function' ? sm.persisted() : false))
      .then((already) => (already ? true : sm.persist()))
      .then((granted) => { if (!closed) set({ persisted: granted ? 'granted' : 'denied' }) })
      .catch(() => { if (!closed) set({ persisted: 'unsupported' }) })
  }

  // The legacy UNSCOPED copy (first candidate): offered for an explicit import, never claimed automatically, never
  // written. Not offered in the signed-out preview, nor again once this user decided about that exact copy.
  // -> Promise<null | { kind: 'ok', restored, fingerprint } | { kind: 'corrupt'|'incompatible', message, fingerprint }>
  async function legacyOffer() {
    if (!db || closed || scope === PREVIEW_SCOPE || !legacy) return null
    const found = await probeLegacy(idb, openTimeoutMs)
    if (found.kind === 'none' || found.kind === 'unavailable') return null
    const decided = await readLegacyDecision(db)
    if (decided && decided.fingerprint === found.fingerprint) return null
    return found
  }
  const decideLegacy = (decision, fingerprint) => (db && !closed ? writeLegacyDecision(db, decision, fingerprint) : Promise.resolve(false))

  // The Lab knows of unsaved work the controller cannot see (a field being typed): stop writing and ask instead of
  // loading the other tab's copy over it.
  function markConflict(rev) { if (state.phase === 'ready') set({ phase: 'conflict', otherTabRevision: rev ?? null, message: 'the history was changed in another tab or window' }) }

  // Finish every save this tab owes the device (the write in flight and any change still waiting) — before the trader
  // starts a fresh account. -> { ok: true, localRevision } | { ok: false, phase, message }
  async function flush() {
    if (closed) return { ok: false, phase: 'closed', message: 'the Lab was closed' }
    if (state.phase !== 'ready') return { ok: false, phase: state.phase, message: state.message || 'the history on this device cannot be saved right now' }
    for (let i = 0; i < 20 && (pending || inFlight) && state.phase === 'ready'; i++) {
      try { if (current) await current; else if (pending) await pump() } catch { /* reported via state */ }
      if (state.save === 'failed' && !inFlight) break
    }
    if (pending || inFlight || state.phase !== 'ready' || state.save === 'failed') return { ok: false, phase: state.phase, message: state.error || state.message || 'the latest changes could not be saved on this device' }
    return { ok: true, localRevision: state.localRevision }
  }

  // After an explicit "Reopen" (histories.js removed the seal): writable again; the change this tab kept is written now.
  async function resume() {
    if (closed || !db || state.phase !== 'archived') return { ok: false }
    const s = await readSeal(db)
    if (s.sealed || s.failed) return { ok: false }
    set({ phase: 'ready', error: null, message: null, save: pending ? 'unsaved' : state.save === 'failed' ? 'idle' : state.save })
    if (pending) await pump()
    return { ok: true }
  }

  // Try the last failed write again.
  function retry() { if (state.phase === 'ready' && !inFlight) return pump() }

  // The trader chose to keep THIS tab's history on the device over an unreadable / incompatible copy: the old copy is
  // set aside (quarantine), never deleted. snap is the Lab's current state.
  async function saveOverUnreadable(snap, _opts = {}) {
    if (state.phase !== 'corrupt' && state.phase !== 'incompatible') return { ok: false, reason: 'not-needed' }
    if (!db) return { ok: false, reason: 'unavailable', message: state.message }
    if (unreadableFp == null) {
      const r = { ok: false, reason: 'unidentifiable', message: 'the unreadable copy is too large or too deeply nested to identify safely, so it is not replaced — keep working in this tab and use Save trading history to keep a file' }
      set({ error: r.message, keepRefused: r.reason })
      return r
    }
    pending = snap
    const prev = state.phase
    set({ phase: 'ready' })
    const r = await pump({ quarantine: true, ..._opts })
    if (!r || !r.ok) set({ phase: r && r.reason === 'conflict' ? 'conflict' : prev, save: 'idle', error: r ? r.message : null, keepRefused: r ? r.reason : null })
    else set({ keepRefused: null })
    return r
  }

  // The copy the latest write replaced ('previous'), when the current copy cannot be read: loaded into the tab only —
  // nothing is written until the trader keeps it (saveOverUnreadable).
  async function loadPrevious() {
    if (!db) return { kind: 'unavailable' }
    return loadLocal(db, 'previous')
  }

  // Unreadable copies for download (the only way they leave the device), and their explicit removal afterwards.
  const unreadableCopies = () => (db ? readUnreadable(db) : Promise.resolve(null))
  const removeSetAside = (expectedKeys) => (db ? clearUnreadable(db, expectedKeys) : Promise.resolve(false))

  // Load the newest device copy (after another tab saved, or to leave the conflict state). Discards this tab's
  // unsaved changes — the caller asks first when there are any.
  async function loadLatest() {
    try { return await loadLatestUnsafe() } catch { return { kind: 'failed', message: 'the history on this device could not be read safely' } }
  }
  async function loadLatestUnsafe() {
    if (!db) return { kind: 'unavailable' }
    const r = await loadLocal(db)
    const seal = await readSeal(db)
    if (seal.sealed) { set({ phase: 'archived', message: 'this account history is archived — read-only' }); return r.kind === 'ok' ? { kind: 'ok', restored: r.restored, record: r.record, archived: true } : r }
    pending = null
    if (r.kind === 'ok') {
      set({ phase: 'ready', save: 'saved', localRevision: r.record.localRevision, archiveId: r.record.archiveId, archiveRevision: r.record.archiveRevision, lastSavedAt: r.record.savedAt, error: null, message: null, otherTabRevision: null })
      return { kind: 'ok', restored: r.restored, record: r.record }
    }
    if (r.kind === 'empty') { set({ phase: 'ready', save: 'idle', localRevision: 0, error: null, message: null }); return r }
    if (r.kind === 'failed') return r
    unreadableFp = recordFingerprint(r.record)
    set({ phase: r.kind, message: r.message })
    return r
  }

  return {
    start, request, retry, flush, resume, askPersistence, markCommitted, markConflict, saveOverUnreadable, loadLatest, loadPrevious, unreadableCopies, removeSetAside, legacyOffer, decideLegacy,
    get state() { return state },
    get hasPending() { return Boolean(pending) || inFlight },
    // the change this tab still holds (e.g. refused because the history was archived) — what recovery must keep
    get pendingSnapshot() { return pending },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    onExternalUpdate(fn) { onExternal = fn },
    // finish the write in flight and any change still waiting, THEN close (sign-out / leaving the Lab)
    // — into THIS controller's own database (its user's), never anywhere else — then drop every reference to the
    // trade state it held and accept nothing more.
    async close() {
      if (closed) return
      try { if (state.phase === 'ready') { await current; if (pending) await pump() } } catch { /* reported via state */ }
      closed = true
      pending = null
      committed = null
      onExternal = null
      listeners.clear()
      try { if (channel) { channel.onmessage = null; channel.close() } } catch { /* closed */ }
      try { if (db) db.close() } catch { /* closed */ }
      db = null
    },
    get closed() { return closed },
    tabId,
  }
}
