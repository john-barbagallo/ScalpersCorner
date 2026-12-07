// CLOUD HISTORY P1 — More › Accounts & backup › "Cloud copy". Built ONLY when vite.config.js __CLOUD_HISTORY__ is true
// (VITE_CLOUD_HISTORY=1); a default production build ships none of it (tools/check-prod-artifact.js).
//
// Two explicit, owner-started actions — nothing here runs on its own (no automatic synchronization in P1):
//   * THIS DEVICE -> CLOUD: copy the current history (first copy = migration), or send its later changes. The owner sees
//     what will be sent and consents first; progress shows; an interrupted copy resumes; the cloud copy is read back and
//     must be IDENTICAL (manifest + boundary answers) before it is called verified. Changes made elsewhere are conflicts
//     with both values shown — never overwritten.
//   * CLOUD -> THIS DEVICE (read-only): list the account's complete cloud copies, open one as an ARCHIVED (read-only)
//     history on this device through the existing restore path (its own full verification), and add its export-boundary
//     answers where this device has none. Nothing on this device is overwritten.
import { useEffect, useMemo, useRef, useState } from 'react'
import { conflictText } from '../cloudHistory/conflictText.js'
import { parseArchive } from '../review/archive.js'
import { deriveLab } from '../review/index.js'
import { journalCandidates } from '../review/journalCandidates.js'
import { firestoreStore } from '../cloudHistory/firestoreStore.js'
import { planCopy, copyToCloud, updateCloudCopy, listCloudCopies, openCloudCopy, enableSync, adoptOnDevice } from '../cloudHistory/session.js'
import { mergeBoundaries } from '../cloudHistory/boundaries.js'
import { usageMeter } from '../cloudHistory/guards.js'
import { readResetMeta } from '../erase/resetMeta.js'
import { CLOUD } from '../cloudHistory/config.js'

