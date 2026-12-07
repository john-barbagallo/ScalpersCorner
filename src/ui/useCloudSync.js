// CLOUD HISTORY P2 — the app's automatic sync of the CURRENT history (src/cloudHistory/syncer.js), once the owner turned it
// on for that history on this device (a link in linkStore.js). One tab per browser runs the rounds and hands over when it
// closes (leadership.js); the other tabs say that another tab syncs. Built only with VITE_CLOUD_HISTORY=1 (App.jsx).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createCloudSync } from '../cloudHistory/syncer.js'
import { leadership } from '../cloudHistory/leadership.js'
import { firestoreStore } from '../cloudHistory/firestoreStore.js'
import { idbKV } from '../cloudHistory/cache.js'
import { usageMeter } from '../cloudHistory/guards.js'
import { diskStores, diskAnnounce } from '../cloudHistory/deviceStores.js'
import { STORES, collectExtras, historyCtx } from '../cloudHistory/extras.js' // STORES from here, not syncer.js (a test replaces the syncer)
import { deriveLab } from '../review/index.js'
import { journalCandidates } from '../review/journalCandidates.js'
import { etSessionDayKey } from '../account/tradeCount.js'
import { readLink, linkKey, readOutbox, outboxKey, addToOutbox, writeOutbox, xbaseKey } from '../cloudHistory/linkStore.js'
import { readResetMeta } from '../erase/resetMeta.js'
import { getWriteGen } from '../erase/writeGen.js'

// P3: every store the sync reads and writes, each read at the moment it is used (the app's latest state)
function syncStores({ scope, get, set, ssRef, lockRef }) {
  const disk = diskStores({ scope, get, set, announce: diskAnnounce, locked: () => Boolean(lockRef.current && lockRef.current()) })
  const out = {}
  for (const n of STORES) {
    out[n] = disk[n] || {
      read: () => { const s = ssRef.current && ssRef.current[n]; return s && !(lockRef.current && lockRef.current()) ? s.read() : null },
      update: (fn) => { const s = ssRef.current && ssRef.current[n]; if (s && !(lockRef.current && lockRef.current())) s.update(fn) },
      damaged: () => { const s = ssRef.current && ssRef.current[n]; return Boolean(s && s.damaged && s.damaged()) },
      clearDamaged: () => { const s = ssRef.current && ssRef.current[n]; if (s && s.clearDamaged) s.clearDamaged() },
    }
  }
  return out
}

export function cloudDeps({ db, scope }) {
  const idb = typeof indexedDB !== 'undefined' ? indexedDB : null
  return {
    store: firestoreStore(db, { gen: () => getWriteGen() || 0 }),
    kv: idb ? idbKV(idb, `tc-cloud-cache-${scope}`) : null,
    idb,
    channel: (n) => (typeof BroadcastChannel !== 'undefined' && n ? new BroadcastChannel(n) : null),
  }
}

