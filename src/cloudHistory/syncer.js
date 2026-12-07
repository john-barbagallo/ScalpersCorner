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
//
// SC-R2: the link, the owner's pause and the evaluation are read again before every write of a round (cloud, device copy,
// link) — a round never writes for a link that was turned off, paused or changed while it ran, and never writes back an older
// link (a pause or a choice made meanwhile stays). "idle" is set only by a round that verified this device against the cloud;
// lastSyncAt is that round's time. A save waiting to be sent (pendingLocal) or a newer cloud revision (pendingCloud) is
// marked at once. A refused write to this browser's storage is an error that is shown and tried again.
//
// P3 (integrated onto SC-R2): the rest of the trading record (plans, Discipline Guard, findings, observations, limit history,
// notes, the discipline record) and the export-boundary answers are EXTRA records of the history, all on ONE engine
// (extras.js, extrasSync.js): sent by the same three-way commit, taken into this device's stores per item with
// compare-and-swap, never over an open conflict. Their base is P3's own (linkStore xbaseKey).
import { parseArchive, prepareArchive, canonical } from '../review/archive.js'
import { openLocalHistory, loadLocal, writeLocal } from '../review/localHistory.js'
import { historyDbName, historyChannelName } from '../review/storageScope.js'
import { deriveLab } from '../review/index.js'
import { journalCandidates } from '../review/journalCandidates.js'
import { sha256Hex } from '../review/sha256.js'
import { commit, pull, compactBase, overlayRecords } from './sync.js'
import { collectExtras, historyCtx, applyToStore, describeExtra, STORE_OF, STORES } from './extras.js'
import { localMap, settleTaken, roundExtras, planTakes, baseAfter, takesByStore, effectiveBase, splitBase } from './extrasSync.js'
import { etSessionDayKey } from '../account/tradeCount.js'
import { recordId } from './codec.js'
import { resetGuard, metered, isTransient } from './guards.js'
import { cachedReader } from './cache.js'
import { readLink, writeLink, linkKey, readOutbox, writeOutbox, outboxKey, pruneOutbox, xbaseKey, readXbase, writeXbase } from './linkStore.js'
import { CLOUD } from './config.js'

export const SYNC_TAB = 'cloud-sync'
export const LOCAL_DEBOUNCE_MS = 8_000
export const PERIODIC_MS = 5 * 60_000
export const OUTBOX_GRACE_MS = 6 * 3600_000
export const ERROR_RETRY_MS = [5_000, 15_000, 60_000, 300_000]
const STORAGE_REFUSED = 'this browser’s storage is full or blocked — your history is kept, but sync cannot finish until there is room'

export const checkKeysOf = (state) => {
  const jc = journalCandidates(deriveLab(state), { lotImports: state.lotImports, imports: state.imports })
  return (jc.checks || []).map((g) => g.key).filter(Boolean)
}
const extrasSha = (extras) => sha256Hex(canonical(extras.map((x) => [x.kind, x.key, x.value])))
// P3: the device stores whose records travel with the history (extras.js) — each { read() -> data | null, update(fn) }
export { STORES }

