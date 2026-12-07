// Trade Review Lab — import and file pieces, composed by the Lab's tabs:
//   ImportForm         account + time-zone interpretation, CSV selection, notices, problems (start screen and
//                      Save / restore tab)
//   Reconciliation     the checklist with what to do when a check fails (Overview tab)
//   SummaryFigures     whole-history report figures typed in an earlier version: shown non-blocking (V1.3 D5)
//   SavedReviewControls  load a saved review, clear the session (start screen and Save / restore tab)
//   ImportedFiles      the files read so far (Save / restore tab)
//   IdeaDataNotices    loaded ideas that do not fit the imported data (Trade ideas tab)

import { tradingDayOf } from '../../review/time.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import { REMOVE_WHOLE_HISTORY_FIGURES } from '../../review/reportFigures.js'
import { sha256Hex } from '../../review/sha256.js'
import { adapters, adapterById, canSave } from '../../import/registry.js'
import { planImport, resolveAdapter, adapterLabel, shortLabel, TRADOVATE_ID } from '../../import/pipeline.js'
import { ImportPreview, PlatformChoice, PlatformDirectory, SummaryReport } from './ImportPreview.jsx'
import { PLATFORM_LABEL } from '../../import/identity.js'
import { parsePackage } from '../../review/package.js'
import { REPORT_TIMEZONES, DEFAULT_REPORT_TIMEZONE } from '../../review/config.js'
import { fmtEtDateTime } from '../../review/time.js'
import { usd } from './format.js'
import { CHECK_LABELS, CHECK_DETAIL, FAILURE_HELP, classifyImport, withThousands, plural } from './copy.js'
import { Destination, labelClash } from './AccountDestination.jsx'
import { readSummaryForSave, buildSummaryRecord } from '../../review/platformSummary.js'
import { platformSummariesOf, reportedTradesOf } from '../../review/store.js'
import { readReportedTrades, buildReportedRecord, REPORTED_TRADES_ADAPTER_ID } from '../../review/reportedTrades.js'
import { ReportedTradesImport } from './ReportedTradesImport.jsx'
import { StateIcon } from '../Icon.jsx'
import { IdentityLine, HeldExecutions, ReplaceReport } from './ExecutionIdentity.jsx'
import { isExecutionImport, EXEC_ADAPTER_ID } from '../../import/executionIdentity.js'
import { previewExecutionImport } from '../../review/executionPreview.js'
import { ExecutionImportPreview } from './ExecutionImportPreview.jsx'
import { findItLine, SUMMARY_FORMAT, FORMAT_DESTINATION } from '../../import/destinations.js'
import { DestinationLine, ImportCoverageNote } from './ImportCoverage.jsx'

// File -> text, in the browser only (no upload).
export function readFileText(file) {
  if (file && typeof file.text === 'function') return file.text()
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsText(file)
  })
}

const MAX_SHOWN = 25

function Problems({ title, items, tone, collapsed = false }) {
  if (!items.length) return null
  const list = (
    <>
      {/* Premium Cockpit V1: a long list sits in a short scroll box (reachable by keyboard) instead of taking the page */}
      <div className={items.length > 6 ? 'lab-problems__scroll' : undefined} tabIndex={items.length > 6 ? 0 : undefined} role={items.length > 6 ? 'region' : undefined} aria-label={items.length > 6 ? `${title}, ${Math.min(items.length, MAX_SHOWN)} of ${items.length} shown, scrollable` : undefined}>
        <ul>
          {items.slice(0, MAX_SHOWN).map((p, i) => (
            <li key={i}>{p.line != null ? <span className="sl-mono">line {p.line}: </span> : null}{p.message}</li>
          ))}
        </ul>
      </div>
      {items.length > MAX_SHOWN ? <div>…and {items.length - MAX_SHOWN} more.</div> : null}
    </>
  )
  return (
    <div className={`lab-problems lab-problems--${tone}`}>
      {collapsed ? (
        <details><summary>{title} ({items.length})</summary>{list}</details>
      ) : (
        <><b>{title} ({items.length})</b>{list}</>
      )}
    </div>
  )
}

// suggest = a file the loaded saved review expects ({ accountLabel, timeZone }): prefills the form
// The latest import's own counts, as the import recorded them (store.addImport): rows read, new, already imported
// (from an earlier, overlapping export), repeated inside the file. Nothing is recomputed here.
// conflicting = the rest of the file's rows (rowCount − new − already imported − repeated): rows that disagree with an
// earlier import or appear twice with different values. Counted from the record, never re-derived.
// Daily Trading Workflow V1: a Performance CSV row is ONE FILL PAIR (a buy matched with a sell), not a trade — the
// counts say so, and the round trips (trades) are counted separately from the reconstructed history. The next step opens
// Review › Execution on the last import's latest trading day (lab: deriveLab; onReview(day, account) or null). Nothing
// here says the files hold every trade of a day: only what the imported CSVs contain is known.
// leadReview (2026-11-20 action audit): "Review these trades" is the PRIMARY next step only while no required import task
// (export-boundary questions) is open — then the Import review's task leads and this stays secondary
export function ImportResult({ state, lab = null, identicalAgain = false, onReview = null, leadReview = true }) {
  const last = state.imports.at(-1)
  if (!last) return null
  const repeated = state.duplicates.filter((d) => d.importId === last.importId).length
  // an EXECUTIONS file's rows are single fills while `added` / `alreadyKnown` count matched lots (fill pairs): the units
  // differ, so its conflicts are counted from the conflict records this import created (acceptance 2026-11-20)
  const exec = isExecutionImport(last)
  const conflicting = exec
    ? state.conflicts.filter((c) => c.other && c.other.importId === last.importId).length
    : Math.max(0, last.rowCount - last.added - last.alreadyKnown - repeated)
  const day = last.lastMs != null ? tradingDayOf(last.lastMs) : null
  const trips = day && lab && lab.trips ? lab.trips.filter((t) => t.accountLabel === last.accountLabel && t.entryTradingDay === day).length : null
  return (
    <div className="lab-import-result" id="lab-import-result" tabIndex={-1} aria-label="Last import">
      {identicalAgain ? <span className="lab-import-result__again" data-testid="import-identical"><b>The file you just chose was already imported — nothing changed.</b> The figures below are from when it was first imported.</span> : null}
      <span className="lab-import-result__file">Last import: {last.fileName} · {last.accountLabel}</span>
      <span className="lab-import-result__counts">
        <span>{plural(last.rowCount, exec ? 'execution' : 'row')} read</span>
        {!last.platform ? <span className="lab-import-result__note">(each row is one fill pair, not a trade)</span> : null}
        {exec ? <span className="lab-import-result__note">(single fills, paired into matched lots below)</span> : null}
        <span className="lab-import-result__new"><b>{last.added}</b> new{exec ? ' matched lots' : ''}</span>
        <span>{last.alreadyKnown} already imported</span>
        {repeated ? <span>{repeated} repeated in the file (counted once)</span> : null}
        {conflicting ? <span className="lab-import-result__conflict">{conflicting} conflicting (see Reconciliation)</span> : null}
      </span>
      {isExecutionImport(last) ? <IdentityLine state={state} importId={last.importId} /> : null}
      <span className="cal-sub lab-import-result__where" data-testid="import-where">Saved as {(FORMAT_DESTINATION[last.variantId || TRADOVATE_ID] || FORMAT_DESTINATION[TRADOVATE_ID]).evidence.toLowerCase()} in {last.accountLabel}. {findItLine(last.variantId || TRADOVATE_ID)}</span>
      <ImportCoverageNote state={state} importId={last.importId} />
      {onReview && day && trips ? (
        <span className="lab-import-result__next" data-testid="import-next">
          <span>{plural(trips, 'round trip')} entered on {day} for {last.accountLabel} in this history <span className="cal-sub">(from your imported files only)</span></span>{' '}
          <button type="button" className={leadReview ? 'lab-btn lab-btn--go' : 'lab-btn'} onClick={() => onReview(day, last.accountLabel)}>Review these trades and attach plans</button>
        </span>
      ) : null}
    </div>
  )
}