// props: enabled, uid, db, scope, localId (the current history), evalId, get / set (localStorage-like; set answers false when the
//        browser refused), device,
//        stateStores (P3): the stores the app holds in React state — { boundary, notes, disc }: each { read() -> data | null,
//        update(fn) } (App.jsx); locked() -> true while an erase holds the tab. The disk-first stores (plans, guard, adopted
//        findings, observations, limit history) are read and written here exactly as the app writes them (deviceStores.js).
//        Without stateStores, boundary { flat, other } + onBoundaries(next) are the boundary store (the P2 / SC-R2 props).
// watchWrites (P3): (fn: key -> void) -> unsubscribe — every storage write the app makes (App.jsx storageSet); a write to a
//        store that travels with the history starts a round (debounced), as the history's own saves do
export const SYNCED_PREFIXES = ['tc-trade-plans-', 'tc-guard-', 'tc-adopt-', 'tc-intel-obs-', 'tc-session-limit-audit-', 'tc-day-notes-', 'tc-discipline-', 'tc-flat-']
export function useCloudSync({ enabled, uid, db, scope, localId, evalId = null, stateStores = null, locked = () => false, watchWrites = null, boundary = null, onBoundaries = null, get, set, device = 'device' }) {
  const [ver, setVer] = useState(0)
  const link = useMemo(() => (enabled && scope && localId ? readLink(get(linkKey(scope, localId))) : null), [enabled, scope, localId, ver, get]) // eslint-disable-line react-hooks/exhaustive-deps
  const bRef = useRef(boundary); bRef.current = boundary
  const onBRef = useRef(onBoundaries); onBRef.current = onBoundaries
  const ssRef = useRef(stateStores); ssRef.current = stateStores || (boundary || onBoundaries ? { boundary: { read: () => bRef.current || { flat: {}, other: {} }, update: (fn) => { const n = fn(bRef.current || { flat: {}, other: {} }); if (n) { bRef.current = { flat: n.flat || {}, other: n.other || {} }; if (onBRef.current) onBRef.current(bRef.current) } } } } : null)
  const lockRef = useRef(locked); lockRef.current = locked
  const evalRef = useRef(evalId); evalRef.current = evalId
  const [status, setStatus] = useState(null)
  const [outboxProblem, setOutboxProblem] = useState(null)
  const syncRef = useRef(null)
  const leadingRef = useRef(false)
  const historyId = link ? link.historyId : null

  useEffect(() => {
    leadingRef.current = false
    if (!enabled || !historyId || !uid || !db || !scope || !localId) { setStatus(null); syncRef.current = null; return undefined }
    let alive = true
    const deps = cloudDeps({ db, scope })
    if (!deps.kv || !deps.idb) { setStatus({ phase: 'stopped', message: 'this browser keeps no local storage here, so sync cannot run' }); return undefined }
    setStatus({ phase: 'starting' })
    const s = createCloudSync({
      ...deps, uid, scope, localId, evalId: () => evalRef.current, device, get, set,
      readMeta: () => readResetMeta(async () => { const { doc, getDoc } = await import('firebase/firestore'); const d = await getDoc(doc(db, 'users', uid, 'meta', 'reset')); return d.exists() ? d.data() : null }),
      meter: usageMeter({ storage: { get, set }, key: `tc-cloud-usage-${scope}` }),
      stores: syncStores({ scope, get, set, ssRef, lockRef }),
    })
    syncRef.current = s
    const unsub = s.subscribe((x) => { if (alive) setStatus({ ...x }) })
    // P3: a write to a store that travels with the history (this tab: watchWrites; another tab of this browser: a storage
    // event) waits to be sent — only the leading tab's syncer reacts (syncer.changed)
    const travels = (key) => typeof key === 'string' && key.includes(scope) && SYNCED_PREFIXES.some((p) => key.startsWith(p))
    const unwrite = watchWrites ? watchWrites((key) => { if (alive && travels(key)) s.changed() }) : null
    const onStorage = (ev) => { if (alive && ev && travels(ev.key)) s.changed() }
    try { window.addEventListener('storage', onStorage) } catch { /* not a browser */ }
    const leave = leadership({
      locks: typeof navigator !== 'undefined' ? navigator.locks : null, name: `tc-cloud-sync-${scope}-${localId}`,
      lead: () => { leadingRef.current = true; s.start() },
      follow: () => setStatus({ phase: 'follower', message: 'another tab of this browser runs the sync of this history — its state is shown there' }),
    })
    return () => { alive = false; leadingRef.current = false; unsub(); if (unwrite) unwrite(); try { window.removeEventListener('storage', onStorage) } catch { /* not a browser */ } leave(s.stop()); if (syncRef.current === s) syncRef.current = null }
  }, [enabled, historyId, uid, db, scope, localId]) // eslint-disable-line react-hooks/exhaustive-deps

  // an export-boundary answer given here (or in another tab) waits to be sent like any other change
  const flat = boundary && boundary.flat, other = boundary && boundary.other
  useEffect(() => { const s = syncRef.current; if (leadingRef.current && s && s.changed) s.changed() }, [flat, other])

  // the evaluation is not part of leadership: the running sync only looks again
  useEffect(() => { const s = syncRef.current; if (leadingRef.current && s && s.recheck) s.recheck() }, [evalId])

  // another tab turned sync on, off or paused it (or made a choice): this tab follows at once
  useEffect(() => {
    const key = enabled && scope && localId ? linkKey(scope, localId) : null
    if (!key || typeof window === 'undefined') return undefined
    const onStorage = (e) => {
      if (e.key !== key && e.key !== null) return
      setVer((v) => v + 1)
      const s = syncRef.current
      if (leadingRef.current && s && s.recheck) s.recheck()
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [enabled, scope, localId])

  // the Lab hands over each file it reads; kept only for a synced history (see linkStore.js OUTBOX). A file that cannot be kept
  // is said: it still syncs, unless another device's new files arrive first (then it must be imported again here).
  const onFileRead = useCallback(({ text, meta, adapterId }) => {
    if (!enabled || !scope || !localId || !readLink(get(linkKey(scope, localId)))) return
    const r = addToOutbox(readOutbox(get(outboxKey(scope, localId))), { text, meta, adapterId })
    const kept = r.ok && set(outboxKey(scope, localId), writeOutbox(r.files)) !== false
    setOutboxProblem(kept ? null : `${(meta && meta.fileName) || 'A file'} is saved in your history, but this browser has no room for the copy sync may need if another device sends new files first; you may be asked to import it again here.`)
  }, [enabled, scope, localId, get, set])
  useEffect(() => { setOutboxProblem(null) }, [scope, localId, historyId])

  return {
    link, status, outboxProblem,
    linked: () => setVer((v) => v + 1),
    syncNow: () => (syncRef.current ? syncRef.current.syncNow() : null),
    resolve: (id, choice) => (syncRef.current ? syncRef.current.resolve(id, choice) : null),
    pause: (on) => { if (syncRef.current) syncRef.current.pause(on); setVer((v) => v + 1) },
    turnOff: () => { if (syncRef.current) syncRef.current.turnOff(); else { set(linkKey(scope, localId), null); set(outboxKey(scope, localId), null); set(xbaseKey(scope, localId), null) } setVer((v) => v + 1) },
    onFileRead,
    // P3: what turning sync on would send besides the history file, per group (shown before the owner consents)
    previewExtras: (state) => {
      if (!state || !scope || !localId) return null
      const lab = deriveLab(state)
      const jc = journalCandidates(lab, { lotImports: state.lotImports, imports: state.imports })
      const ctx = historyCtx({ localId, evalId, state, headCreatedAt: new Date().toISOString(), today: etSessionDayKey(new Date()), tradingDays: lab.trips.map((t) => t.tradingDay) })
      ctx.checkKeys = new Set((jc.checks || []).map((g) => g.key).filter(Boolean))
      const st = syncStores({ scope, get, set, ssRef, lockRef })
      const c = collectExtras(Object.fromEntries(STORES.map((n) => [n, st[n].read()])), ctx)
      const n = (kinds) => c.extras.filter((x) => kinds.includes(x.kind)).length
      return { plans: n(['x.plan']), versions: n(['x.gv']), pauses: n(['x.gp']), adopted: n(['x.adopt']), notes: n(['x.note', 'x.refl', 'x.commit', 'x.assess']), observations: n(['x.obs']), limits: n(['x.limit']), tooLarge: c.tooLarge.length }
    },
  }
}
