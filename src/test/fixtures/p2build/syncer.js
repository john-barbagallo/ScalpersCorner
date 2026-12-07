// FROZEN COPY of the P2 build (git edd5463 src/cloudHistory/syncer.js), import paths adjusted only — the P3 rollback tests
// run the REAL older code against P3 links and records. Never imported by the app.
// CLOUD HISTORY P2 — AUTOMATIC TWO-WAY SYNC of one device history with its cloud copy. No React.
//
// It works on the DEVICE COPY (localHistory.js), never inside the Lab: a round reads this device's saved history, sends
// what changed here (three-way commit, sync.js — conflicts are never overwritten), reads the cloud copy back (verified:
// codec.rebuild), and writes it INTO THE SAME device history (compare-and-swap on the device revision) and announces it on
// the history's channel — exactly what another tab's save does, so an open Lab loads it in place (or, holding unsaved
// edits, stops and asks: autosave's existing "conflict" phase). No archived copies pile up; nothing is replaced silently.
//
// Conflicts (the same item changed here and elsewhere since the last sync): the cloud keeps its value, THIS device keeps
// its own value (its device copy is written with the cloud state except those items), and both are listed until the
// owner chooses "keep mine" (sent) or "keep the other" (taken here). Their sync base stays at the old value, so no later
// round can overwrite either side silently.
//
// Triggers: start, this device's own saves (the history channel, debounced), the head listener (one read per change),
// coming back online, the page becoming visible, a slow periodic check. Only one tab per device runs rounds (Web Locks
// when available; the device-copy compare-and-swap protects anyway). Every cloud call goes through the usage meter;
// transient failures retry with back-off; nothing is retried that the rules refused.
import { parseArchive, prepareArchive, canonical } from '../../../review/archive.js'
import { openLocalHistory, loadLocal, writeLocal } from '../../../review/localHistory.js'
import { historyDbName, historyChannelName } from '../../../review/storageScope.js'
import { deriveLab } from '../../../review/index.js'
import { journalCandidates } from '../../../review/journalCandidates.js'
import { sha256Hex } from '../../../review/sha256.js'
import { commit, pull, compactBase, overlayRecords } from './sync.js'
import { boundaryExtras, boundariesFromExtras, boundaryRecordKey, BOUNDARY_KIND, mergeBoundaries } from '../../../cloudHistory/boundaries.js'
import { recordId } from '../../../cloudHistory/codec.js'
import { resetGuard, metered, isTransient } from '../../../cloudHistory/guards.js'
import { cachedReader } from '../../../cloudHistory/cache.js'
import { readLink, writeLink, linkKey, readOutbox, writeOutbox, outboxKey, pruneOutbox } from './linkStore.js'
import { CLOUD } from '../../../cloudHistory/config.js'

export const SYNC_TAB = 'cloud-sync'
export const LOCAL_DEBOUNCE_MS = 8_000
export const PERIODIC_MS = 5 * 60_000
export const OUTBOX_GRACE_MS = 6 * 3600_000

export const checkKeysOf = (state) => {
  const jc = journalCandidates(deriveLab(state), { lotImports: state.lotImports, imports: state.imports })
  return (jc.checks || []).map((g) => g.key).filter(Boolean)
}
const extrasSha = (extras) => sha256Hex(canonical(extras.map((x) => [x.key, x.value])))