// daily = the import card shown at the top once a history exists: the day's CSV is the main action of the Lab.
// history (cockpit account list): the destination, which the trader confirms for every file — the CSV cannot say.
// findElsewhere(lotKeys) -> Promise<[{ id, label, status, matches }]>: fill pairs already in the trader's OTHER histories;
//   any match holds the import for an explicit decision (never imported silently, never routed elsewhere).
// confirmCurrent() -> Promise<bool>: re-checks, just before the import, that the destination is still the current account.
export function ImportForm({ lab, state, notices, problems, dispatch, suggest, title = 'Import a Performance CSV', daily = false, history = null, findElsewhere = null, confirmCurrent = null, readOnly = false, onReviewImported = null, leadReview = true, onFileRead = null }) {
  const [account, setAccount] = useState(suggest?.accountLabel || state.imports.at(-1)?.accountLabel || (history && history.label) || '')
  const [confirmed, setConfirmed] = useState(false)
  const needConfirm = Boolean(history) && !confirmed
  // the confirmation is for what the box says: a clash that appears or goes without the label changing (another history
  // renamed, the account list re-read) changes the wording, so it is asked again (independent review 2026-11-14)
  const clashKey = labelClash(history, account) ? `${labelClash(history, account).label}|${labelClash(history, account).status}` : ''
  const lastClash = useRef(clashKey)
  useEffect(() => { if (lastClash.current !== clashKey) { lastClash.current = clashKey; setConfirmed(false) } }, [clashKey])
  const [timeZone, setTimeZone] = useState(suggest?.timeZone || DEFAULT_REPORT_TIMEZONE)
  // the latest attempt's problems live in the Lab (so they survive the start screen giving way to the tabs)
  const lastProblems = problems
  const setLastProblems = (p) => dispatch({ type: 'problems', problems: p })
  const [busy, setBusy] = useState(false)
  // V2.3: which platform's export the trader is importing (the file's header must agree). Defaults to the platform of the
  // latest import, else Tradovate — so a Tradovate trader sees exactly the form they know.
  const savedPlatform = () => (adapterById(state.imports.at(-1)?.variantId) ? state.imports.at(-1).variantId : TRADOVATE_ID)
  const [platformId, setPlatformId] = useState(savedPlatform)
  const adapter = adapterById(platformId) || adapterById(TRADOVATE_ID)
  const isTradovate = adapter.id === TRADOVATE_ID
  // a NinjaTrader Trades report is saved as REPORTED trades (reportedTrades.js), never as lots: not a preview-only dead end
  const reportedMode = adapter.id === REPORTED_TRADES_ADAPTER_ID
  const previewOnly = !canSave(adapter) && !reportedMode
  const [preview, setPreview] = useState(null) // a readable report that cannot be saved yet: shown, never saved
  const [choice, setChoice] = useState(null) // two reports fit the header: the trader says which
  const [mismatch, setMismatch] = useState(null) // the file is another platform's export than the one chosen
  const [summary, setSummary] = useState(null) // a NinjaTrader Performance summary: explained, never imported
  const [reported, setReported] = useState(null) // a NinjaTrader Trades report: previewed, saved only as reported trades
  // a NinjaTrader Executions export: read, then PREVIEWED (review/executionPreview.js) — saved only on "Save these trades".
  // Held as the file itself, so a changed account or time zone re-runs the preview against the history as it is now.
  const [execPending, setExecPending] = useState(null) // { adapter, text, fileName, importId }
  // the trader's explicit confirmation of a time zone that differs from this account's earlier NinjaTrader Executions
  // imports (financial review M1): { zone, at } — bound to that zone, so changing the zone un-confirms it
  const [zoneConfirm, setZoneConfirm] = useState(null)
  useEffect(() => { setZoneConfirm(null) }, [execPending])
  const destination = history && history.label ? `${history.label} · ${account.trim()}` : account.trim()
  const clearPlan = () => { setPreview(null); setChoice(null); setMismatch(null); setSummary(null); setReported(null); setExecPending(null) }
  // focus follows each new step (UX review): the preview's heading, the mismatch's switch button; back to the form heading
  const switchRef = useRef(null)
  useEffect(() => { if (preview) document.getElementById('imp-preview-h')?.focus() }, [preview])
  useEffect(() => { if (mismatch) switchRef.current?.focus() }, [mismatch])
  useEffect(() => { if (summary) document.getElementById('imp-summary-h')?.focus() }, [summary])
  useEffect(() => { if (reported) document.getElementById('imp-reported-h')?.focus() }, [reported])
  useEffect(() => { if (execPending) document.getElementById('imp-exec-h')?.focus() }, [execPending])
  const backToForm = () => setTimeout(() => document.getElementById('lab-import-h')?.focus(), 0)
  // a held file (mismatch / two reports fit) is read again ONLY under the destination the trader confirmed: a changed
  // label, zone or an unticked confirmation clears it (financial review M1)
  const canRun = Boolean(account.trim()) && !needConfirm
  // the Executions preview, recomputed whenever the file, the account, the zone, the confirmation or the history change
  const exec = useMemo(() => {
    if (!execPending || !canRun) return null
    const meta = { importId: execPending.importId, fileName: execPending.fileName, accountLabel: account.trim(), timeZone,
      ...(zoneConfirm && zoneConfirm.zone === timeZone ? { confirmTimeZone: zoneConfirm.zone, confirmedAt: zoneConfirm.at } : {}) }
    const plan = planImport(state, execPending.adapter, execPending.text, meta)
    if (plan.kind !== 'ready') {
      const message = plan.kind === 'held' ? `${execPending.fileName} cannot be saved: ${plan.decision.message}`
        : plan.kind === 'empty' ? `${execPending.fileName} has no complete round trip to save under these settings.`
          : `${execPending.fileName} cannot be read under these settings.`
      return { meta, plan, blocked: { message, errors: plan.kind === 'rejected' ? plan.parsed.errors : [] }, view: null }
    }
    return { meta, plan, blocked: null, view: previewExecutionImport(state, plan.parsed, meta) }
  }, [execPending, canRun, account, timeZone, state, zoneConfirm])
  const runHeld = async (a, held) => {
    if (!canRun) return
    setPlatformId(a.id); setBusy(true)
    try { await runFile(a, held.text, { ...held.meta, accountLabel: account.trim(), timeZone }) } finally { setBusy(false) }
  }

  // the ONE pipeline (import/pipeline.js) for every platform; only a validated report can reach the Lab's import
  const runFile = async (a, text, meta) => {
    clearPlan()
    // CLOUD HISTORY P2: the file's text is kept for a cloud-synced history until the cloud holds it (linkStore outbox) —
    // needed only to merge this device's new file with files another device sent meanwhile. Never sent by itself.
    if (onFileRead && !readOnly) { try { onFileRead({ text, meta, adapterId: a.id }) } catch { /* the import itself is unaffected */ } }
    if (a.id === REPORTED_TRADES_ADAPTER_ID) {
      // read for the account and zone confirmed for THIS file; shown with what saving would do; nothing saved yet
      const read = readReportedTrades(text, { timeZone: meta.timeZone })
      setReported({ fileName: meta.fileName, read, account: meta.accountLabel, timeZone: meta.timeZone, destination })
      setLastProblems({ errors: [], warnings: [], fileName: meta.fileName, kind: 'reported' })
      return dispatch({ type: 'rejected', notice: { level: 'info', message: read.ok
        ? `${meta.fileName}: NinjaTrader Trades report read (${read.draft.trades.length} reported trades). Nothing has been saved yet: you can keep it as reported trades.`
        : `${meta.fileName}: NinjaTrader Trades report read, but it cannot be kept: ${read.reason}. Nothing was saved.` } })
    }
    const plan = planImport(state, a, text, meta)
    if (plan.kind === 'rejected' || plan.kind === 'empty') {
      const c = classifyImport(plan.parsed, meta.fileName)
      setLastProblems({ errors: plan.parsed.errors, warnings: plan.parsed.warnings, fileName: meta.fileName, kind: c.kind })
      return dispatch({ type: 'rejected', notice: { level: c.level, message: c.text } })
    }
    if (plan.kind === 'preview') {
      setLastProblems({ errors: [], warnings: [], fileName: meta.fileName, kind: 'preview' })
      setPreview({ adapter: a, parsed: plan.parsed, fileName: meta.fileName, overlap: plan.overlap, labelOf: (id) => adapterLabel(adapterById(id)) || id, destination })
      return dispatch({ type: 'rejected', notice: { level: 'info', message: `${meta.fileName}: ${shortLabel(a)} export previewed. Nothing was saved; your history is unchanged.` } })
    }
    const { parsed } = plan
    const c = classifyImport(parsed, meta.fileName)
    setLastProblems({ errors: parsed.errors, warnings: parsed.warnings, fileName: meta.fileName, kind: c.kind })
    if (plan.kind === 'held') return dispatch({ type: 'rejected', notice: { level: 'error', message: `${meta.fileName} was not imported: ${plan.decision.message}` } })
    // NinjaTrader Executions: shown first, saved only when the trader says so (Tradovate keeps its direct save)
    if (a.id === EXEC_ADAPTER_ID) {
      setExecPending({ adapter: a, text, fileName: meta.fileName, importId: meta.importId })
      dispatch({ type: 'rejected', notice: { level: 'info', message: `${meta.fileName}: NinjaTrader Executions read. Nothing has been saved yet: check the preview, then save these trades or cancel.` } })
      return 'exec-preview'
    }
    return commitImport(parsed, meta)
  }

  // the Lab's import of a 'ready' plan: other-history check, current-account check, then the store (store.addImport)
  const commitImport = async (parsed, meta) => {
    let elsewhere = []
    if (findElsewhere) {
      // V2.1: with the label and each row's trading day, a reused label inside an archived evaluation's period holds too
      try { elsewhere = await findElsewhere(parsed.lots.map((l) => l.lotKey), { accountLabel: meta.accountLabel, days: parsed.lots.map((l) => tradingDayOf(l.exitMs)) }) } catch { elsewhere = [] }
    }
    if (confirmCurrent && !(await confirmCurrent())) {
      return dispatch({ type: 'rejected', notice: { level: 'error', message: `${meta.fileName} was not imported: ${history && history.label ? history.label : 'this history'} is no longer your current account (a fresh account was started, perhaps in another tab). Nothing changed — open the current account to import.` } })
    }
    if (elsewhere.length) dispatch({ type: 'hold', held: { parsed, meta, matches: elsewhere } })
    else dispatch({ type: 'import', parsed, meta })
  }

  // "Save these trades": exactly the direct save's action ({ type: 'import', parsed, meta }) for what the preview showed
  const saveExec = async () => {
    if (!exec || !exec.view || exec.view.identical || readOnly) return
    const { plan, meta } = exec
    setBusy(true)
    try { await commitImport(plan.parsed, meta) } finally { setBusy(false) }
    setExecPending(null)
    setConfirmed(false) // confirmed for THIS file only
    // focus the result when it is shown here (the Lab moves focus itself when the start screen gives way to the tabs)
    setTimeout(() => {
      const el = document.activeElement
      if (el && el !== document.body && document.contains(el)) return
      const r = document.getElementById('lab-import-result')
      if (r) r.focus(); else document.getElementById('lab-import-h')?.focus()
    }, 0)
  }
  const cancelExec = (fileName) => {
    setExecPending(null)
    dispatch({ type: 'rejected', notice: { level: 'info', message: `${fileName} was not saved: preview cancelled. Your history is unchanged.` } })
    backToForm()
  }

  // keep a Performance summary as aggregate evidence for the account confirmed for THIS file (platformSummary.js)
  const saveSummary = async (sum, dateOrder) => {
    if (!sum.read || !sum.read.ok) return
    if (confirmCurrent && !(await confirmCurrent())) {
      return dispatch({ type: 'rejected', notice: { level: 'error', message: `${sum.fileName} was not saved: ${history && history.label ? history.label : 'this history'} is no longer your current account. Nothing changed — open the current account to save it.` } })
    }
    const b = buildSummaryRecord(sum.read.draft, { account: sum.account, fileName: sum.fileName, dateOrder, savedAt: new Date().toISOString() })
    if (b.error) return dispatch({ type: 'rejected', notice: { level: 'error', message: `${sum.fileName} was not saved: ${b.error}.` } })
    // appended by the reducer to the history as it is THEN (financial review L1: never a list read before the await)
    dispatch({ type: 'platformSummaryAdd', record: b.record, fileName: sum.fileName, text: `${sum.fileName} saved as ${b.record.account}'s performance summary (${b.record.period.startText} → ${b.record.period.endText}). It is kept beside your trades, not counted as trades. ${findItLine(SUMMARY_FORMAT)}` })
    setSummary(null)
    backToForm()
  }

  // keep a Trades report as SOURCE-REPORTED trades for the account confirmed for THIS file (reportedTrades.js)
  const saveReported = async (rep) => {
    if (!rep.read || !rep.read.ok) return
    if (confirmCurrent && !(await confirmCurrent())) {
      return dispatch({ type: 'rejected', notice: { level: 'error', message: `${rep.fileName} was not saved: ${history && history.label ? history.label : 'this history'} is no longer your current account. Nothing changed — open the current account to save it.` } })
    }
    const b = buildReportedRecord(rep.read.draft, { account: rep.account, fileName: rep.fileName, savedAt: new Date().toISOString() })
    if (b.error) return dispatch({ type: 'rejected', notice: { level: 'error', message: `${rep.fileName} was not saved: ${b.error}.` } })
    // admitted by the reducer against the history as it is THEN (never a list read before the await)
    dispatch({ type: 'reportedTradesAdd', record: b.record, fileName: rep.fileName, text: `${rep.fileName} saved as ${b.record.account}'s reported trades (${b.record.trades.length} trades as NinjaTrader reported them). They are kept apart from your reconstructed trades, never added to them. ${findItLine(REPORTED_TRADES_ADAPTER_ID)}` })
    setReported(null)
    backToForm()
  }

  const onCsv = async (e) => {
    const file = e.target.files && e.target.files[0]
    e.target.value = ''
    if (!file) return
    setBusy(true)
    dispatch({ type: 'reading', on: true })
    const wasConfirmed = confirmed
    setConfirmed(false) // confirmed for THIS file only
    try {
      let text
      try { text = await readFileText(file) } catch { text = null }
      if (text == null) {
        setLastProblems({ errors: [], warnings: [], fileName: file.name, kind: 'unreadable' })
        const c = classifyImport(null, file.name)
        return dispatch({ type: 'rejected', notice: { level: c.level, message: c.text } })
      }
      const meta = { importId: sha256Hex(text), fileName: file.name, accountLabel: account.trim(), timeZone }
      const r = resolveAdapter(text, adapter.id)
      // nothing was read yet: the confirmation still stands for the SAME file, label and zone (any change clears the panel)
      // a statistics report, whatever platform was chosen: named and explained; no parser ever reads it as trades
      if (r.kind === 'summary') {
        clearPlan()
        setConfirmed(wasConfirmed)
        setSummary({ fileName: file.name, summary: r.summary, read: readSummaryForSave(text), account: account.trim(), destination })
        setLastProblems({ errors: [], warnings: [], fileName: file.name, kind: 'summary' })
        return dispatch({ type: 'rejected', notice: { level: 'info', message: `${file.name} is a NinjaTrader Performance summary (totals only, no individual trades). No trades were imported; you can keep it as a performance summary.` } })
      }
      if (r.kind === 'choose') { clearPlan(); setConfirmed(wasConfirmed); setChoice({ text, meta, candidates: r.candidates }); return }
      if (r.kind === 'mismatch') {
        clearPlan()
        setConfirmed(wasConfirmed)
        setMismatch({ text, meta, detected: r.detected })
        setLastProblems({ errors: [], warnings: [], fileName: file.name, kind: 'mismatch' })
        return dispatch({ type: 'rejected', notice: { level: 'warn', message: `${file.name} is a ${shortLabel(r.detected)} export, not ${shortLabel(adapter)}. Nothing was read.` } })
      }
      if (r.kind === 'unknown' && !isTradovate) {
        clearPlan()
        const p = adapter.parse(text, meta)
        setLastProblems({ errors: p.errors, warnings: [], fileName: file.name, kind: 'unsupported' })
        return dispatch({ type: 'rejected', notice: { level: 'error', message: `${file.name} is not a ${shortLabel(adapter)} export. Nothing was read. Check the platform above, or see "Supported platforms and how to export".` } })
      }
      // a recognised file, or an unknown / unreadable one worded by the chosen (Tradovate) parser's refusal, as before
      const res = await runFile(r.kind === 'use' ? r.adapter : adapter, text, meta)
      if (res === 'exec-preview') setConfirmed(wasConfirmed) // the preview is for the destination confirmed for this file
    } finally {
      setBusy(false)
      dispatch({ type: 'reading', on: false })
    }
  }

  const reconFailed = state.imports.length > 0 && !lab.recon.ok
  return (
    <div className={`lab-section ${daily ? 'lab-import-daily' : ''}`} id="lab-import">
      <h3 className="sl-h3" id="lab-import-h" tabIndex={-1}>{isTradovate ? title : previewOnly ? `Preview a ${shortLabel(adapter)} export (not saved)` : title.replace(/a Performance CSV$/, `a ${shortLabel(adapter)} export`)}</h3>
      {daily ? <div className="cal-sub lab-import-daily__sub">{isTradovate ? <>Import the day&apos;s Tradovate Performance CSV. An export that overlaps earlier ones is fine: rows already imported are counted once.</>
        : previewOnly ? <>The export is read and checked here, not saved.</>
        : reportedMode ? <>Read a NinjaTrader Trades report, check it, then keep it as reported trades. A report overlapping one already saved is held, never added twice.</>
        : <>Import the day&apos;s {shortLabel(adapter)} export. An export that overlaps earlier ones is fine: rows already imported are counted once.</>}</div> : null}
      <div className="sl-form">
        <div className="sl-form__row">
          <label className="sl-f sl-f--wide">
            <span>Platform and export</span>
            <select aria-label="Platform and export" value={adapter.id} onChange={(e) => { setPlatformId(e.target.value); clearPlan() }}>
              {adapters().map((a) => <option key={a.id} value={a.id}>{shortLabel(a)}{canSave(a) ? '' : a.id === REPORTED_TRADES_ADAPTER_ID ? ' (saved as reported trades)' : ' (preview only)'}</option>)}
            </select>
          </label>
        </div>
        {reportedMode ? <div className="cal-sub" id="lab-reported-mode">NinjaTrader&apos;s Trades report lists trades it matched itself, without executions. It is read and shown first; you can then keep it as <b>reported trades</b> for this account — kept apart from your reconstructed trades, never added to them.</div> : null}
        {previewOnly ? <div className="cal-sub" id="lab-preview-only" data-testid="import-destination"><b>Destination:</b> {FORMAT_DESTINATION[adapter.id] ? FORMAT_DESTINATION[adapter.id].before() : 'Preview only — nothing is saved: this export is read and checked, not saved yet.'} Your history stays unchanged.</div>
          : <DestinationLine formatId={adapter.id} account={destination} />}
        {adapter.platform === 'ninjatrader' ? <div className="cal-sub" data-testid="import-summary-hint">A NinjaTrader Performance Summary file is recognised from its contents, whatever is chosen here: {FORMAT_DESTINATION[SUMMARY_FORMAT].before(destination || 'this account').replace(/^Saved as/, 'it can be saved as')}</div> : null}
        <div className="sl-form__row">
          <label className="sl-f sl-f--wide">
            <span>{previewOnly ? 'Account name (required) — which account this export is from' : 'Account name (required) — a label for these trades'}</span>
            {/* a changed label is a changed statement: the destination confirmation below is asked again */}
            <input aria-label="Account label" value={account} maxLength={80} onChange={(e) => { setAccount(e.target.value); setConfirmed(false); setMismatch(null); setChoice(null); setSummary(null); setReported(null) }} placeholder="e.g. 50K eval" />
          </label>
          {adapter.needs.timeZone ? (
            <label className="sl-f sl-f--wide">
              <span>Times in the CSV are in</span>
              <select aria-label="Report time zone" value={timeZone} onChange={(e) => { setTimeZone(e.target.value); setMismatch(null); setChoice(null); setReported(null) }}>
                {REPORT_TIMEZONES.map((z) => <option key={z.value} value={z.value}>{z.label}</option>)}
              </select>
            </label>
          ) : null}
        </div>
        {!adapter.needs.timeZone ? <div className="cal-sub">Times: each time in this export carries its own offset, so no time zone is chosen.</div>
          : adapter.platform === 'ninjatrader' ? <div className="cal-sub">NinjaTrader writes times without a zone: choose the zone set in NinjaTrader under Tools › Options › General (by default your computer&apos;s), and check one trade.</div>
          : timeZone === DEFAULT_REPORT_TIMEZONE && !(daily && state.imports.some((i) => i.accountLabel === account.trim() && i.timeZone === timeZone)) ? (
            <div className="cal-sub">Assumption: Eastern. The CSV does not state a zone. Check one trade&apos;s time against the platform and change this if it differs.</div>
          ) : null}
        {history ? <Destination history={history} confirmed={confirmed} onConfirm={(v) => { setConfirmed(v); if (!v) { setMismatch(null); setChoice(null) } }} sourceLabel={account} /> : null}
        <div className="lab-file-row">
          <label className={`lab-file ${!account.trim() || needConfirm ? 'lab-file--off' : ''}`}>
            <span>{busy ? 'Reading…' : isTradovate ? 'Select Performance CSV' : previewOnly ? `Preview ${shortLabel(adapter)} CSV` : `Select ${shortLabel(adapter)} CSV`}</span>
            <input type="file" accept=".csv,text/csv,application/vnd.ms-excel" aria-label={isTradovate ? 'Performance CSV file' : `${shortLabel(adapter)} CSV file`} aria-describedby={!account.trim() || needConfirm ? 'lab-need-account' : undefined} disabled={!account.trim() || needConfirm || busy} onChange={onCsv} />
          </label>
          {!account.trim() ? <span className="cal-sub" id="lab-need-account">Enter an account name first.</span>
            : needConfirm ? <span className="cal-sub" id="lab-need-account">Tick the box above to confirm which account this CSV is from.</span> : null}
        </div>
      </div>
      {mismatch ? (
        <div className="lab-notice lab-notice--warn" data-testid="import-mismatch">
          <p>{mismatch.meta.fileName} is a <b>{shortLabel(mismatch.detected)}</b> export, not {shortLabel(adapter)}. Nothing was read.</p>
          <div className="lab-actions">
            <button type="button" ref={switchRef} className="lab-btn lab-btn--go" disabled={!canRun || busy} aria-describedby={canRun ? undefined : 'lab-need-account'} onClick={() => runHeld(mismatch.detected, mismatch)}>
              {canSave(mismatch.detected) && mismatch.detected.id !== EXEC_ADAPTER_ID ? 'Import' : mismatch.detected.id === REPORTED_TRADES_ADAPTER_ID ? 'Read' : 'Preview'} as {shortLabel(mismatch.detected)}
            </button>
            <button type="button" className="lab-btn" onClick={() => { setMismatch(null); backToForm() }}>Cancel</button>
          </div>
        </div>
      ) : null}
      {choice ? <PlatformChoice fileName={choice.meta.fileName} candidates={choice.candidates} disabled={!canRun || busy} onCancel={() => { setChoice(null); backToForm() }}
        onPick={(a) => runHeld(a, choice)} /> : null}
      {preview ? <ImportPreview preview={preview} onClose={() => { setPreview(null); setPlatformId(savedPlatform()); backToForm() }} /> : null}
      {reported ? <ReportedTradesImport fileName={reported.fileName} read={reported.read} onClose={() => { setReported(null); backToForm() }}
        save={{ account: reported.account, destination: reported.destination, timeZone: reported.timeZone, existing: reportedTradesOf(state), state, readOnly, onSave: () => saveReported(reported) }} /> : null}
      {execPending ? (
        <ExecutionImportPreview fileName={execPending.fileName} platform={shortLabel(execPending.adapter)} formatId={EXEC_ADAPTER_ID} account={account.trim()} destination={destination} timeZone={timeZone}
          waiting={!account.trim() ? 'Enter the account name above to see what saving would do. Nothing has been saved.' : needConfirm ? 'Tick the box above to confirm which account this CSV is from; the preview then shows what saving would do. Nothing has been saved.' : null}
          blocked={exec && exec.blocked} view={exec && exec.view} readOnly={readOnly} onSave={saveExec} onCancel={() => cancelExec(execPending.fileName)}
          zoneConfirmed={Boolean(zoneConfirm && zoneConfirm.zone === timeZone)} onConfirmZone={(on) => setZoneConfirm(on ? { zone: timeZone, at: new Date().toISOString() } : null)} />
      ) : null}
      {summary ? <SummaryReport summary={summary.summary} fileName={summary.fileName} onClose={() => { setSummary(null); backToForm() }}
        save={{ read: summary.read, account: summary.account, destination: summary.destination, existing: platformSummariesOf(state), state, readOnly, onSave: (order) => saveSummary(summary, order) }} /> : null}
      {daily ? <ImportResult state={state} lab={lab} identicalAgain={notices[0] && /already imported \(identical file\)/.test(notices[0].message)} onReview={onReviewImported} leadReview={leadReview} /> : null}
      {/* NinjaTrader Executions: fills the identity check held, and the deliberate replace-a-report operation */}
      <HeldExecutions state={state} dispatch={dispatch} readOnly={readOnly} />
      <ReplaceReport state={state} dispatch={dispatch} readOnly={readOnly} confirmCurrent={confirmCurrent} readFile={readFileText} />

      {/* the preview card and the mismatch panel ARE the message: the page notice is not repeated beside them (UX review) */}
      {(preview || mismatch || choice || summary || reported || execPending ? [] : daily ? notices.slice(0, 1) : notices).map((n, i) => {
        const level = i === 0 && n.level === 'ok' && reconFailed ? 'warn' : n.level
        if (daily && level === 'ok') return null
        return (
          <div key={i} className={`lab-notice lab-notice--${level}`}>
            {n.message}{i === 0 && level !== n.level ? ' Reconciliation failed: see Overview.' : null}
          </div>
        )
      })}
      <Problems title={`Problems in ${lastProblems.fileName}`} items={lastProblems.errors} tone="error" collapsed={lastProblems.kind === 'unsupported'} />
      {execPending ? null : <Problems title={`Warnings in ${lastProblems.fileName}`} items={lastProblems.warnings} tone="warn" />}
      <PlatformDirectory open={lastProblems.kind === 'unsupported' && !isTradovate} />
    </div>
  )
}