// P2: the synced history's live state on this device, and the owner's choices
const PHASE = {
  starting: 'Starting…', syncing: 'Syncing…', idle: 'Synced', conflicts: 'Needs your choice', offline: 'Offline — changes are kept here and sent when you are back online',
  paused: 'Paused on this device', 'paused-cap': 'Paused until tomorrow (today’s cloud limit on this device)', follower: 'Kept in sync by another tab of this browser', stopped: 'Stopped', error: 'Not finished — it tries again by itself', off: 'Off',
}
// "Synced" belongs to a verified round and its time, and only while nothing waits to be sent or received
const phaseText = (st) => (st.phase !== 'idle' ? PHASE[st.phase] || st.phase : st.pendingLocal ? 'Sending soon — a change here waits to be sent' : st.pendingCloud ? 'Receiving — another device sent a change' : st.lastSyncAt ? 'Synced' : 'Starting…')
// a conflict in the trader's words (what changed, both values in their units)
function SyncStatus({ sync }) {
  const st = sync.status || { phase: 'starting' }
  const paused = st.phase === 'paused' || Boolean(sync.link && sync.link.paused)
  // P3 review M3: a choice is applied once (the pair is disabled meanwhile) and focus lands on the status line afterwards
  const [choosing, setChoosing] = useState(null)
  const statusRef = useRef(null)
  const choose = async (id, choice) => {
    setChoosing(id)
    try { await sync.resolve(id, choice) } finally { setChoosing(null); try { if (statusRef.current) statusRef.current.focus() } catch { /* gone */ } }
  }
  return (
    <div className="ch-sync" data-testid="ch-sync">
      <p ref={statusRef} tabIndex={-1} className={`ch-sync__line ch-sync__line--${st.phase}`} role="status" data-testid="ch-sync-status"><b>Cloud sync: {phaseText(st)}</b>{st.lastSyncAt ? <> · {st.phase === 'idle' && !st.pendingLocal && !st.pendingCloud ? '' : 'last synced '}{fmtWhen(st.lastSyncAt)}</> : null}{st.revision ? <span className="ah-muted"> · revision {st.revision}</span> : null}</p>
      <p className="ah-muted" aria-live="polite" data-testid="ch-sync-note">{st.message || ''}</p>
      {sync.outboxProblem ? <p className="ah-bad" role="alert" data-testid="ch-outbox">{sync.outboxProblem}</p> : null}
      {st.conflicts && st.conflicts.length ? (
        <ul className="ch-conflicts" data-testid="ch-sync-conflicts">
          {st.conflicts.map((c, i) => (
            <li key={c.id}>
              <p id={`ch-conflict-${i}`}><b>{conflictText(c).what}</b> — changed on this device and on another one since the last sync; nothing was overwritten. Choose which to keep:</p>
              <div className="ch-both"><span>This device: <q>{conflictText(c).mine}</q></span><span>Other device: <q>{conflictText(c).theirs}</q></span></div>
              <span className="ah-actions">
                <button type="button" className="lab-btn" aria-describedby={`ch-conflict-${i}`} disabled={choosing != null} onClick={() => choose(c.id, 'mine')} data-testid="ch-keep-mine">Keep this device’s version</button>
                <button type="button" className="lab-btn" aria-describedby={`ch-conflict-${i}`} disabled={choosing != null} onClick={() => choose(c.id, 'theirs')} data-testid="ch-keep-theirs">Keep the other device’s version</button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <span className="ah-actions">
        <button type="button" className="lab-btn" onClick={() => sync.syncNow()} disabled={paused || st.phase === 'syncing' || st.phase === 'follower'} data-testid="ch-sync-now">Sync now</button>
        <button type="button" className="lab-btn" onClick={() => sync.pause(!paused)} disabled={st.phase === 'follower'} data-testid="ch-sync-pause">{paused ? 'Resume sync' : 'Pause sync'}</button>
        <button type="button" className="lab-btn" onClick={() => sync.turnOff()} data-testid="ch-sync-off">Turn off on this device</button>
      </span>
      <p className="ah-muted">Turning sync off keeps this device’s history and the cloud copy as they are; your other devices keep syncing.</p>
    </div>
  )
}
import { openedKey, readOpened } from '../cloudHistory/openedCopies.js'

const HID_RE = /^th-[0-9a-f]{32}$/
const extrasTotal = (x) => ['plans', 'versions', 'pauses', 'adopted', 'notes', 'observations', 'limits'].reduce((n, k) => n + (x[k] || 0), 0)
const plural = (n, one, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`
const fmtWhen = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) }
const kb = (n) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`)
// what a cloud copy cannot show yet (later phase): said plainly wherever a copy is opened
export const REVIEW_ONLY = 'A cloud copy opened here is review-only: nothing in it is sent to the cloud or added to your Journal from this device.'
export const NOT_IN_CLOUD_YET = 'Not in the cloud copy yet (a later phase): trade plans and R multiples, Discipline Guard rules and adherence, adopted findings, daily notes and discipline records, readiness observations and limit history. On this device those parts say so instead of showing numbers.'
// P3: a SYNCED history carries them (cloudHistory/extras.js); a copy opened read-only still does not
export const SYNC_CARRIES = 'A synced history also carries its trade plans (so R multiples match), Discipline Guard rules and pauses, adopted findings with their evidence, daily notes, reflections, commitments and checks, readiness observations and Session Check limit history. Screenshots stay on each device.'
export const READ_ONLY_GAPS = 'A copy opened read-only shows the history file and its boundary answers only: trade plans, Discipline Guard rules, adopted findings, daily notes and discipline records, readiness observations and limit history arrive only on a device that uses the history two-way.'

// the device's sync base for one history, kept compact (revisions + hashes) — shape-checked on read (fail closed)
const baseKey = (scope, hid) => `tc-cloud-base-${scope}-${hid}`
function readJson(get, k) { try { return JSON.parse(get(k) || 'null') } catch { return null } }
function readBase(get, scope, hid) {
  const b = readJson(get, baseKey(scope, hid))
  return b && Number.isSafeInteger(b.revision) && Array.isArray(b.importOrder) && Array.isArray(b.importIds) && b.records && typeof b.records === 'object' ? b : null
}
// the check keys this history asks (journalCandidates) — only their answers travel with it
function checkKeysOf(state) {
  const lab = deriveLab(state)
  const jc = journalCandidates(lab, { lotImports: state.lotImports, imports: state.imports })
  return (jc.checks || []).map((g) => g.key).filter(Boolean)
}

// props: uid, db, scope, manager (the history manager), activeId, evalId, boundary { flat, other }, onBoundaries(next),
//        onOpen(localId), get / set (localStorage), createStore? / readMeta? (tests)
// P2 (two-way): sync = useCloudSync(...) result (null = P1 behaviour); deps = { idb, kv, channel } for "Use on this device"
export default function CloudHistoryPanel({ uid, db, scope, manager, activeId, localIds = [], evalId = null, boundary, onBoundaries, onOpen, get, set, device = 'device', createStore = null, readMeta = null, sync = null, deps = null }) {
  const meter = useMemo(() => usageMeter({ storage: { get, set }, key: `tc-cloud-usage-${scope}` }), [get, set, scope])
  const [prep, setPrep] = useState(null) // { state, baseline, historyId, plan, mode, base }
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(null)
  const [out, setOut] = useState(null) // { level: 'ok'|'warn'|'bad', text, detail?, conflicts?, needsReimport? }
  const [resolve, setResolve] = useState({})
  const [copies, setCopies] = useState(null)
  const [openMsg, setOpenMsg] = useState(null)
  // SC-013: a check belongs to the history (and sign-in) it was made for
  const target = `${scope}|${activeId}`
  const targetRef = useRef(target); targetRef.current = target
  const activeRef = useRef(activeId); activeRef.current = activeId
  useEffect(() => { setPrep(null); setConsent(false); setOut(null); setProgress(null); setResolve({}) }, [target])
  const [useAsk, setUseAsk] = useState(null) // P3 review M4b: "Use on this device" asks first, like turning sync on
  const [useConsent, setUseConsent] = useState(false)
  // a finished message never sits under a live choice (review L5)
  const phase = sync && sync.status ? sync.status.phase : null
  useEffect(() => { if (phase === 'conflicts') setOpenMsg(null) }, [phase])
  const usable = Boolean(uid && (db || createStore) && scope && manager)

  // every store call reads the generation it was given now (a reset elsewhere -> the rules refuse a stale one)
  const storeFor = (gen) => (createStore ? createStore(gen) : firestoreStore(db, { gen: () => gen }))
  const metaNow = async () => (readMeta ? readMeta() : readResetMeta(async () => {
    const { doc, getDoc } = await import('firebase/firestore')
    const s = await getDoc(doc(db, 'users', uid, 'meta', 'reset'))
    return s.exists() ? s.data() : null
  }))
  const genOf = (m) => (m && m.state === 'done' && Number.isSafeInteger(m.generation) ? m.generation : 0)

  // what the device's CURRENT history is now (read again, never remembered)
  async function current() {
    const localId = activeRef.current
    const f = await manager.exportBackup(localId)
    const p = f.ok ? parseArchive(f.text) : { error: f.message }
    return p.error ? null : { localId, historyId: p.restored.meta.archiveId, payloadSha256: p.restored.meta.payloadSha256 }
  }

  async function prepare() {
    const forTarget = target
    setBusy(true); setOut(null); setProgress(null); setConsent(false); setResolve({})
    try {
      const f = await manager.exportBackup(activeId)
      if (!f.ok) { setOut({ level: 'bad', text: `Nothing to copy: ${f.message}.` }); setPrep(null); return }
      const p = parseArchive(f.text)
      if (p.error) { setOut({ level: 'bad', text: `This history could not be read, so nothing will be copied: ${p.error}.` }); setPrep(null); return }
      const historyId = p.restored.meta.archiveId
      // P1: the phone is READ-ONLY — a history this device opened from a cloud copy is never sent back from it
      // (keyed by THIS device's local history id: the PC opening its own copy for a look never blocks the PC)
      if (Object.values(readOpened(get(openedKey(scope)))).some((v) => v.localId === activeId)) { setOut({ level: 'bad', text: 'This history was opened here from a cloud copy, so it is review-only on this device: changes are sent from the device that made the copy.' }); setPrep(null); return }
      if (!HID_RE.test(historyId)) { setOut({ level: 'bad', text: 'This history has no portable id yet — save it once in the Trade Review Lab, then try again.' }); setPrep(null); return }
      const state = p.restored.state, baseline = p.restored.reviewBaseline || {}
      const keys = checkKeysOf(state)
      const plan = planCopy({ state, historyId, baseline, boundary: { ...boundary, keys }, meter })
      if (!plan.ok) { setOut({ level: 'bad', text: plan.error }); setPrep(null); return }
      let base = readBase(get, scope, historyId)
      // review MEDIUM: a base for a cloud copy that no longer exists (erased by a reset or a rollback) is dropped — the
      // history is copied afresh (the reset guard still applies)
      let head = null
      try { head = await storeFor(0).getHead(uid, historyId) } catch { head = undefined }
      if (base && head === null) { try { set(baseKey(scope, historyId), '') } catch { /* ignored */ } base = null }
      if (head === undefined) { setOut({ level: 'bad', text: 'The cloud could not be reached, so nothing can be checked now — try again when online.' }); setPrep(null); return }
      if (targetRef.current !== forTarget) return // another history was chosen while this one was checked
      setPrep({ forTarget, state, baseline, historyId, plan, keys, base: sync ? null : base, mode: !sync && base ? 'update' : 'copy', trips: deriveLab(state).trips.length, localSha: p.restored.meta.payloadSha256, extras: sync && sync.previewExtras ? (() => { try { return sync.previewExtras(state) } catch { return null } })() : null })
    } finally { setBusy(false) }
  }

  async function run({ reimport = null, resolution = resolve } = {}) {
    if (!prep || prep.forTarget !== targetRef.current) return
    setBusy(true); setOut(null); setProgress(null)
    try {
      const meta = await metaNow()
      const store = storeFor(genOf(meta))
      const common = { store, uid, historyId: prep.historyId, state: prep.state, baseline: prep.baseline, boundary: { ...boundary, keys: prep.keys }, resetMeta: meta, ack: reimport, evalId, device, meter }
      const r = sync
        ? await enableSync({ ...common, onProgress: setProgress, scope, localId: activeId, get, set, localSha: prep.localSha, current })
        : prep.mode === 'update'
          ? await updateCloudCopy({ ...common, base: prep.base, resolve: resolution })
          : await copyToCloud({ ...common, scope, get, set, onProgress: setProgress })
      if (sync && r.ok) { sync.linked(); setPrep(null); setOut({ level: 'ok', text: r.resumed ? 'Cloud sync is on for this history: the copy this device had finished earlier is used, and what changed here since is being sent now.' : 'Cloud sync is on for this history: verified identical, and from now on changes on any of your devices are sent and received automatically.' }); return }
      // review HIGH 1/2: the base is stored ONLY with a verified, identical result (never on a failure or open conflicts)
      if (r.ok && !r.partial && r.base) { try { set(baseKey(scope, prep.historyId), JSON.stringify(r.base)) } catch { /* kept for this visit */ } }
      if (r.ok && r.partial) { setOut({ level: 'warn', text: `${plural(r.conflicts.length, 'item was', 'items were')} also changed elsewhere since this device last sent changes. Nothing of ${r.conflicts.length === 1 ? 'it' : 'them'} was overwritten — choose which version to keep, then send again.`, conflicts: r.conflicts }); return }
      if (r.ok) {
        setPrep({ ...prep, base: r.base, mode: 'update' }); setResolve({})
        const m = r.manifest
        setOut({ level: 'ok', text: r.unchanged || r.already ? 'The cloud copy already matches this device — nothing needed sending.' : 'Cloud copy verified: read back and identical to this device.', detail: m ? `${plural(m.imports.length, 'imported file')} · ${plural(m.trips, 'trade')} · ${plural(m.tripNotes, 'trade note')} · ${plural(r.answers || 0, 'boundary answer')} · cloud revision ${r.revision}` : `cloud revision ${r.revision}` })
        return
      }
      if (r.needsReimport) { setOut({ level: 'warn', text: `${r.error}.`, needsReimport: r.needsReimport }); return }
      if (r.parity) { setOut({ level: 'bad', text: 'The cloud copy is NOT identical to this device, so it is not treated as verified. It may hold changes from another device (this device cannot take them in yet), or items you chose to leave as the cloud’s — those will be asked again. Nothing on this device changed.', detail: r.parity.slice(0, 6).join(' · ') }); return }
      if (r.stale) setPrep(null)
      setOut({ level: 'bad', text: `${r.error}.` })
    } catch (e) {
      setOut({ level: 'bad', text: `The copy stopped: ${(e && e.message) || 'unexpected error'}. Anything already sent stays invisible until a copy finishes — copy again to resume.` })
    } finally { setBusy(false) }
  }

  async function listCopies() {
    setBusy(true); setOpenMsg(null)
    try {
      const r = await listCloudCopies({ store: storeFor(0), uid, meter })
      // P2: "Use on this device" only into a current history that holds nothing yet (never over trades)
      let currentEmpty = false
      if (sync && !sync.link && activeId) {
        const f = await manager.exportBackup(activeId)
        currentEmpty = !f.ok ? /nothing saved yet/.test(f.message || '') : (() => { const q = parseArchive(f.text); return !q.error && q.restored.state.imports.length === 0 })()
      }
      setCopies(r.ok ? { ...r, currentEmpty } : { ok: false, error: r.error })
    } finally { setBusy(false) }
  }

  async function useHere(c) {
    setUseAsk(null); setUseConsent(false)
    setBusy(true); setOpenMsg(null)
    try {
      const meta = await metaNow()
      const r = await adoptOnDevice({ store: storeFor(genOf(meta)), uid, scope, localId: activeId, historyId: c.historyId, idb: deps && deps.idb, kv: deps && deps.kv, channel: deps && deps.channel, evalId, device, get, set, meter,
        boundary: { read: () => boundary, merge: (cb) => { const m = mergeBoundaries({ flat: boundary.flat || {}, other: boundary.other || {} }, cb); if (m.added.length) onBoundaries({ flat: m.flat, other: m.other }) } } })
      if (!r.ok) { setOpenMsg({ level: 'bad', text: r.saved ? `${r.error}.` : `${r.error}. Nothing was changed on this device.` }); return }
      sync.linked()
      setCopies(null)
      setOpenMsg({ level: 'ok', text: `This device now uses your cloud history (${plural(r.trips, 'trade')}): imports and edits here and on your other devices sync automatically.` })
      onOpen(activeId)
    } finally { setBusy(false) }
  }

  async function openCopy(c) {
    setBusy(true); setOpenMsg(null)
    try {
      const opened = readJson(get, openedKey(scope)) || {}
      // the version this device already opened — only while that history is still on this device
      const mine = opened[c.historyId] && localIds.includes(opened[c.historyId].localId) ? opened[c.historyId] : null
      const r = await openCloudCopy({ store: storeFor(0), uid, historyId: c.historyId, known: mine ? { payloadSha256: mine.payloadSha256, revision: mine.revision } : null, meter })
      if (r.ok && r.unchanged) { setOpenMsg({ level: 'ok', text: 'This device already holds this version of the cloud copy — opening it.' }); onOpen(mine.localId); return }
      if (!r.ok) { setOpenMsg({ level: 'bad', text: `${r.error}. Nothing was added to this device.` }); return }
      const label = `Cloud copy · ${new Date(r.savedAt || Date.now()).toISOString().slice(0, 10)} · rev ${r.revision}`
      // previousLabel: a device whose account list was never written (a fresh phone) names its own current history first
      const opts = { label, type: 'other', previousLabel: 'Your trading history' }
      let saved = await manager.restoreAsArchived(r.text, opts)
      if (!saved.ok && saved.duplicate) saved = { ok: true, id: saved.duplicate.id }
      // a newer version of a copy this device holds is kept beside it; a history that could not be CHECKED is never passed
      // over automatically (review MEDIUM) — the owner looks at it first
      else if (!saved.ok && saved.conflict && saved.conflict.unchecked) { setOpenMsg({ level: 'bad', text: `“${saved.conflict.label}” on this device could not be checked, so this cloud copy was not added (it may already be here). Open Accounts & backup to look at that history first.` }); return }
      else if (!saved.ok && saved.conflict) saved = await manager.restoreAsArchived(r.text, { ...opts, keepSeparate: true })
      if (!saved.ok) { setOpenMsg({ level: 'bad', text: `The cloud copy verified but could not be kept on this device: ${saved.message}.` }); return }
      opened[c.historyId] = { localId: saved.id, payloadSha256: r.payloadSha256, revision: r.revision }
      try { set(openedKey(scope), JSON.stringify(opened)) } catch { /* reopened from the list next time */ }
      const m = mergeBoundaries({ flat: boundary.flat || {}, other: boundary.other || {} }, r.boundaries)
      if (m.added.length) onBoundaries({ flat: m.flat, other: m.other })
      const ans = m.added.length || m.differing.length ? ` ${plural(m.added.length, 'export-boundary answer')} added${m.differing.length ? `; ${plural(m.differing.length, 'question')} answered differently here kept this device’s answer` : ''}.` : ''
      setOpenMsg({ level: 'ok', text: `Opened read-only: ${plural(r.manifest.trips, 'trade')} from ${plural(r.manifest.imports.length, 'imported file')}, verified against the cloud copy’s fingerprint.${ans}` })
      onOpen(saved.id)
    } finally { setBusy(false) }
  }

  const used = meter.used()
  return (
    <section className="panel ah-panel ch-panel" aria-labelledby="ch-h" data-testid="cloud-history">
      <h2 id="ch-h" className="sl-h3">Cloud copy of your trading history</h2>
      <p className="ah-intro">{sync
        ? 'Keep your current history the same on this computer and your phone: turn sync on once, then imports and edits on either device are sent and received automatically. Nothing is uploaded until you turn it on; your downloaded backups are never changed.'
        : 'Import on this computer, review the same history on your phone. Copies are made only when you choose; this device’s history and your downloaded backups are never changed by it.'}</p>
      {!usable ? <p className="ah-muted">Sign in to use a cloud copy.</p> : <>
        <div className="ch-block" role="group" aria-labelledby="ch-up-h">
          <h3 id="ch-up-h" className="ch-h">{sync ? 'Your current history on your devices' : 'From this device to the cloud'}</h3>
          {sync && sync.link ? <SyncStatus sync={sync} /> : <button type="button" className="lab-btn" onClick={prepare} disabled={busy || !activeId} data-testid="ch-prepare">{sync ? 'Check what turning on sync would send' : 'Check what would be copied'}</button>}
          {prep ? (
            <div className="lab-notice ch-plan" data-testid="ch-plan">
              <p><b>{prep.mode === 'update' ? 'Send this device’s changes to the cloud copy' : 'Copy this history to your account'}</b></p>
              <ul className="ch-facts">
                <li>{plural(prep.plan.files, 'imported file')} · {plural(prep.trips, 'trade')} · {plural(prep.plan.records, 'note, fee and setting record')}</li>
                <li>{plural(prep.plan.answers, 'export-boundary answer')} (Yes, No and Not sure, with where each was answered)</li>
                {prep.extras ? <li data-testid="ch-plan-extras">{plural(prep.extras.plans, 'trade plan')} · {plural(prep.extras.versions, 'Discipline Guard rule version')} · {plural(prep.extras.pauses, 'Discipline Guard pause')} · {plural(prep.extras.adopted, 'adopted finding')} · {plural(prep.extras.notes, 'daily note and discipline record', 'daily notes and discipline records')} · {plural(prep.extras.observations, 'readiness observation')} · {plural(prep.extras.limits, 'limit history event')} — sent in the first sync rounds{prep.extras.tooLarge ? ` (${plural(prep.extras.tooLarge, 'item is', 'items are')} too large and stay${prep.extras.tooLarge === 1 ? 's' : ''} here)` : ''}</li> : null}
                <li>About {kb(prep.plan.bytes)} · up to {plural(prep.plan.writes, 'cloud write')} now{prep.extras ? `, plus about ${extrasTotal(prep.extras).toLocaleString()} over the first sync rounds` : ''}{prep.plan.left ? ` (${prep.plan.left.writes.toLocaleString()} left today on this device)` : ''}</li>
                {prep.extras && prep.plan.left && prep.plan.writes + extrasTotal(prep.extras) > prep.plan.left.writes ? <li className="ch-warn">More than today’s cloud limit on this device: the rest is sent tomorrow (sync pauses safely until then).</li> : null}
              </ul>
              <p className="ah-muted">Stored in your ScalpersCorner account in Google’s cloud, encrypted by Google (not end-to-end: Google and the app’s owner could technically read it). Only you can open it.</p>
              <label className="ch-consent"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} data-testid="ch-consent" /> {prep.extras ? 'I understand: my trades, notes, fees, boundary answers, trade plans, Discipline Guard rules, adopted findings, daily notes and discipline records, readiness observations and limit history for this history go to my account and stay in sync with my other devices; changes and deletions made on one device are applied on the others.' : 'I understand: my trades, notes, fees and boundary answers for this history go to my account.'}</label>
              <span className="ah-actions">
                <button type="button" className="lab-btn lab-btn--primary" onClick={() => run()} disabled={busy || !consent || !prep.plan.withinToday} data-testid="ch-run">{sync ? 'Turn on cloud sync' : prep.mode === 'update' ? 'Send changes' : 'Copy to the cloud'}</button>
                <button type="button" className="lab-btn" onClick={() => { setPrep(null); setOut(null) }} disabled={busy}>Cancel</button>
              </span>
              {!prep.plan.withinToday ? <p className="ah-bad">This needs more cloud use than is left today on this device. Try again tomorrow (UTC).</p> : null}
            </div>
          ) : null}
          {progress && busy ? (
            <div className="ch-progress" role="status" data-testid="ch-progress">
              <progress max={progress.total} value={progress.done} aria-label="Copy progress" /> {Math.floor((100 * progress.done) / progress.total)}% · {plural(progress.done, 'part')} of {progress.total.toLocaleString()}
            </div>
          ) : null}
          {out ? (
            <div className={`lab-notice ${out.level === 'ok' ? '' : 'lab-notice--warn'} ch-out ch-out--${out.level}`} role={out.level === 'bad' ? 'alert' : 'status'} data-testid="ch-out">
              <p>{out.text}</p>
              {out.detail ? <p className="ah-muted">{out.detail}</p> : null}
              {out.needsReimport ? (
                <span className="ah-actions"><button type="button" className="lab-btn" onClick={() => run({ reimport: { reimport: out.needsReimport.generation } })} disabled={busy} data-testid="ch-reimport">Copy anyway: bring these trades back</button></span>
              ) : null}
              {out.conflicts ? (
                <ul className="ch-conflicts" data-testid="ch-conflicts">
                  {out.conflicts.map((c) => (
                    <li key={c.id}>
                      <b>{conflictText(c).what}</b>
                      <div className="ch-both"><span>In the cloud: <q>{conflictText(c).theirs}</q></span><span>On this device: <q>{conflictText(c).mine}</q></span></div>
                      <span className="ah-actions">
                        <label><input type="radio" name={`ch-${c.id}`} checked={resolve[c.id] === 'theirs'} onChange={() => setResolve({ ...resolve, [c.id]: 'theirs' })} /> Keep the cloud’s</label>
                        <label><input type="radio" name={`ch-${c.id}`} checked={resolve[c.id] === 'mine'} onChange={() => setResolve({ ...resolve, [c.id]: 'mine' })} /> Keep this device’s</label>
                      </span>
                    </li>
                  ))}
                  <li><button type="button" className="lab-btn" disabled={busy || out.conflicts.some((c) => !resolve[c.id])} onClick={() => run()} data-testid="ch-resolve">Send with these choices</button></li>
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="ch-block" role="group" aria-labelledby="ch-down-h">
          <h3 id="ch-down-h" className="ch-h">{sync ? 'Your cloud histories' : 'From the cloud to this device (read-only)'}</h3>
          <button type="button" className="lab-btn" onClick={listCopies} disabled={busy} data-testid="ch-list">Find my cloud copies</button>
          {copies && !copies.ok ? <p className="ah-bad" role="alert">{copies.error}</p> : null}
          {copies && copies.ok ? (
            copies.copies.length ? (
              <ul className="ah-list ch-copies" data-testid="ch-copies">
                {copies.copies.map((c) => (
                  <li key={c.historyId} className="ah-card">
                    <div className="ah-card__head"><span className="ah-card__name">Saved {fmtWhen(c.savedAt)}</span> <span className="ah-muted">revision {c.revision}{c.device ? ` · from ${c.device}` : ''}</span></div>
                    <span className="ah-actions">
                      {sync && copies.currentEmpty && (!evalId || !c.evalId || c.evalId === evalId) ? <button type="button" className="lab-btn lab-btn--primary" onClick={() => { setUseAsk(c.historyId); setUseConsent(false) }} disabled={busy} data-testid="ch-use-here">Use on this device (two-way)</button> : null}
                      <button type="button" className="lab-btn" onClick={() => openCopy(c)} disabled={busy} data-testid="ch-open">Open read-only</button>
                    </span>
                    {useAsk === c.historyId ? (
                      <div className="lab-notice ch-plan" data-testid="ch-use-plan">
                        <p>This history becomes this device’s current history, and stays in sync with your other devices: its trades, notes, fees and boundary answers, trade plans, Discipline Guard rules, adopted findings, daily notes and discipline records, readiness observations and limit history.</p>
                        <p className="ah-muted">Your records on this device that belong to it (for its accounts, from its start) are sent to your account too. Changes and deletions made on one device are applied on your other devices; an item changed on two devices is never overwritten — you choose.</p>
                        <label className="ch-consent"><input type="checkbox" checked={useConsent} onChange={(e) => setUseConsent(e.target.checked)} data-testid="ch-use-consent" /> I understand: this device and my other devices share this history and its trading record through my account.</label>
                        <span className="ah-actions">
                          <button type="button" className="lab-btn lab-btn--primary" onClick={() => useHere(c)} disabled={busy || !useConsent} data-testid="ch-use-confirm">Use it on this device</button>
                          <button type="button" className="lab-btn" onClick={() => setUseAsk(null)} disabled={busy}>Cancel</button>
                        </span>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : <p className="ah-muted">No complete cloud copy yet{copies.unfinished ? ` (${plural(copies.unfinished, 'copy is', 'copies are')} unfinished — finish it on the device that started it)` : ''}. Copy one from your computer first.</p>
          ) : null}
          {openMsg ? <p className={openMsg.level === 'bad' ? 'ah-bad' : 'ch-ok'} role={openMsg.level === 'bad' ? 'alert' : 'status'} data-testid="ch-open-msg">{openMsg.text}</p> : null}
          <p className="ah-muted ch-gaps">{REVIEW_ONLY} {sync ? `${READ_ONLY_GAPS} ${SYNC_CARRIES}` : NOT_IN_CLOUD_YET}</p>
        </div>
        <p className="ah-muted ch-usage" data-testid="ch-usage">Cloud use today on this device: {used.reads.toLocaleString()} reads, {used.writes.toLocaleString()} writes (limits {CLOUD.DAILY_READS.toLocaleString()} / {CLOUD.DAILY_WRITES.toLocaleString()}).</p>
      </>}
    </section>
  )
}
