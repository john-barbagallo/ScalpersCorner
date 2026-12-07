// Account histories — the trader's LOCAL account histories (review/histories.js): the current one, the archived ones,
// and "Start fresh account". Owner-ratified 2026-10-16: starting fresh keeps the previous history (archived) and starts
// an empty one; it deletes nothing and never changes the real broker / TakeProfitTrader account. No delete action.
//
// Everything shown is read from this browser's own copies; nothing is uploaded. Presentation + calls into the manager.

import { useEffect, useRef, useState } from 'react'
import { ACCOUNT_TYPES, typeLabel, cleanLabel } from '../review/histories.js'
import { readFileText } from './review/ImportSection.jsx'
import { downloadText } from '../export/download.js'
import { prepareHistoryBundle, chartsLine, chartsMissingLine } from '../review/historyBundle.js'
import { planBundleRestore, describeRestore, planBundleCharts, describeChartsRestore, MAX_BUNDLE_BYTES } from '../review/bundleRestore.js'
import { collectBundleCharts, bundleChartsUnchanged } from '../review/chartAttachmentStore.js'
import { usd } from './review/format.js'
import { InfoTip } from './InfoTip.jsx'
import { useSyncedHistory } from './review/syncedHistory.js'

const STORAGE_HELP =
  'Each account history is kept in this browser on this device, separately for each sign-in. It is not a cloud backup: ' +
  'another browser or device will not see it, and clearing this site’s data removes it. Download a backup file of each ' +
  'history you want to keep safe.'
const STORAGE_HELP_SYNCED =
  'Each account history is kept in this browser on this device, separately for each sign-in. Cloud sync was set up here: a ' +
  'history it was set up for also has a copy in your account’s cloud, which your other devices can use; the others are on this ' +
  'device only. Clearing this site’s data removes them here. A cloud copy is not a backup — while sync runs it changes with the ' +
  'history: download a backup file of each history you want to keep safe.'
const IDENTITY_HELP =
  'A history has its own permanent internal id, so two histories can share a name. Tradovate Performance CSVs carry no ' +
  'account number: which history a CSV goes into is your confirmation, not a broker check. A history can be linked to a ' +
  'broker account only by choosing it from the broker’s own list while the broker is connected.'

/* global __APP_COMMIT__ */
const APP_COMMIT = typeof __APP_COMMIT__ !== 'undefined' ? __APP_COMMIT__ : 'unknown'

const fmtDate = (iso) => { try { return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) } catch { return String(iso) } }
const fmtWhen = (iso) => { try { return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) } catch { return String(iso) } }
const plural = (n, w, many = `${w}s`) => `${n} ${n === 1 ? w : many}`
const nameOf = (h) => h.label || 'Your trading history (unnamed)'

function Summary({ sum }) {
  if (!sum) return <span className="ah-muted">Reading…</span>
  if (sum.kind === 'empty') return <span className="ah-muted">Nothing saved yet — no trades.</span>
  if (sum.kind !== 'ok') return <span className="ah-bad">Could not be read ({sum.message}). It has not been changed.</span>
  return (
    <>
      <span>{plural(sum.trips, 'trade')}</span>
      <span>{sum.firstDay ? (sum.firstDay === sum.lastDay ? sum.firstDay : `${sum.firstDay} → ${sum.lastDay}`) : 'no trading days'}</span>
      <span>{sum.trips ? (sum.reconciled ? <>Gross P&amp;L {usd(sum.grossCents)}</> : <span className="ah-bad">Gross withheld (not reconciled)</span>) : null}</span>
      <span>{sum.trips ? (sum.feeDays === sum.tradeDays ? 'Net available (fees entered for every day)' : sum.feeDays ? `Net partial (fees for ${sum.feeDays} of ${sum.tradeDays} days)` : 'Net not available (no fees entered)') : null}</span>
    </>
  )
}

function DetailsForm({ h, onSave, onCancel }) {
  const [label, setLabel] = useState(h.label || '')
  const [type, setType] = useState(h.type || 'other')
  const [err, setErr] = useState('')
  const save = async (e) => {
    e.preventDefault()
    const c = cleanLabel(label)
    if (c.error) return setErr(c.error)
    const r = await onSave({ label: c.label, type })
    if (!r.ok) setErr(r.message)
  }
  return (
    <form className="ah-form" onSubmit={save} aria-label={`Rename ${nameOf(h)}`}>
      <label className="sl-f sl-f--wide"><span>Name</span><input autoFocus value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} /></label>
      <label className="sl-f"><span>Type</span>
        <select value={type} onChange={(e) => setType(e.target.value)}>{ACCOUNT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select>
      </label>
      <span className="ah-actions"><button type="submit" className="lab-btn">Save</button><button type="button" className="lab-btn" onClick={onCancel}>Cancel</button></span>
      {err ? <em className="sl-err" role="alert">{err}</em> : null}
    </form>
  )
}