// Parse warnings of every import (same-second fills, daylight-saving fall-back, durations...): interpretive
// caveats, shown on Overview and never folded away.
export function ImportWarnings({ notes }) {
  if (!notes.length) return null
  return (
    <div className="lab-section">
      {notes.map((n, i) => <Problems key={i} title={`Import warnings in ${n.fileName}`} items={n.warnings} tone="warn" />)}
    </div>
  )
}

export function ImportedFiles({ state }) {
  if (!state.imports.length) return null
  return (
    <details className="lab-more">
      <summary>Imported files ({state.imports.length})</summary>
      <div className="cal-table-wrap">
        <table className="cal-table lab-table lab-cards" role="table">
          <thead role="rowgroup"><tr role="row"><th role="columnheader">File</th><th role="columnheader">Account</th><th role="columnheader">Time zone</th><th role="columnheader">Rows</th><th role="columnheader">New rows</th><th role="columnheader">Dates covered (ET)</th><th role="columnheader">P&amp;L in file</th></tr></thead>
          <tbody role="rowgroup">
            {state.imports.map((i) => (
              <tr key={i.importId} role="row">
                <td role="cell" className="cal-bucket lab-cell--title" title={`file id ${i.importId}`}>{i.fileName}{i.platform ? ` (${PLATFORM_LABEL[i.platform] || i.platform})` : ''}{i.suppliedCommissionCents ? <span className="cal-sub"> · commissions stated by the export {usd(i.suppliedCommissionCents.total, { sign: false })} (shown only: not applied to net until a real export confirms what they include)</span> : null}</td>
                <td role="cell" data-label="Account">{i.accountLabel}</td>
                <td role="cell" data-label="Time zone">{i.timeZone}</td>
                <td role="cell" data-label="Rows">{i.rowCount}</td>
                <td role="cell" data-label="New rows">{i.added}</td>
                <td role="cell" data-label="Dates covered (ET)">{fmtEtDateTime(i.firstMs)} → {fmtEtDateTime(i.lastMs)}</td>
                <td role="cell" data-label="P&L in file">{i.reportedGrossCents == null ? 'not stated by this report' : usd(i.reportedGrossCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

export function Reconciliation({ lab, state, dispatch }) {
  if (!state.imports.length) return null
  const failing = lab.recon.checks.filter((c) => c.status === 'fail')
  const Check = ({ c }) => (
    <li className={`lab-check lab-check--${c.status}`}>
      <span className="lab-check__s" aria-hidden="true"><StateIcon state={c.status === 'pass' ? 'pass' : c.status === 'fail' ? 'fail' : c.status === 'warn' ? 'warn' : 'info'} size={16} /></span>
      <span className="lab-vh">{c.status === 'pass' ? 'Passed: ' : c.status === 'fail' ? 'Failed: ' : c.status === 'warn' ? 'Warning: ' : 'Note: '}</span>
      <b>{CHECK_LABELS[c.id] || c.label}</b> — {CHECK_DETAIL[c.id] || withThousands(c.detail)}
      {c.status === 'fail' && FAILURE_HELP[c.id] ? <div className="lab-check__fix"><b>What to do:</b> {FAILURE_HELP[c.id]}</div> : null}
    </li>
  )
  const feeStrays = Object.keys(state.external.dayFeesCents).filter((d) => !lab.trips.some((t) => t.tradingDay === d)).map((d) => (
    <div key={d} className="lab-notice lab-notice--warn">
      Fee {usd(state.external.dayFeesCents[d], { sign: false })} entered for {d}, which has no round trip.{' '}
      <button type="button" className="lab-btn" onClick={() => dispatch({ type: 'dayFee', day: d, cents: null })}>Clear fee for {d}</button>
    </div>
  ))
  // V1.5: reconciled = ONE status line (✓ reconciled · N checks, with warnings counted beside it), the checks one tap away.
  // A failure keeps the full block below: what failed, that figures are withheld, and what to do.
  if (lab.recon.ok && !failing.length) {
    const passed = lab.recon.checks.filter((c) => c.status === 'pass').length
    const warns = lab.recon.checks.filter((c) => c.status === 'warn').length
    const notes = lab.recon.checks.length - passed - warns
    return (
      <div className="lab-section lab-recon-line" id="lab-recon-section">
        <h3 className="sl-h3 lab-recon-line__h" id="lab-recon" tabIndex={-1}>
          <StateIcon state="pass" size={16} /> Reconciliation {lab.recon.checks.some((c) => c.id === 'fill-pairing-unproven') ? <span className="cal-tag">reconciled · read the warning</span> : <span className="cal-tag cal-tag--ok">reconciled</span>}
        </h3>
        <span className="lab-recon-line__n">{plural(lab.recon.checks.length, 'check')}: {passed} passed{notes ? ` · ${plural(notes, 'note')}` : ''}{warns ? <b className="lab-recon-line__warn"> · {plural(warns, 'warning')}</b> : null}</span>
        <details className="lab-recon-line__more" open={lab.recon.checks.some((c) => c.id === 'fill-pairing-unproven') || undefined}>
          <summary>All reconciliation checks ({lab.recon.checks.length})</summary>
          <p className="cal-sub">{warns ? <>No check failed: the trades in the file pair up completely and their P&amp;L adds up — read the {plural(warns, 'warning')} below.</> : <>Every check passed: the trades in the file pair up completely and their P&amp;L adds up.</>}</p>
          <ul className="lab-checks">{lab.recon.checks.map((c) => <Check key={c.id} c={c} />)}</ul>
        </details>
        {feeStrays}
      </div>
    )
  }
  return (
    <div className="lab-section" id="lab-recon-section">
      <h3 className="sl-h3" id="lab-recon" tabIndex={-1}>
        Reconciliation{' '}
        {lab.recon.ok ? <span className="cal-tag cal-tag--ok">reconciled</span> : <span className="lab-tag-fail">not reconciled</span>}
      </h3>
      {failing.length ? (
        <>
          <div className="lab-blocked lab-blocked--top">
            <b>{failing.length === 1 ? 'One check failed' : `${failing.length} checks failed`}, so totals, rates and findings are withheld.</b>{' '}
            What to do is under each failed check. The individual trades can still be inspected under Daily review.
          </div>
          <ul className="lab-checks">{failing.map((c) => <Check key={c.id} c={c} />)}</ul>
        </>
      ) : (
        <div className="cal-sub">Every check passed: the trades in the file pair up completely and their P&amp;L adds up.</div>
      )}
      <details className="lab-more">
        <summary>All reconciliation checks ({lab.recon.checks.length})</summary>
        <ul className="lab-checks">{lab.recon.checks.map((c) => <Check key={c.id} c={c} />)}</ul>
      </details>
      {feeStrays}
    </div>
  )
}

// V1.3 (D5): whole-history report figures typed in an earlier version — kept exactly as typed, never used for totals
// and never blocking (review/reportFigures.js). Shown beside the history as it is now, with two explicit actions:
// re-enter them as a broker summary over the dates the owner says they covered, or remove them. New figures are
// typed as a broker summary (scoped to an account and dates; it never blocks).
export function SummaryFigures({ cmp, dispatch, onToSummary, readOnly = false }) {
  const [askRemove, setAskRemove] = useState(null) // null | true | 'kept'
  const keepRef = useRef(null), askRef = useRef(null)
  useEffect(() => { if (askRemove === true) keepRef.current?.focus(); else if (askRemove === 'kept') askRef.current?.focus() }, [askRemove])
  if (!cmp) return null
  const line = (label, x, show) => (x ? <li>{label}: you typed <b>{show(x.typed)}</b> · the saved history now has <b>{x.now == null ? '—' : show(x.now)}</b>{x.match === true ? ' — matches' : x.match === false ? ' — differs (the history may have grown since)' : ''}</li> : null)
  return (
    <div className="lab-notice lab-notice--info" id="lab-summary-figures" data-testid="lab-whole-history-figures">
      <b>Figures you typed earlier for the whole saved history</b> — kept as you typed them, but no longer used for totals, and they never block your review.
      Broker summaries (above) now do this job for an account and dates you choose.
      <ul className="lab-ref-cmp">
        {line('Rows', cmp.rows, String)}
        {line('Gross P&L', cmp.gross, usd)}
        {cmp.fees ? <li>Fees: you typed <b>{usd(cmp.fees.typed)}</b> · day fees typed in Daily review: <b>{cmp.fees.now == null ? 'none' : `${usd(cmp.fees.now)} over ${cmp.fees.daysWithFees} day${cmp.fees.daysWithFees === 1 ? '' : 's'}`}</b></li> : null}
        {cmp.note ? <li>Your note: {cmp.note}</li> : null}
      </ul>
      {readOnly ? null : (
        <div className="lab-actions">
          {onToSummary ? <button type="button" className="lab-btn" onClick={onToSummary}>Re-enter as a broker summary…</button> : null}
          {askRemove === true ? (
            <span className="lab-confirm" role="group" aria-label="Remove the whole-history figures?">
              <span>Remove these typed figures? Your rows and day fees are not touched.</span>
              <button type="button" className="lab-btn" onClick={() => { setAskRemove(null); dispatch({ type: 'external', patch: REMOVE_WHOLE_HISTORY_FIGURES }); setTimeout(() => document.querySelector('.lab-bs__add')?.focus(), 0) }}>Remove them</button>
              <button type="button" className="lab-btn" ref={keepRef} onClick={() => setAskRemove('kept')}>Keep them</button>
            </span>
          ) : <button type="button" className="lab-btn" ref={askRef} onClick={() => setAskRemove(true)}>Remove them…</button>}
        </div>
      )}
    </div>
  )
}

// dirty = unexported work in the Lab; loading or clearing then asks first and offers to export
// deviceCopy = a copy is saved on this device: Clear empties it too, so the backup download is always offered first
export function SavedReviewControls({ state, dispatch, dirty, deviceCopy = false, onExport, canExport, allowClear = true }) {
  const [pendingPkg, setPendingPkg] = useState(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const onPackage = async (e) => {
    const file = e.target.files && e.target.files[0]
    e.target.value = ''
    if (!file) return
    let text
    try { text = await readFileText(file) } catch {
      return dispatch({ type: 'rejected', notice: { level: 'error', message: `${file.name} could not be read. Select the saved review file again.` } })
    }
    const { pkg, error } = parsePackage(text)
    if (error) return dispatch({ type: 'rejected', notice: { level: 'error', message: `Saved review rejected: ${error}. Select a file saved with “Export / Save review”.` } })
    const ext = state.external
    const hasWork = dirty || Object.keys(state.decisions.ideas).length || Object.keys(state.decisions.tripNotes).length ||
      Object.keys(ext.dayFeesCents).length || ext.reportRows != null || ext.reportGrossCents != null || ext.reportFeesCents != null
    if (hasWork) setPendingPkg(pkg)
    else dispatch({ type: 'package', pkg })
  }
  return (
    <>
      <div className="lab-pkg">
        <label className="lab-file lab-file--small">
          <span>Load saved review</span>
          <input type="file" accept=".json,application/json" aria-label="Saved review file" onChange={onPackage} />
        </label>
        {allowClear ? (confirmClear ? (
          <span className="lab-confirm" role="group" aria-label="Confirm clearing the session">
            <span className="cal-sub">{deviceCopy ? 'Clear everything? The history saved on this device is cleared too, and the Lab cannot bring it back. Save a backup file first if you may want it again (a backup file you saved earlier is not affected).' : dirty ? 'Clear everything? Imported trades, ideas, notes and typed figures since the last save will be lost.' : 'Clear everything in the Lab?'}</span>
            {(dirty || deviceCopy) && canExport ? <button type="button" className="lab-btn" onClick={onExport}>Save history first</button> : null}
            <button type="button" className="lab-btn lab-btn--danger" onClick={() => { setConfirmClear(false); dispatch({ type: 'clear' }) }}>Yes, clear everything</button>
            <button type="button" className="lab-btn" onClick={() => setConfirmClear(false)}>Keep</button>
          </span>
        ) : (
          <button type="button" className="lab-btn" onClick={() => setConfirmClear(true)}>Clear session</button>
        )) : null}
      </div>
      {pendingPkg ? (
        <div className="lab-notice lab-notice--warn" role="alert">
          Loading this saved review replaces your current ideas, notes and typed figures{dirty ? ', including work you have not exported' : ''}.{' '}
          {dirty && canExport ? <><button type="button" className="lab-btn" onClick={onExport}>Save history first</button>{' '}</> : null}
          <button type="button" className="lab-btn" onClick={() => { dispatch({ type: 'package', pkg: pendingPkg }); setPendingPkg(null) }}>Replace</button>{' '}
          <button type="button" className="lab-btn" onClick={() => setPendingPkg(null)}>Cancel</button>
        </div>
      ) : null}
    </>
  )
}

export function IdeaDataNotices({ lab }) {
  return (
    <>
      {lab.inconsistent.length ? (
        <div className="lab-notice lab-notice--error" role="alert">
          Idea{lab.inconsistent.length === 1 ? '' : 's'} {lab.inconsistent.map((i) => i.id).join(', ')} from the loaded review mix{lab.inconsistent.length === 1 ? 'es' : ''} directions, accounts or contracts and {lab.inconsistent.length === 1 ? 'is' : 'are'} left out of all idea figures. Dissolve and regroup {lab.inconsistent.length === 1 ? 'it' : 'them'}.
        </div>
      ) : null}
      {lab.orphans.length ? (
        <div className="lab-notice lab-notice--warn">
          {lab.orphans.length} confirmed idea{lab.orphans.length === 1 ? '' : 's'} refer{lab.orphans.length === 1 ? 's' : ''} to trades that are not imported yet. Import the matching CSV to reattach them: {lab.orphans.map((i) => i.id).join(', ')}.
        </div>
      ) : null}
    </>
  )
}