// opts: { store (raw), kv (cache), uid, scope, localId, idb, evalId, device, now, readMeta, get, set (localStorage-like),
//         boundary: { read: () => ({ flat, other }), merge: ({ flat, other }) => void }, meter, channel (BroadcastChannel-like
//         factory: name -> channel), locks (navigator.locks-like), timers: { setTimeout, clearTimeout } }
export function createCloudSync(o) {
  const T = o.timers || { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t) }
  const now = o.now || (() => new Date().toISOString())
  const store = o.meter ? metered(o.store, o.meter) : o.store
  const reader = cachedReader(store, o.kv)
  const cStore = { ...store, readAll: reader.readAll }
  const listeners = new Set()
  let state = { phase: 'starting', message: null, conflicts: [], lastSyncAt: null, revision: null, pendingLocal: false }
  const set = (p) => { state = { ...state, ...p }; for (const f of listeners) { try { f(state) } catch { /* ignore */ } } }
  const lk = linkKey(o.scope, o.localId), ok_ = outboxKey(o.scope, o.localId)
  const getLink = () => readLink(o.get(lk))
  const putLink = (l) => o.set(lk, writeLink(l))
  let timer = null, running = null, rerun = false, stopped = false, unwatch = null, chan = null, failures = 0, openDb = null
  // review MEDIUM: a STOP (refused by the rules, cloud copy gone, other evaluation, unreadable…) is terminal for automatic
  // rounds — only "Sync now" (the owner) tries again
  let halted = false
  const halt = (message) => { halted = true; return set({ phase: 'stopped', message }) }
  const meterRead = () => { if (o.meter) { try { o.meter.add('reads', 1) } catch { /* counted best-effort */ } } }

  function schedule(ms) {
    if (stopped || halted) return
    if (running) { rerun = true; return }
    T.clearTimeout(timer)
    timer = T.setTimeout(() => { timer = null; runRound() }, ms)
  }
  async function runRound() {
    if (running) { rerun = true; return running }
    running = (async () => {
      try { await round() } catch (e) { onError(e) } finally { if (openDb) { try { openDb.close() } catch { /* closed */ } openDb = null } }
      running = null
      if (rerun && !stopped) { rerun = false; schedule(0) }
    })()
    return running
  }
  function onError(e) {
    if (e && e.code === 'daily-cap') return set({ phase: 'paused-cap', message: e.message })
    if (e && e.code === 'permission-denied') return halt('the cloud refused this device’s changes (your access, evaluation or a reset changed) — nothing more is sent until you check Accounts & backup')
    if (isTransient(e) || (e && /offline|network|fetch/i.test(e.message || ''))) {
      failures++
      const delay = Math.min(60_000, (CLOUD.RETRY_DELAYS_MS[Math.min(failures - 1, CLOUD.RETRY_DELAYS_MS.length - 1)] || 10_000) * failures)
      set({ phase: 'offline', message: 'offline — changes are kept on this device and sent when the connection returns' })
      return schedule(delay)
    }
    set({ phase: 'error', message: (e && e.message) || 'sync stopped' })
  }

  async function readLocalCopy() {
    const op = await openLocalHistory(o.idb, historyDbName(o.scope, o.localId))
    if (!op.ok) return { db: null, kind: 'unreadable', message: op.message }
    const db = op.db
    const r = await loadLocal(db)
    if (r.kind === 'empty') return { db, kind: 'empty' }
    if (r.kind !== 'ok') return { db, kind: 'unreadable', message: r.message }
    const p = parseArchive(r.record.archiveText)
    if (p.error) return { db, kind: 'unreadable', message: p.error }
    return { db, kind: 'ok', record: r.record, state: p.restored.state, baseline: p.restored.reviewBaseline || {} }
  }
  function extrasFor(st) {
    const b = o.boundary ? o.boundary.read() : { flat: {}, other: {} }
    const keys = checkKeysOf(st)
    return { extras: boundaryExtras({ flat: b.flat || {}, other: b.other || {}, keys }), keys }
  }

  // ---- one round ----
  async function round() {
    const link = getLink()
    if (!link) return set({ phase: 'off', message: null })
    if (link.paused) return set({ phase: 'paused', message: 'sync is paused on this device' })
    const meta = await o.readMeta(); meterRead()
    if (stopped) return
    if (!meta || meta.unavailable) throw Object.assign(new Error('the reset state could not be read (offline?)'), { code: 'unavailable' })
    if (!meta.none && meta.state !== 'done') return halt('a server reset of your account is not finished — sync waits')
    set({ phase: 'syncing' })
    const local = await readLocalCopy()
    openDb = local.db
    if (local.kind !== 'ok') return halt(local.kind === 'empty' ? 'this device’s history has nothing saved yet' : `this device’s history cannot be read (${local.message}) — nothing is synced`)
    if (local.record.archiveId !== link.historyId) return halt('this device’s history is no longer the synced one (it was replaced or restored) — turn sync on again from Accounts & backup')
    const head = await cStore.getHead(o.uid, link.historyId)
    if (stopped) return
    if (!head) return halt('the cloud copy of this history no longer exists (erased or rolled back) — this device keeps its history; turn sync on again to copy it')
    if (head.status !== 'ready') return halt('the cloud copy is archived or unfinished — nothing is synced')
    if (o.evalId && head.evalId && head.evalId !== o.evalId) return halt('this history belongs to an evaluation that is no longer current — it stays as it is')
    const { extras, keys } = extrasFor(local.state)
    const exSha = extrasSha(extras)
    const cloudChanged = head.revision !== link.base.revision
    // open conflicts are re-checked whenever the cloud moved (their "other" value is refreshed — review HIGH)
    const localChanged = local.record.payloadSha256 !== link.syncedSha || exSha !== link.syncedExtrasSha || Object.keys(link.resolve).length > 0 || (link.conflicts.length > 0 && cloudChanged)
    if (!localChanged && !cloudChanged) { failures = 0; return set({ phase: link.conflicts.length ? 'conflicts' : 'idle', conflicts: link.conflicts, revision: head.revision, lastSyncAt: link.lastSyncAt, message: null, pendingLocal: false }) }
    // reset guard on every send (pre-reset data is never re-sent without the owner's re-import)
    if (localChanged) { const g = resetGuard(meta, local.state, link.reimport ? { reimport: link.reimport } : null); if (!g.ok && !g.needsReimport) return halt(g.message) }

    let conflicts = link.conflicts.filter((c) => !link.resolve[c.id])
    let base = link.base
    if (localChanged) {
      const outbox = readOutbox(o.get(ok_))
      const pending = Object.values(outbox).filter((f) => !(base.importIds || []).includes(f.meta.importId))
      const extrasScope = new Set(keys.map((k) => recordId({ kind: BOUNDARY_KIND, key: boundaryRecordKey(k) })))
      const r = await commit(cStore, o.uid, link.historyId, { base, state: local.state, baseline: local.baseline, extras, extrasScope, pendingImports: pending, sent: link.sent }, { device: o.device || 'device', now, resolve: link.resolve })
      if (stopped) return
      if (!r.ok) {
        if (r.removedImports) return halt('a file was removed or replaced on this device; removing files is not synced — nothing was sent')
        if (r.importsMoved) return halt(r.error)
        throw new Error(r.error)
      }
      // the CURRENT conflicts, with their current values on both sides (refreshed every time — review HIGH)
      conflicts = r.conflicts.map((c) => ({ id: c.id, kind: c.kind, key: c.key, mine: c.mine, theirs: c.theirs, theirsH: c.theirsH, at: now() }))
      if (r.sent && Object.keys(r.sent).length) putLink({ ...getLink(), sent: { ...(link.sent || {}), ...r.sent } })
      // review BLOCKER 2 (re-check): the base is NOT advanced here. It moves only with a device copy actually written below
      // (a base ahead of the device would make other devices' changes look like this device's). A round that stops
      // between the commit and that write is safe without it: files the cloud already holds count as sent (sync.commit),
      // and a record this device already sent equals the cloud value (nothing is written for it again).
    }
    // the verified cloud copy (incremental read; a full read if the cache does not verify)
    let p = await pull(cStore, o.uid, link.historyId)
    if (!p.ok) { await reader.drop(o.uid, link.historyId); p = await pull(store, o.uid, link.historyId) }
    if (stopped) return
    if (!p.ok) return halt(`the cloud copy did not verify, so nothing was written on this device: ${p.error}`)
    // what this device's history becomes: the cloud copy, except unresolved conflicts keep THIS device's value
    const ids = conflicts.map((c) => c.id)
    const nextState = ids.length ? overlayRecords(p.state, local.state, link.historyId, ids, { onto: p.baseline, from: local.baseline }) : p.state
    const newBase = compactBase(p.base)
    for (const id of ids) { if (base.records[id]) newBase.records[id] = base.records[id]; else delete newBase.records[id] }
    // write it into the device copy when it differs (compare-and-swap: an edit saved meanwhile wins; next round merges it)
    let writtenSha = local.record.payloadSha256
    // review BLOCKER 1 (last line of defence): never write a device copy that would lose one of this device's files
    const nextIds = new Set(nextState.imports.map((i) => i.importId))
    const lost = local.state.imports.filter((i) => !nextIds.has(i.importId))
    if (lost.length) return halt(`${lost.map((i) => i.fileName).join(', ')} is on this device but not in the cloud copy yet, and it could not be merged — nothing was written here; import it again or turn sync off and on`)
    const prep = prepareArchive(nextState, { archiveId: link.historyId, revision: (local.record.archiveRevision || 0) + 1, savedAt: now(), commit: SYNC_TAB }, p.baseline || {})
    if (prep.error) return halt(`the cloud copy could not be saved on this device: ${prep.error}`)
    if (prep.archive.manifest.payloadSha256 !== local.record.payloadSha256) {
      const w = await writeLocal(local.db, { expectedRevision: local.record.localRevision, archiveText: prep.text, archiveId: link.historyId, archiveRevision: prep.archive.revision, payloadSha256: prep.archive.manifest.payloadSha256, savedAt: now(), tabId: SYNC_TAB })
      if (!w.ok) {
        if (w.reason === 'conflict') { rerun = true; return set({ phase: 'syncing', message: 'a newer change was saved here meanwhile — merging it next' }) }
        return halt(`the cloud copy could not be saved on this device: ${w.message}`)
      }
      writtenSha = prep.archive.manifest.payloadSha256
      try { const c = channelFor(); if (c) c.postMessage({ type: 'committed', localRevision: w.localRevision, tabId: SYNC_TAB }) } catch { /* no tab open */ }
    }
    if (stopped) return
    // boundary answers from the cloud: added where this device has none (never replacing one); the synced hash is taken
    // from the merged answers themselves (the app applies them asynchronously — review LOW)
    const cloudB = boundariesFromExtras(p.extras)
    if (o.boundary && o.boundary.merge) o.boundary.merge(cloudB)
    const curB = o.boundary ? o.boundary.read() : { flat: {}, other: {} }
    const mergedB = mergeBoundaries({ flat: curB.flat || {}, other: curB.other || {} }, cloudB)
    const afterExtras = { extras: boundaryExtras({ flat: mergedB.flat, other: mergedB.other, keys: checkKeysOf(nextState) }) }
    putLink({ ...link, base: newBase, syncedSha: writtenSha, syncedExtrasSha: extrasSha(afterExtras.extras), conflicts, resolve: {}, sent: {}, revision: p.revision, lastSyncAt: now(), evalId: head.evalId || null })
    const nowMs = Date.parse(now())
    const ob = readOutbox(o.get(ok_))
    const kept = pruneOutbox(ob, { cloudImportIds: newBase.importIds, localImportIds: nextState.imports.map((i) => i.importId) })
    for (const [id, f] of Object.entries(ob)) if (!kept[id] && !newBase.importIds.includes(id) && nowMs - Date.parse(f.at || 0) < OUTBOX_GRACE_MS) kept[id] = f
    o.set(ok_, writeOutbox(kept))
    failures = 0
    set({ phase: conflicts.length ? 'conflicts' : 'idle', conflicts, revision: p.revision, lastSyncAt: now(), message: null, pendingLocal: false })
  }

  function channelFor() {
    if (chan !== null) return chan
    try { chan = o.channel ? o.channel(historyChannelName(o.scope, o.localId)) : null } catch { chan = null }
    return chan
  }
  const onOnline = () => schedule(0)
  const onVisible = () => { if (typeof document === 'undefined' || document.visibilityState === 'visible') schedule(500) }

  return {
    get state() { return state },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    syncNow: () => { halted = false; return runRound() },
    start() {
      stopped = false
      const c = channelFor()
      if (c) c.onmessage = (ev) => { const m = ev && ev.data; if (m && m.type === 'committed' && m.tabId !== SYNC_TAB) { set({ pendingLocal: true }); schedule(LOCAL_DEBOUNCE_MS) } }
      const link = getLink()
      if (link && store.watchHead) { try { unwatch = store.watchHead(o.uid, link.historyId, (h) => { meterRead(); const l = getLink(); if (h && l && h.revision !== l.base.revision) schedule(1000) }, () => {}) } catch { unwatch = null } }
      try { window.addEventListener('online', onOnline); document.addEventListener('visibilitychange', onVisible) } catch { /* not a browser */ }
      const tick = () => { if (stopped) return; schedule(0); periodic = T.setTimeout(tick, PERIODIC_MS) }
      let periodic = T.setTimeout(tick, PERIODIC_MS)
      this._periodic = () => T.clearTimeout(periodic)
      return runRound()
    },
    stop() {
      stopped = true; T.clearTimeout(timer); if (this._periodic) this._periodic()
      try { if (unwatch) unwatch() } catch { /* closed */ }
      try { if (chan) { chan.onmessage = null; chan.close() } } catch { /* closed */ }
      try { window.removeEventListener('online', onOnline); document.removeEventListener('visibilitychange', onVisible) } catch { /* not a browser */ }
    },
    // the owner's choice for one conflict: 'mine' (send this device's value) | 'theirs' (take the other value here)
    resolve(id, choice) {
      const l = getLink(); if (!l || !['mine', 'theirs'].includes(choice)) return
      const c = l.conflicts.find((x) => x.id === id)
      putLink({ ...l, resolve: { ...l.resolve, [id]: { choice, theirsH: c && c.theirsH != null ? c.theirsH : null } } })
      halted = false
      return runRound()
    },
    pause(on) { const l = getLink(); if (!l) return; putLink({ ...l, paused: Boolean(on) }); if (!on) return runRound(); set({ phase: 'paused', message: 'sync is paused on this device' }) },
    turnOff() { o.set(lk, null); o.set(ok_, null); set({ phase: 'off', conflicts: [], message: null }) },
  }
}