// opts: { store (raw), kv (cache), uid, scope, localId, idb, evalId, device, now, readMeta, get, set (localStorage-like),
//         stores: { [STORES name]: { read: () => data | null (null = not known here: nothing sent, nothing removed),
//                   update: (fn: data -> data | null) => void, damaged?, clearDamaged? } } (P3; the boundary store may also
//                   be given as `boundary: { read, write }` or `{ read, merge }`), meter, channel (BroadcastChannel-like
//                   factory: name -> channel), locks (navigator.locks-like), timers: { setTimeout, clearTimeout } }
export function createCloudSync(o) {
  const T = o.timers || { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t) }
  const now = o.now || (() => new Date().toISOString())
  const store = o.meter ? metered(o.store, o.meter) : o.store
  const reader = cachedReader(store, o.kv)
  const cStore = { ...store, readAll: reader.readAll }
  const listeners = new Set()
  let state = { phase: 'starting', message: null, conflicts: [], lastSyncAt: null, revision: null, pendingLocal: false, pendingCloud: false }
  const set = (p) => { state = { ...state, ...p }; for (const f of listeners) { try { f(state) } catch { /* ignore */ } } }
  const lk = linkKey(o.scope, o.localId), ok_ = outboxKey(o.scope, o.localId)
  const getLink = () => readLink(o.get(lk))
  const put = (k, v) => { let ok; try { ok = o.set(k, v) } catch { ok = false } if (ok === false) throw Object.assign(new Error(STORAGE_REFUSED), { code: 'device-storage' }) }
  const putLink = (l) => put(lk, writeLink(l))
  const evalNow = () => (typeof o.evalId === 'function' ? o.evalId() : o.evalId) || null
  // P3: the history base lives in the link, the extras base under its own key (extrasSync.effectiveBase). The extras base is
  // written FIRST and the link only after it, each read back, so the two never disagree; a refused write is the storage error
  // above. The link mirrors only the boundary answers (what an older build manages itself), not every extra record twice.
  const xk = xbaseKey(o.scope, o.localId)
  const getX = (l) => readXbase(o.get(xk), l.historyId)
  const putBase = (l, eff, extra = {}) => {
    const sp = splitBase(eff)
    const xs = writeXbase(l.historyId, sp.xbase)
    put(xk, xs); if (o.get(xk) !== xs) throw Object.assign(new Error(STORAGE_REFUSED), { code: 'device-storage' })
    const mirror = Object.fromEntries(Object.entries(sp.xbase).filter(([id]) => id.startsWith('x.boundary~')))
    const ls = writeLink({ ...l, base: { ...sp.base, records: { ...sp.base.records, ...mirror } }, ...extra })
    put(lk, ls); if (o.get(lk) !== ls) throw Object.assign(new Error(STORAGE_REFUSED), { code: 'device-storage' })
  }
  // review (a11y B1): only a STARTED syncer (the tab holding the device's sync lock) reacts to local changes
  let started = false, lastCtx = null
  let timer = null, running = null, rerun = false, stopped = false, unwatch = null, chan = null, failures = 0, openDb = null
  // review MEDIUM: a STOP (refused by the rules, cloud copy gone, other evaluation, unreadable…) is terminal for automatic
  // rounds — only "Sync now" (the owner) tries again
  // — or the event that removes its cause: another evaluation chosen ('evaluation'), the device's history saved again ('item')
  let halted = null
  const halt = (message, cause = 'stop') => { halted = cause; return set({ phase: 'stopped', message }) }
  const EVAL_MSG = 'this history belongs to an evaluation that is no longer current — it stays as it is'
  // may this round still write? (true = it must end here; the state says why)
  function ended(link, head) {
    if (stopped) return true
    const l = getLink()
    if (!l) { set({ phase: 'off', conflicts: [], message: null }); return true }
    if (l.historyId !== link.historyId) { rerun = true; return true }
    if (l.paused) { set({ phase: 'paused', message: 'sync is paused on this device' }); return true }
    if (head) { const e = evalNow(); if (e && head.evalId && head.evalId !== e) { halt(EVAL_MSG, 'evaluation'); return true } }
    return false
  }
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
      let error = null
      try { await round() } catch (e) { error = e } finally { if (openDb) { try { openDb.close() } catch { /* closed */ } openDb = null } }
      running = null
      // a failed round waits its back-off (also when something asked for another round meanwhile)
      if (error) { rerun = false; onError(error) }
      else if (rerun && !stopped) { rerun = false; schedule(0) }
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
    schedule(ERROR_RETRY_MS[Math.min(failures++, ERROR_RETRY_MS.length - 1)])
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
  // P3: the device stores (a caller's `boundary` is the boundary store)
  const io = { ...(o.stores || {}) }
  if (!io.boundary && o.boundary) {
    const b = o.boundary
    // { read, merge }: an exact replacement of the answers that changed is a merge that takes each of them
    const write = b.write ? (n) => b.write(n) : b.merge ? (n, cur) => b.merge({ flat: n.flat || {}, other: n.other || {} }, { take: new Set([...Object.keys(cur.flat || {}), ...Object.keys(cur.other || {}), ...Object.keys(n.flat || {}), ...Object.keys(n.other || {})]) }) : null
    io.boundary = { read: () => b.read(), update: (fn) => { const cur = b.read(); const n = fn(cur); if (n && write) write(n, cur || {}) } }
  }
  const readStores = () => Object.fromEntries(STORES.map((n) => { try { const d = io[n] && io[n].read ? io[n].read() : null; return [n, d == null ? null : d] } catch { return [n, null] } }))
  // which of this device's records belong to the history (extras.js historyCtx), from the history itself and its head
  function contextFor(st, head) {
    const lab = deriveLab(st)
    const jc = journalCandidates(lab, { lotImports: st.lotImports, imports: st.imports })
    const ctx = historyCtx({ localId: o.localId, evalId: (head && head.evalId) || null, state: st, headCreatedAt: head && head.createdAt, today: etSessionDayKey(new Date(now())), tradingDays: lab.trips.map((t) => t.tradingDay) })
    ctx.checkKeys = new Set((jc.checks || []).map((g) => g.key).filter(Boolean))
    return ctx
  }
  const extrasFor = (st, head) => { const ctx = contextFor(st, head); return { ctx, c: collectExtras(readStores(), ctx) } }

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
    if (ended(link, head)) return
    let recovered = []
    const X = extrasFor(local.state, head)
    let base = effectiveBase(link, getX(link))
    // a store the app found DAMAGED when it loaded it (and replaced with an empty one): what was agreed for its records is
    // forgotten, so the cloud's are taken back here and nothing is removed anywhere (P3 security re-check HIGH 2)
    // A store the record guard still holds (SC-R1.3: it reads as unknown) keeps its mark until the trader set the record aside
    // and the store can be read again: only then is it acted on (an empty store before that would read as removals)
    const readable = readStores()
    const damaged = STORES.filter((n) => { try { return readable[n] != null && Boolean(io[n] && io[n].damaged && io[n].damaged()) } catch { return false } })
    if (damaged.length) {
      const records = Object.fromEntries(Object.entries(base.records).filter(([id]) => !(id.startsWith('x.') && damaged.includes(STORE_OF[id.slice(0, id.indexOf('~'))]))))
      base = { ...base, records }
      putBase(getLink(), base, { taken: {} })
      for (const n of damaged) { try { io[n].clearDamaged() } catch { /* asked again next round */ } }
      recovered = damaged
    }
    // P3: takes of an earlier round that have now landed on this device move the base (extrasSync.settleTaken)
    const settled = settleTaken(base, getLink().taken, localMap(X.c), X.c.kinds)
    if (settled.changed) { base = settled.base; putBase(getLink(), base, { taken: settled.taken }) }
    const pendingTakes = Object.keys(settled.taken).filter((id) => X.c.kinds.has(id.slice(0, id.indexOf('~')))).length
    const exSha = extrasSha(X.c.extras)
    const cloudChanged = head.revision !== base.revision
    // open conflicts are re-checked whenever the cloud moved (their "other" value is refreshed — review HIGH); records held
    // until the 18:00 ET roll are looked at again once it passed; takes not landed yet are looked at again
    const localChanged = local.record.payloadSha256 !== link.syncedSha || exSha !== link.syncedExtrasSha || Object.keys(link.resolve).length > 0 || Object.keys(link.sent).length > 0 || (link.conflicts.length > 0 && cloudChanged) || Boolean(link.heldDay && link.heldDay !== X.ctx.today) || pendingTakes > 0
    if (!localChanged && !cloudChanged) return finished({ conflicts: link.conflicts, revision: head.revision, notice: link.notice })
    // reset guard on every send (pre-reset data is never re-sent without the owner's re-import)
    if (localChanged) { const g = resetGuard(meta, local.state, link.reimport ? { reimport: link.reimport } : null); if (!g.ok && !g.needsReimport) return halt(g.message) }

    let conflicts = link.conflicts.filter((c) => !link.resolve[c.id])
    const theirs = new Set(Object.entries(link.resolve).filter(([, r]) => r && r.choice === 'theirs').map(([id]) => id))
    let partial = false, guarded = []
    if (localChanged) {
      const outbox = readOutbox(o.get(ok_))
      const pending = Object.values(outbox).filter((f) => !(base.importIds || []).includes(f.meta.importId))
      // P3: at most MAX_EXTRA_WRITES changed extras per round (the rest next round); never a mass removal (extrasSync)
      const rx = roundExtras(X.c, base)
      partial = rx.partial; guarded = rx.guarded
      // what is about to be sent is kept first: a later round then knows it, also when this tab closes or the answer is lost
      const remember = (s) => { const l = getLink(); if (l && l.historyId === link.historyId) putLink({ ...l, sent: { ...l.sent, ...Object.fromEntries(Object.entries(s).map(([id, x]) => [id, [...(l.sent[id] || []), x].slice(-8)])) } }) }
      const r = await commit(cStore, o.uid, link.historyId, { base, state: local.state, baseline: local.baseline, extras: rx.extras.map(({ kind, key, value }) => ({ kind, key, value })), extrasScope: rx.scope, pendingImports: pending, sent: link.sent }, { device: o.device || 'device', now, resolve: link.resolve, guard: () => (ended(link, head) ? 'ended' : null), onSend: remember })
      if (stopped || r.guarded) return
      if (!r.ok) {
        if (r.tooLarge) return halt(`${r.error}; this device keeps it`, 'item')
        if (r.removedImports) return halt('a file was removed or replaced on this device; removing files is not synced — nothing was sent')
        if (r.importsMoved) return halt(r.error)
        if (r.moved) await reader.drop(o.uid, link.historyId) // the next round reads everything again
        throw new Error(r.error)
      }
      // the CURRENT conflicts, with their current values on both sides (refreshed every time — review HIGH)
      conflicts = r.conflicts.map((c) => ({ id: c.id, kind: c.kind, key: c.key, mine: c.mine, theirs: c.theirs, theirsH: c.theirsH, at: now(), ...(String(c.kind || '').startsWith('x.') ? { label: describeExtra(c.kind, c.key, c.mine || c.theirs) } : {}) }))
      // review BLOCKER 2 (re-check): the base is NOT advanced here. It moves only with a device copy actually written below
      // (a base ahead of the device would make other devices' changes look like this device's). A round that stops
      // between the commit and that write is safe without it: files the cloud already holds count as sent (sync.commit),
      // and a record this device already sent equals the cloud value (nothing is written for it again).
    }
    // the verified cloud copy (cache.js: incremental, and read again in full when that does not verify)
    const p = await pull(cStore, o.uid, link.historyId)
    if (ended(link, head)) return
    if (!p.ok) return halt(`the cloud copy did not verify, so nothing was written on this device: ${p.error}`)
    // what this device's history becomes: the cloud copy, except unresolved conflicts keep THIS device's value
    const ids = conflicts.map((c) => c.id).filter((id) => !id.startsWith('x.'))
    const nextState = ids.length ? overlayRecords(p.state, local.state, link.historyId, ids, { onto: p.baseline, from: local.baseline }) : p.state
    let newBase = compactBase(p.base)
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
      if (ended(link, head)) return
      const w = await writeLocal(local.db, { expectedRevision: local.record.localRevision, archiveText: prep.text, archiveId: link.historyId, archiveRevision: prep.archive.revision, payloadSha256: prep.archive.manifest.payloadSha256, savedAt: now(), tabId: SYNC_TAB })
      if (!w.ok) {
        if (w.reason === 'conflict') { rerun = true; return set({ phase: 'syncing', message: 'a newer change was saved here meanwhile — merging it next' }) }
        return halt(`the cloud copy could not be saved on this device: ${w.message}`)
      }
      writtenSha = prep.archive.manifest.payloadSha256
      try { const c = channelFor(); if (c) c.postMessage({ type: 'committed', localRevision: w.localRevision, tabId: SYNC_TAB }) } catch { /* no tab open */ }
    }
    if (ended(link, head)) return
    // P3: the cloud's extra records INTO this device's stores (extrasSync.planTakes: edits, additions and removals made
    // elsewhere; never over an open conflict or over an item changed here meanwhile — compare-and-swap per item)
    const X2 = extrasFor(nextState, head)
    const conflictIds = new Set(conflicts.map((c) => c.id))
    const plan = planTakes({ local: localMap(X2.c), kinds: X2.c.kinds, cloud: p.extras, cloudBase: newBase.records, base, conflicts: conflictIds, theirs, ctx: X2.ctx })
    // WRITE-AHEAD: the takes are remembered BEFORE any value is applied to a store, so a round that cannot save its place
    // afterwards (storage full) never leaves a taken value looking like this device's own addition or edit
    if (plan.takes.length) {
      const ahead = { ...(getLink().taken || {}) }
      for (const t of plan.takes) ahead[t.id] = { from: t.expect ?? null, to: t.to ?? null, toB: t.toB ?? null }
      putBase(getLink(), base, { taken: ahead })
    }
    const refused = []
    for (const [name, changes] of takesByStore(plan.takes)) {
      if (!io[name] || !io[name].update) continue
      // (a store that applies later settles when it has SAVED the value: changed -> settleNow)
      try { io[name].update((data) => { if (data == null) return null; const r = applyToStore(data, changes, X2.ctx); refused.push(...r.refused); return r.applied.length ? r.data : null }) } catch { /* the store refused: the base stays, the next round tries again */ }
    }
    const X3 = extrasFor(nextState, head)
    const after = baseAfter({ cloudBase: newBase, oldBase: base, local: localMap(X3.c), kinds: X3.c.kinds, takes: plan.takes, conflicts: conflictIds, cloud: p.extras })
    lastCtx = X3.ctx
    newBase = after.base
    const notes = []
    if (plan.held) notes.push(`${plan.held} of today’s readiness or limit records from another device will appear here after the 18:00 ET roll`)
    if (refused.length) notes.push(`${refused.length} item${refused.length === 1 ? '' : 's'} from another device could not be added here (${[...new Set(refused.map((r) => describeExtra(r.kind, r.key, r.raw)))].slice(0, 3).join('; ')}) — this device’s own are kept`)
    if (guarded.length) notes.push('this device holds far fewer records than the cloud copy for some items, so none of them were removed from it — check this device’s data')
    if (recovered.length) notes.push(`some records on this device could not be read when the app opened (${recovered.map((n) => ({ notes: 'daily notes', disc: 'discipline record', boundary: 'boundary answers' })[n] || n).join(', ')}): they were taken back from your cloud history, and nothing was removed from it`)
    if (X3.c.tooLarge.length) notes.push(`${X3.c.tooLarge.length} item${X3.c.tooLarge.length === 1 ? ' is' : 's are'} too large to sync and stay${X3.c.tooLarge.length === 1 ? 's' : ''} on this device`)
    const notice = notes.length ? notes.join('. ') : null
    // synced only when this device holds exactly the base: an edit typed while the round ran (a take skipped by
    // compare-and-swap) is still to be sent — a later round must commit it, never count it as sent
    const dirty = X3.c.extras.some((x) => { const b = newBase.records[recordId({ kind: x.kind, key: x.key })]; return !b || b.h !== x.hash })
    // onto the link as it is NOW: a pause or a choice made during this round stays, one turned off does not come back
    const cur = getLink()
    if (!cur) return set({ phase: 'off', conflicts: [], message: null })
    if (cur.historyId !== link.historyId) { rerun = true; return }
    const choices = Object.fromEntries(Object.entries(cur.resolve).filter(([id, v]) => conflictIds.has(id) && JSON.stringify(v) !== JSON.stringify(link.resolve[id])))
    putBase(cur, newBase, { taken: after.taken, syncedSha: writtenSha, syncedExtrasSha: partial || dirty ? null : extrasSha(X3.c.extras), conflicts, resolve: choices, sent: {}, revision: p.revision, lastSyncAt: now(), evalId: head.evalId || null, heldDay: plan.held ? X3.ctx.today : null, notice })
    if (Object.keys(choices).length || partial) rerun = true
    const nowMs = Date.parse(now())
    const ob = readOutbox(o.get(ok_))
    const kept = pruneOutbox(ob, { cloudImportIds: newBase.importIds, localImportIds: nextState.imports.map((i) => i.importId) })
    for (const [id, f] of Object.entries(ob)) if (!kept[id] && !newBase.importIds.includes(id) && nowMs - Date.parse(f.at || 0) < OUTBOX_GRACE_MS) kept[id] = f
    if (Object.keys(kept).length || Object.keys(ob).length) put(ok_, writeOutbox(kept))
    finished({ conflicts, revision: p.revision, notice, partial })
  }
  // a round that verified this device against the cloud (the only way to "idle")
  // P3: a round that sent only part of this device's records says so and is not "idle"; its notice is shown
  function finished({ conflicts, revision, notice = null, partial = false }) {
    failures = 0
    const l = getLink()
    if (l && l.paused) return set({ phase: 'paused', conflicts, revision, lastSyncAt: now(), message: 'sync is paused on this device' })
    set({ phase: conflicts.length ? 'conflicts' : partial ? 'syncing' : 'idle', conflicts, revision, lastSyncAt: now(), message: partial ? 'sending the rest of this device’s records next' : notice || null, pendingLocal: rerun && state.pendingLocal, pendingCloud: rerun && state.pendingCloud })
  }

  // A store that applies the cloud's value LATER than the round (the app's React state) has SAVED it when this device's
  // storage is written: the take is settled then, so an edit made right afterwards is an edit of the cloud value (never
  // a false conflict, never mistaken for the old value). Nothing moves until the value is really stored.
  function settleNow() {
    const l = getLink()
    if (!l || !lastCtx || !l.taken || !Object.keys(l.taken).length) return
    const c = collectExtras(readStores(), lastCtx)
    const st = settleTaken(effectiveBase(l, getX(l)), l.taken, localMap(c), c.kinds)
    if (st.changed) putBase(l, st.base, { taken: st.taken }) // a refused write leaves both as they were: the next round settles it
  }

  function channelFor() {
    if (chan !== null) return chan
    try { chan = o.channel ? o.channel(historyChannelName(o.scope, o.localId)) : null } catch { chan = null }
    return chan
  }
  const onOnline = () => schedule(0)
  const onOffline = () => { if (!halted && !['off', 'paused'].includes(state.phase)) set({ phase: 'offline', message: 'offline — changes are kept on this device and sent when the connection returns' }) }
  const onVisible = () => { if (typeof document === 'undefined' || document.visibilityState === 'visible') schedule(500) }

  // something of this history was saved or answered on this device (its history, or a store that travels with it, in this
  // tab or another): it waits to be sent. Only a STARTED syncer reacts (P3 a11y B1: a tab without the sync lock never runs rounds)
  function changed() {
    if (stopped || !started || !getLink()) return
    if (halted === 'item') halted = null
    try { settleNow() } catch { /* the next round settles it */ }
    set({ pendingLocal: true })
    schedule(LOCAL_DEBOUNCE_MS)
  }

  return {
    changed,
    localChange: changed,
    get state() { return state },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    syncNow: () => { halted = null; return runRound() },
    // the link (another tab), or the evaluation, changed: look again -> true when a stop was lifted by it
    recheck() {
      const l = getLink()
      if (!l) { set({ phase: 'off', conflicts: [], message: null }); return false }
      if (l.paused) { set({ phase: 'paused', message: 'sync is paused on this device' }); return false }
      const lifted = halted === 'evaluation'
      if (lifted) halted = null
      if (!halted && !stopped) schedule(0)
      return lifted
    },
    settled: () => running || Promise.resolve(),
    start() {
      stopped = false; started = true
      const c = channelFor()
      if (c) c.onmessage = (ev) => { const m = ev && ev.data; if (m && m.type === 'committed' && m.tabId !== SYNC_TAB) changed() }
      const link = getLink()
      if (link && store.watchHead) { try { unwatch = store.watchHead(o.uid, link.historyId, (h) => { meterRead(); const l = getLink(); if (h && l && h.revision !== l.base.revision) { if (!running) set({ pendingCloud: true }); schedule(1000) } }, () => { schedule(1000) }) } catch { unwatch = null } }
      try { window.addEventListener('online', onOnline); window.addEventListener('offline', onOffline); document.addEventListener('visibilitychange', onVisible) } catch { /* not a browser */ }
      const tick = () => { if (stopped) return; schedule(0); periodic = T.setTimeout(tick, PERIODIC_MS) }
      let periodic = T.setTimeout(tick, PERIODIC_MS)
      this._periodic = () => T.clearTimeout(periodic)
      return runRound()
    },
    stop() {
      stopped = true; started = false; T.clearTimeout(timer); if (this._periodic) this._periodic()
      try { if (unwatch) unwatch() } catch { /* closed */ }
      try { if (chan) { chan.onmessage = null; chan.close() } } catch { /* closed */ }
      chan = null
      try { window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOffline); document.removeEventListener('visibilitychange', onVisible) } catch { /* not a browser */ }
      return running || Promise.resolve() // the round still on its way out (it writes nothing more)
    },
    // the owner's choice for one conflict: 'mine' (send this device's value) | 'theirs' (take the other value here)
    resolve(id, choice) {
      const l = getLink(); if (!l || !['mine', 'theirs'].includes(choice)) return
      const c = l.conflicts.find((x) => x.id === id)
      try { putLink({ ...l, resolve: { ...l.resolve, [id]: { choice, theirsH: c && c.theirsH != null ? c.theirsH : null } } }) } catch (e) { return onError(e) }
      halted = null
      return runRound()
    },
    pause(on) { const l = getLink(); if (!l) return; try { putLink({ ...l, paused: Boolean(on) }) } catch (e) { return onError(e) } if (!on) return runRound(); set({ phase: 'paused', message: 'sync is paused on this device' }) },
    turnOff() { o.set(lk, null); o.set(ok_, null); o.set(xk, null); set({ phase: 'off', conflicts: [], message: null }) },
  }
}