// manager: histories.js controller; hs: its state; viewId: the history the Lab shows; onView(id): show it in the Lab
// onStarted(id): a fresh account was started; flushLab: labBridge.flushReviewLab; brokerAccounts: [{ id, name }] the
// broker lists as active right now (for an OPTIONAL link — never typed); visible: the panel is on screen (refresh)
// chartStore (review/chartAttachmentStore.js createChartStore) + scope: the device's trade screenshots, packed into
// "Download all histories" and restored with it. Without one, the bundle is made without screenshots and says so.
export default function AccountHistories({ manager, hs, viewId, onView, onStarted, flushLab, brokerAccounts = [], brokerConnected = false, visible = true, chartStore = null, scope = null, anySynced = false }) {
  const synced = useSyncedHistory()
  const reg = hs.registry
  const active = reg.histories.find((h) => h.id === reg.activeId)
  const archived = reg.histories.filter((h) => h.status === 'archived').sort((a, b) => String(b.archivedAt).localeCompare(String(a.archivedAt)))
  const [sums, setSums] = useState({})
  const [form, setForm] = useState(null) // null | { label, type, broker, prevLabel, prevType }
  const [editing, setEditing] = useState(null)
  const [msg, setMsg] = useState(null) // { level, text }
  const [restoreName, setRestoreName] = useState('')
  const [restorePrev, setRestorePrev] = useState('')
  const [foundIds, setFoundIds] = useState(null) // a damaged list: the histories found on this device
  const [restoreAsk, setRestoreAsk] = useState(null) // a backup that is already here / another version of a listed history
  // "Download all histories": null | { phase: 'checking' } | { phase: 'started'|'confirmed'|'missing', name, files, empty, at }
  // Session only: whether the file reached the downloads folder is the trader's word, never recorded or assumed.
  const [bundle, setBundle] = useState(null)
  const bundleMsg = useRef(null)
  // UX review: the button that was pressed is disabled or removed — focus goes to the message that replaced it
  // (an effect after the message renders: a timer could race the download and leave focus on the page body)
  const showBundle = setBundle
  const bundlePhase = bundle ? bundle.phase : null
  useEffect(() => { if (bundlePhase && bundlePhase !== 'checking' && bundleMsg.current) bundleMsg.current.focus() }, [bundlePhase])
  const msgRef = useRef(null)
  const firstField = useRef(null)
  const startBtn = useRef(null)

  // summaries: re-read when the list changes or the panel comes into view (the Lab may have saved meanwhile)
  useEffect(() => {
    if (!visible || hs.phase !== 'ready') return undefined
    let live = true
    ;(async () => {
      for (const h of reg.histories) {
        const s = await manager.describe(h.id)
        if (!live) return
        setSums((m) => ({ ...m, [h.id]: s }))
      }
    })()
    return () => { live = false }
  }, [manager, hs.phase, reg, visible])

  useEffect(() => { if (form && firstField.current) firstField.current.focus() }, [form != null]) // eslint-disable-line react-hooks/exhaustive-deps
  const say = (level, text) => { setMsg({ level, text }); setTimeout(() => msgRef.current && msgRef.current.focus(), 0) }

  const [bundlePlan, setBundlePlan] = useState(null) // { fileName, createdAt, items } waiting for the trader's go-ahead
  const [bundleDone, setBundleDone] = useState(null) // [{ label, wasCurrent, kind, text }]
  if (hs.phase === 'starting') return <section className="panel ah-panel" aria-label="Account histories"><h2>Account histories</h2><div className="ah-muted" role="status">Opening your account histories…</div></section>
  const usable = hs.phase === 'ready'
  const listUnreadable = hs.phase === 'corrupt' || hs.phase === 'incompatible'
  const rebuild = async () => {
    const r = await manager.rebuildDamagedList({ label: 'New account' })
    if (!r.ok) return say('error', `Not rebuilt: ${r.message}.`)
    onStarted(r.id)
    say('ok', 'A new account list was written: every history found on this device is listed as archived (rename them below), and a new empty current account was started. The damaged list was kept on the device, not deleted.')
  }
  const closeForm = () => { setForm(null); setTimeout(() => startBtn.current && startBtn.current.focus(), 0) }
  const view = async (id) => { const r = await onView(id); if (r && !r.ok) say('error', `Not switched: ${r.message}.`) }

  const openForm = () => {
    setMsg(null)
    setForm({ label: '', type: 'tpt-eval', broker: '', prevLabel: '', prevType: 'other' })
  }
  const submit = async (e) => {
    e.preventDefault()
    const b = brokerAccounts.find((a) => String(a.id) === form.broker)
    const r = await manager.startFresh({
      label: form.label, type: form.type, previousLabel: form.prevLabel, previousType: form.prevType,
      broker: b ? { accountId: String(b.id), name: String(b.name || b.id).slice(0, 80), linkedAt: new Date().toISOString() } : null,
    }, flushLab)
    if (!r.ok) return say('error', r.uncertain ? `Unclear whether the fresh account was started: ${r.message}.` : `Not started: ${r.message}. Your current history is unchanged.`)
    setForm(null)
    onStarted(r.id)
    setTimeout(() => startBtn.current && startBtn.current.focus(), 0)
    say('ok', `Started “${cleanLabel(form.label).label}”. New CSV imports go to it; “${active.label || cleanLabel(form.prevLabel).label}” is archived with all its trades, fees and notes.`)
  }
  const exportOne = async (h) => {
    const r = await manager.exportBackup(h.id)
    if (!r.ok) return say('error', `No backup downloaded for “${nameOf(h)}”: ${r.message}.`)
    // the account's name in the file name (ASCII only), so two accounts' backups are not mixed up
    const slug = String(h.label || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
    const name = slug ? r.name.replace(/^trading-history-/, `trading-history-${slug}-`) : r.name
    downloadText(r.text, name)
    say('ok', `Download started: ${name} (${nameOf(h)}). Check that it arrived in your downloads folder.`)
  }
  const restoreFile = async (e) => {
    const file = e.target.files && e.target.files[0]
    e.target.value = ''
    if (!file) return
    if (file.size > 50_000_000) return say('error', `${file.name} is too large to be a trading history file.`)
    let text
    try { text = await readFileText(file) } catch { return say('error', `${file.name} could not be read.`) }
    const opts = { label: restoreName || file.name.replace(/\.json$/i, '').replace(/[|]/g, ' ').slice(0, 60), previousLabel: restorePrev }
    const r = await manager.restoreAsArchived(text, opts)
    // the same backup is already here, or a different version of a listed history: never added silently — ask
    if (!r.ok && (r.duplicate || r.conflict)) { setMsg(null); setRestoreAsk({ fileName: file.name, text, opts, duplicate: r.duplicate || null, conflict: r.conflict || null }); return }
    if (!r.ok) return say('error', `Not restored: ${r.message}. Nothing was changed.`)
    setRestoreName('')
    say('ok', `${file.name} was restored as an archived history. Your current account is unchanged.`)
  }
  // V2.1: a whole "Download all histories" bundle — verified first, then every history comes back ARCHIVED with its name
  // and type (review/bundleRestore.js). Nothing on this device is replaced: duplicates and different versions are skipped.
  const chooseBundle = async (e) => {
    const file = e.target.files && e.target.files[0]
    e.target.value = ''
    setBundleDone(null); setBundlePlan(null)
    if (!file) return
    if (file.size > MAX_BUNDLE_BYTES) return say('error', `${file.name} is too large to be a backup of all histories.`)
    let bytes
    try { bytes = new Uint8Array(await file.arrayBuffer()) } catch { return say('error', `${file.name} could not be read.`) }
    const plan = planBundleRestore(bytes)
    if (plan.error) return say('error', `${file.name} was not restored: ${plan.error}. Nothing was changed.`)
    setMsg(null)
    setBundlePlan({ fileName: file.name, createdAt: plan.createdAt, items: plan.items, charts: plan.charts })
    setTimeout(() => document.getElementById('ah-bundle-h')?.focus(), 0)
  }
  // A version-2 bundle's screenshots of one history go into the history it landed on: the new archived copy, or the
  // identical one already here (bundleRestore.js planBundleCharts — additive, this sign-in's only, links kept).
  // -> null (no screenshots for it) | { status, ... } for describeChartsRestore
  const restoreBundleCharts = async (it, r) => {
    if (!it.charts) return null
    if (!chartStore) return { status: 'error', message: 'this browser’s screenshot storage is not available' }
    const target = r && r.ok ? r.id : r && r.duplicate ? r.duplicate.id : null
    if (!target) return { status: 'skipped' }
    try {
      const loc = await chartStore.list(target)
      if (loc.failed) return { status: 'error', message: 'this device’s screenshots could not be read' }
      const p = planBundleCharts(loc.records, it.charts, { scope, targetId: target })
      if (p.status !== 'ok' || !p.add.length) return p
      const w = await chartStore.restore(target, p.add)
      return w.ok ? p : { status: 'error', message: w.message }
    } catch { return { status: 'error', message: 'the screenshots could not be saved on this device' } }
  }
  const restoreBundle = async () => {
    const plan = bundlePlan
    if (!plan) return
    if (reg.implicit && cleanLabel(restorePrev).error) return say('error', 'First, give your current history a name (above), so the restored ones can be told apart from it.')
    setBundlePlan(null)
    const done = []
    for (const it of plan.items) {
      let r = null
      try { r = it.state === 'saved' ? await manager.restoreAsArchived(it.text, { label: it.label, type: it.type, previousLabel: restorePrev }) : null } catch (e) { r = { ok: false, message: (e && e.message) || 'it could not be saved on this device' } }
      const d = describeRestore(it, r)
      const ct = describeChartsRestore(it, await restoreBundleCharts(it, r))
      done.push({ label: it.label, wasCurrent: it.wasCurrent, ...d, text: ct ? `${d.text}; ${ct}` : d.text })
    }
    setBundleDone(done)
    const n = done.filter((d) => d.kind === 'restored').length
    say(n ? 'ok' : 'error', `${plan.fileName}: ${n} of ${done.length} ${done.length === 1 ? 'history' : 'histories'} restored as archived. Your current account is unchanged.`)
    setTimeout(() => document.getElementById('ah-bundle-done-h')?.focus(), 0)
  }
  const keepBoth = async () => {
    const ask = restoreAsk
    setRestoreAsk(null)
    const r = await manager.restoreAsArchived(ask.text, { ...ask.opts, keepSeparate: true })
    if (!r.ok) return say('error', `Not restored: ${r.message}. Nothing was changed.`)
    setRestoreName('')
    say('ok', `${ask.fileName} was added as a separate archived history. “${ask.conflict.label}” is unchanged.`)
  }
  // Every listed history, read from this device, packed into one zip and READ BACK before it is offered (historyBundle.js).
  // The Lab's pending saves are finished first; a list changed meanwhile (another tab) refuses rather than mixing lists.
  const downloadAll = async () => {
    if (!usable || (bundle && bundle.phase === 'checking')) return
    setMsg(null)
    setBundle({ phase: 'checking' })
    const fail = (text) => { setBundle(null); say('error', `No file downloaded: ${text}. Nothing was changed.`) }
    try {
      if (flushLab) {
        const f = await flushLab()
        if (!f || !f.ok) return fail(`${(f && f.message) || 'the Lab could not finish saving'} (the whole file waits for it, archived histories included)`)
      }
      const before = manager.state.registry
      const items = {}
      for (const h of before.histories) {
        const r = await manager.exportBackup(h.id)
        if (r.ok) { items[h.id] = { kind: 'ok', text: r.text }; continue }
        const d = await manager.describe(h.id)
        items[h.id] = d && d.kind === 'empty' ? { kind: 'empty' } : { kind: 'unreadable', message: r.message }
      }
      const fresh = await manager.reload()
      const after = manager.state.registry
      if (fresh !== true || manager.state.phase !== 'ready' || after.revision !== before.revision) return fail('the account list changed or could not be re-read while the histories were being read — try again')
      const createdAt = new Date().toISOString()
      // the trade screenshots (owner decision 2026-11-20): read for every listed history; any that cannot be read are
      // named in the file and on screen — never a silent "complete"
      const cc = chartStore ? await collectBundleCharts(chartStore, before.histories.map((h) => h.id), { owner: scope, createdAt }) : null
      const res = prepareHistoryBundle(before, items, { createdAt, commit: APP_COMMIT, ...(cc ? { owner: scope, charts: cc.charts } : {}) })
      if (res.error) return fail(res.unreadable ? `${res.unreadable.map((u) => `“${u.label}” could not be read (${u.message})`).join('; ')}. Download the others one by one below, and open the unreadable one in the Lab` : res.error)
      // storage review: a history SAVED while it was being read (the Lab, or another tab) would make the file out of date.
      // Finish the Lab's saves again, then every history must still hold exactly what was packed.
      if (flushLab) {
        const f2 = await flushLab()
        if (!f2 || !f2.ok) return fail('the Lab could not finish saving — try again')
      }
      for (const h of res.manifest.histories) {
        const now = await manager.identityOf(h.id)
        const same = h.state === 'empty' ? now === null : Boolean(now && !now.unchecked && now.archiveId === h.archiveId && now.payloadSha256 === h.payloadSha256 && now.revision === h.revision)
        if (!same) return fail('a history changed while it was being read — try again')
      }
      if (cc && !(await bundleChartsUnchanged(chartStore, cc.fps, { owner: scope, createdAt }))) return fail('a screenshot was added or removed while the histories were being read — try again')
      downloadText(res.bytes, res.name, 'application/zip')
      showBundle({ phase: 'started', name: res.name, files: res.manifest.counts.files, empty: res.manifest.counts.empty, total: res.manifest.counts.histories, at: new Date().toISOString(), charts: res.charts })
    } catch { fail('the histories could not be read safely') }
  }
  const openExisting = async (id) => { setRestoreAsk(null); await view(id) }
  const broker = (h) => (h.broker
    ? <span>Linked to broker account <b>{h.broker.name}</b> <span className="ah-muted">(chosen from the broker’s list, {fmtDate(h.broker.linkedAt)})</span></span>
    : <span className="ah-muted">Not linked to a broker account — CSV imports are confirmed by you, not verified</span>)

  return (
    <section className="panel ah-panel" aria-labelledby="acct-h">
      <h2 id="acct-h" tabIndex={-1}>Account histories <InfoTip label="Account histories" text={IDENTITY_HELP} /></h2>
      <p className="ah-intro">
        Each account’s trades, trade setups, trade notes, fees and totals are kept separately in this browser. Starting fresh keeps the previous
        history and does not change your broker account. <InfoTip label="Where histories are kept" text={synced || anySynced ? STORAGE_HELP_SYNCED : STORAGE_HELP} />
      </p>
      {!usable ? (
        <div className="lab-notice lab-notice--warn" role="note">
          {hs.phase === 'unavailable'
            ? <>This browser is not keeping histories on this device right now ({hs.message || 'local storage is unavailable'}), so a fresh account cannot be started safely here.</>
            : <>The account list on this device could not be read ({hs.message}). Nothing has been changed or deleted, and no account change can be made until it can be read.</>}
        </div>
      ) : null}
      {msg ? <div ref={msgRef} tabIndex={-1} className={`lab-notice lab-notice--${msg.level === 'ok' ? 'ok' : 'error'} ah-msg`} role={msg.level === 'ok' ? 'status' : 'alert'}>{msg.text}</div> : null}

      {listUnreadable ? (
        <div className="ah-damaged">
          <h3 className="sl-h3">Histories on this device</h3>
          {foundIds ? (
            <ul className="ah-list">
              {foundIds.map((id, n) => {
                const h0 = { id, label: id === 'h-primary' ? 'Original history' : `Recovered history ${n}` }
                return (
                  <li key={id} className="ah-card">
                    <div className="ah-card__head"><b className="ah-card__name">{h0.label}</b></div>
                    <div className="ah-actions"><button type="button" className="lab-btn" onClick={() => exportOne(h0)} aria-label={`Download a backup of ${h0.label}`}>Download backup</button></div>
                  </li>
                )
              })}
            </ul>
          ) : <button type="button" className="lab-btn" onClick={async () => setFoundIds(await manager.found())}>Find the histories on this device</button>}
          <p className="ah-muted">Download a backup of each first. Then you can rebuild the list: every history found is listed as archived and a new, empty current account is started — the cockpit does not guess which one was current. The damaged list is kept, not deleted.</p>
          <div className="ah-actions"><button type="button" className="lab-btn" onClick={rebuild} disabled={hs.busy}>Rebuild the account list</button></div>
        </div>
      ) : <>
      <h3 className="sl-h3">Current account</h3>
      <div className="ah-card ah-card--current">
        <div className="ah-card__head">
          <b className="ah-card__name">{nameOf(active)}</b>
          <span className="ah-card__type">{active.type ? typeLabel(active.type) : 'type not set'}</span>
          <span className="ah-badge ah-badge--active">Current</span>
          {viewId === active.id ? <span className="ah-muted">shown in the Lab</span> : null}
        </div>
        <div className="ah-card__facts"><Summary sum={sums[active.id]} /></div>
        <div className="ah-card__facts ah-muted">
          {sums[active.id] && sums[active.id].kind === 'ok' ? <span>Saved on this device · {fmtWhen(sums[active.id].savedAt)}</span> : null}
          {active.createdAt ? <span>Started {fmtDate(active.createdAt)}</span> : null}
        </div>
        <div className="ah-card__facts">{broker(active)}</div>
        {editing === active.id ? (
          <DetailsForm h={active} onCancel={() => setEditing(null)} onSave={async (v) => { const r = await manager.editHistory(active.id, v); if (r.ok) { setEditing(null); say('ok', 'Saved.') } return r }} />
        ) : (
          <div className="ah-actions">
            {form ? null : <button type="button" ref={startBtn} onClick={openForm} disabled={!usable || hs.busy}>Start fresh account</button>}
            {viewId !== active.id ? <button type="button" className="lab-btn" onClick={() => view(active.id)} aria-label={`Show ${nameOf(active)} in the Lab`}>Show in the Lab</button> : null}
            <button type="button" className="lab-btn" onClick={() => setEditing(active.id)} disabled={!usable} aria-label={`${active.label ? 'Rename' : 'Name'} ${nameOf(active)}`}>{active.label ? 'Rename' : 'Name it'}</button>
            <button type="button" className="lab-btn" onClick={() => exportOne(active)} disabled={!usable} aria-label={`Download a backup of ${nameOf(active)}`}>Download backup</button>
          </div>
        )}
      </div>

      {form ? (
        <form className="ah-fresh" onSubmit={submit} aria-labelledby="ah-fresh-h">
          <h3 className="sl-h3" id="ah-fresh-h">Start a fresh account history</h3>
          <ul className="ah-fresh__points">
            <li><b>{active.label || 'Your current history'}</b> is kept, archived and read-only, with all its trades, fees, commission rates and trade ideas. Nothing is deleted. You can open it any time from this page.</li>
            <li>The new history starts empty: no trades, P&amp;L, commission rate or statistics carry over. Its Dashboard, Execution and Patterns start from zero.</li>
            <li>Future CSV imports go to the new history. Give them a <b>new account label</b> (for example “Eval 2”): if the new evaluation reuses the old label, imports dated inside the old evaluation are held for you to check.</li>
            <li>Commission rates belong to a history: calibrate again (or set the rate yourself) in the new one.</li>
            <li>Your daily notes, reflections and commitments are kept per account label and day on this device, not per history: they stay where they are, and an archived history shows its own days read-only.</li>
            <li>Session Check and the day counts in Journal sessions and Risk follow the new current history. Your cloud Journal keeps every entry from both evaluations, so the Journal-based views (Insights › Discipline, Risk history) still include the old one.</li>
            <li>Import the old evaluation&apos;s last day first: rows dated after it, under the same label, would go into the new history.</li>
            <li>Your broker / TakeProfitTrader account is not changed.</li>
            <li>Download backups first if you have not recently: “Download all histories” further down this page, and the daily notes &amp; discipline backup below it.</li>
          </ul>
          <div className="sl-form__row">
            {!active.label ? (
              <>
                <label className="sl-f sl-f--wide"><span>Name for your current history</span>
                  <input ref={firstField} value={form.prevLabel} maxLength={60} placeholder="e.g. 50K Eval #2" onChange={(e) => setForm({ ...form, prevLabel: e.target.value })} required />
                </label>
                <label className="sl-f"><span>Its type</span>
                  <select value={form.prevType} onChange={(e) => setForm({ ...form, prevType: e.target.value })}>{ACCOUNT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select>
                </label>
              </>
            ) : null}
            <label className="sl-f sl-f--wide"><span>New account name</span>
              <input ref={active.label ? firstField : undefined} value={form.label} maxLength={60} placeholder="e.g. 50K Eval #3" onChange={(e) => setForm({ ...form, label: e.target.value })} required />
            </label>
            <label className="sl-f"><span>Account type</span>
              <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>{ACCOUNT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select>
            </label>
            {brokerConnected && brokerAccounts.length ? (
              <label className="sl-f sl-f--wide"><span>Broker account (optional)</span>
                <select value={form.broker} onChange={(e) => setForm({ ...form, broker: e.target.value })}>
                  <option value="">Not linked</option>
                  {brokerAccounts.map((a) => <option key={a.id} value={String(a.id)}>{a.name}</option>)}
                </select>
              </label>
            ) : null}
          </div>
          {!(brokerConnected && brokerAccounts.length) ? <div className="ah-muted">The broker is not connected, so the new history is not linked to a broker account. CSV imports into it are confirmed by you.</div> : null}
          <div className="ah-actions">
            <button type="submit" className="primary" disabled={hs.busy}>{hs.busy ? 'Starting…' : 'Start fresh account'}</button>
            <button type="button" className="lab-btn" onClick={closeForm} disabled={hs.busy}>Cancel</button>
          </div>
        </form>
      ) : null}

      <h3 className="sl-h3">Archived accounts {archived.length ? <span className="ah-count">{archived.length}</span> : null}</h3>
      {archived.length ? (
        <ul className="ah-list">
          {archived.map((h) => (
            <li key={h.id} className="ah-card">
              <div className="ah-card__head">
                <b className="ah-card__name">{nameOf(h)}</b>
                <span className="ah-card__type">{typeLabel(h.type)}</span>
                <span className="ah-badge">Archived {fmtDate(h.archivedAt)}</span>
                {viewId === h.id ? <span className="ah-muted">shown in the Lab</span> : null}
              </div>
              <div className="ah-card__facts"><Summary sum={sums[h.id]} /></div>
              <div className="ah-card__facts">{broker(h)}</div>
              {editing === h.id ? (
                <DetailsForm h={h} onCancel={() => setEditing(null)} onSave={async (v) => { const r = await manager.editHistory(h.id, v); if (r.ok) { setEditing(null); say('ok', 'Saved.') } return r }} />
              ) : (
                <div className="ah-actions">
                  {viewId !== h.id ? <button type="button" className="lab-btn" onClick={() => view(h.id)} aria-label={`View ${nameOf(h)} in the Lab`}>View in the Lab</button> : null}
                  <button type="button" className="lab-btn" onClick={() => exportOne(h)} aria-label={`Download a backup of ${nameOf(h)}`}>Download backup</button>
                  <button type="button" className="lab-btn" onClick={() => setEditing(h.id)} disabled={!usable} aria-label={`Rename ${nameOf(h)}`}>Rename</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : <div className="ah-muted">No archived accounts yet. When you start a fresh account, the current one is listed here.</div>}
      </>}

      {usable ? (
        <div className="ah-bundle" aria-labelledby="ah-bundle-h">
          <h3 className="sl-h3" id="ah-bundle-h">Download all histories</h3>
          <div className="cal-sub">One .zip file with every account history on this device, current and archived. Inside: each history as its own history file (restore any of them here), the trade screenshots you attached, and a manifest with names, types, dates and checksums. It is checked completely before the download starts. Nothing is uploaded. To restore from it later, unzip it first, then choose one file from its histories folder. Your daily notes and discipline records are not inside — use Download daily notes &amp; discipline below.</div>
          <div className="ah-actions">
            <button type="button" className="lab-btn" onClick={downloadAll} disabled={hs.busy || (bundle && bundle.phase === 'checking')}>{bundle && bundle.phase === 'checking' ? 'Checking every history…' : 'Download all histories'}</button>
          </div>
          {bundle && bundle.phase !== 'checking' ? (
            <div className={`lab-notice lab-notice--${bundle.phase === 'confirmed' ? 'ok' : 'warn'}`}>
              {bundle.phase === 'started' ? <>
                <p role="status" ref={bundleMsg} tabIndex={-1}>Download started: <b>{bundle.name}</b> — {plural(bundle.total, 'history', 'histories')} checked ({plural(bundle.files, 'history file')}{bundle.empty ? `, ${bundle.empty} with nothing saved yet` : ''}). {chartsLine(bundle.charts)} Your browser saves it; the cockpit cannot see whether it arrived.</p>
                {bundle.charts && !bundle.charts.complete ? <p role="alert" className="ah-bad">{chartsMissingLine(bundle.charts)}</p> : null}
                <span className="ah-actions">
                  <button type="button" className="lab-btn" onClick={() => showBundle({ ...bundle, phase: 'confirmed' })}>I found it in my downloads</button>
                  <button type="button" className="lab-btn" onClick={() => showBundle({ ...bundle, phase: 'missing' })}>It did not arrive</button>
                </span>
              </> : bundle.phase === 'confirmed'
                ? <p role="status" ref={bundleMsg} tabIndex={-1}>You confirmed {bundle.name} is in your downloads ({fmtWhen(bundle.at)}). This is noted for this visit only. Keep a copy somewhere other than this computer.</p>
                : <p role="status" ref={bundleMsg} tabIndex={-1}>{bundle.name} did not arrive. Some browsers ask where to save, or block downloads from a site: check that, then use Download all histories again, or download each history separately above.</p>}
            </div>
          ) : null}
        </div>
      ) : null}

      <details className="lab-more ah-restore">
        <summary>Restore a backup as an archived history</summary>
        <div className="cal-sub">Brings back a history file saved with “Save trading history” or “Download backup” as its own archived history. Your current account is not changed.</div>
        <div className="sl-form__row">
          {reg.implicit ? (
            <label className="sl-f sl-f--wide"><span>First, a name for your current history</span><input value={restorePrev} maxLength={60} onChange={(e) => setRestorePrev(e.target.value)} placeholder="e.g. 50K Eval #2" /></label>
          ) : null}
          <label className="sl-f sl-f--wide"><span>Name (optional)</span><input value={restoreName} maxLength={60} onChange={(e) => setRestoreName(e.target.value)} placeholder="defaults to the file name" /></label>
        </div>
        <label className={`lab-file lab-file--small ${!usable ? 'lab-file--off' : ''}`}>
          <span>Choose history file</span>
          <input type="file" accept=".json,application/json" aria-label="History backup file to restore as an archived history" onChange={restoreFile} disabled={!usable || hs.busy} />
        </label>
        <div className="cal-sub ah-bundle-intro">Or bring back <b>every</b> history from a “Download all histories” file (.zip): each one returns archived, with its name and type.</div>
        <label className={`lab-file lab-file--small ${!usable ? 'lab-file--off' : ''}`}>
          <span>Choose “all histories” backup (.zip)</span>
          <input type="file" accept=".zip,application/zip" aria-label="Backup of all histories (.zip) to restore as archived histories" onChange={chooseBundle} disabled={!usable || hs.busy} />
        </label>
        {bundlePlan ? (
          <div className="lab-notice lab-notice--warn ah-bundle" role="group" aria-labelledby="ah-bundle-h" data-testid="bundle-plan">
            <p id="ah-bundle-h" tabIndex={-1}><b>{bundlePlan.fileName}</b> holds {bundlePlan.items.length === 1 ? 'one history' : `${bundlePlan.items.length} histories`}{bundlePlan.createdAt ? <> (saved {fmtDate(bundlePlan.createdAt)})</> : null}. It checked out complete.{bundlePlan.charts && bundlePlan.charts.owner !== scope ? <> It also holds {plural(bundlePlan.charts.attachments, 'trade screenshot')} of another sign-in — those are not restored here.</> : bundlePlan.charts ? <> It also holds {plural(bundlePlan.charts.attachments, 'trade screenshot')}, restored with their histories{bundlePlan.charts.complete ? '' : <> — <b>the file itself says some screenshots could not be read when it was made, so they are not in it</b></>}.</> : null}</p>
            <ul>
              {bundlePlan.items.map((it) => (
                <li key={it.id}><b>{it.label}</b> · {typeLabel(it.type) || 'Other'}{it.wasCurrent ? ' · was the current account then' : ''} · {it.state === 'empty' ? 'nothing saved' : plural(it.trips, 'round trip')}</li>
              ))}
            </ul>
            <p>Each comes back as an <b>archived, read-only</b> history. Your current account and every history already on this device stay as they are: a history already here is skipped, and a different version of one is skipped and named (restore its file on its own to keep both). To keep trading in one of them, start a fresh account and restore its file there with “Restore trading history” in the Lab.</p>
            <span className="ah-actions">
              <button type="button" className="primary" onClick={restoreBundle} disabled={hs.busy}>Restore {bundlePlan.items.filter((x) => x.state === 'saved').length === 1 ? 'it' : `${bundlePlan.items.filter((x) => x.state === 'saved').length} histories`} as archived</button>
              <button type="button" className="lab-btn" onClick={() => setBundlePlan(null)}>Cancel</button>
            </span>
          </div>
        ) : null}
        {bundleDone ? (
          <div className="ah-bundle-done" role="group" aria-labelledby="ah-bundle-done-h" data-testid="bundle-done">
            <p id="ah-bundle-done-h" tabIndex={-1}><b>Restore results</b></p>
            <ul>{bundleDone.map((d, i) => <li key={i}><b>{d.label}</b>{d.wasCurrent ? ' (was current)' : ''}: {d.text}</li>)}</ul>
          </div>
        ) : null}
        {restoreAsk ? (
          <div className="lab-notice lab-notice--warn ah-restore-ask" role="alert">
            {restoreAsk.duplicate ? (
              <p><b>{restoreAsk.fileName} is already here</b> as {restoreAsk.duplicate.status === 'archived' ? 'archived history' : 'your current account'} “{restoreAsk.duplicate.label}” (same history, same content). Nothing was added.</p>
            ) : (
              restoreAsk.conflict.unchecked
                ? <p><b>“{restoreAsk.conflict.label}” could not be checked</b> (it cannot be read right now), so {restoreAsk.fileName} may already be here. Nothing was added. Add it anyway only if you are sure it is a different account’s history.</p>
                : <p><b>{restoreAsk.fileName} is a different version of “{restoreAsk.conflict.label}”</b> (on this device: revision {restoreAsk.conflict.storedRevision}; in the file: revision {restoreAsk.conflict.fileRevision}). Nothing was added. You can open the one already here, or keep both as separate archived histories.</p>
            )}
            <span className="ah-actions">
              <button type="button" className="lab-btn" onClick={() => openExisting((restoreAsk.duplicate || restoreAsk.conflict).id)}>Open existing</button>
              {restoreAsk.conflict && !restoreAsk.duplicate ? <button type="button" className="lab-btn" onClick={keepBoth}>{restoreAsk.conflict.unchecked ? 'Add it anyway' : 'Keep both'}</button> : null}
              <button type="button" className="lab-btn" onClick={() => setRestoreAsk(null)}>Cancel</button>
            </span>
          </div>
        ) : null}
      </details>
    </section>
  )
}
