// SESSION DECLARATION — the owner's end-of-session statement for ONE ES trade date, with the Journal and the Performance
// CSV beside it (Session Management & Risk Intelligence V1; the reviewer / owner decision 2026-10-27). Used in Session Check
// (After the session) and in the Journal (Sessions). Presentation: the rules live in session/declaration.js and
// session/sessionReconcile.js.
//   * a session is complete ONLY when the owner ticks "these are all my trades" and confirms — never because a CSV exists;
//   * a CSV prefills the trade count and gross P&L (labelled "from CSV" until changed); an uncertain CSV day prefills
//     nothing. V1.8 (CSV-first): the losing trades too — "from CSV · before fees" (a minimum) until the owner confirms or
//     corrects it, plain "from CSV" only when provably exact; several account labels are summed and listed (coverage);
//     a CSV that changes while the form is open is shown before saving, never applied over the owner's figures;
//   * the CSV evidence and the Journal comparison are stored beside the declaration; discrepancies stay visible;
//   * nothing here changes the live Session Check counts or any check.

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { declarationFeeOffer,
  emptyDeclarationForm, prefillFromCsv, formFromDeclaration, editField, validateDeclaration, csvEvidenceOf, csvUncertainty,
  UNCERTAINTY_TEXT, fmtCents, fmtSignedCents, parseUsd, declarationStatus, confirmCsvLosses, evidenceMoney, csvLosses,
} from '../../session/declaration.js'
import { sessionDiscrepancies, sessionStatus, liveCountsDiscrepancy, STATUS_TEXT, PROVENANCE_TEXT } from '../../session/sessionReconcile.js'
import { fmtTradeDate } from '../../journal/journalView.js'

const FIELD_LABEL = { trades: 'Trades you took', losses: 'Losing trades (after commission)', gross: 'Gross P&L (before fees)', fees: 'Fees and commission', net: 'Net P&L (after fees)', confirmAll: 'Confirmation', evidence: 'CSV evidence' }
const KIND_TEXT = { conflict: 'Conflict', missing: 'Missing', unverified: 'Not verified', consistent: 'Consistent' }
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

export function StatusChip({ status, small = false }) {
  return <span className={`ss-chip ss-chip--${status}${small ? ' ss-chip--small' : ''}`}>{STATUS_TEXT[status] || status}</span>
}

function SourceTag({ source }) {
  if (source === 'csv') return <span className="ss-src ss-src--csv">from CSV</span>
  if (source === 'csv-min') return <span className="ss-src ss-src--csv">from CSV · before fees</span>
  if (source === 'saved') return <span className="ss-src">saved</span>
  if (source === 'you') return <span className="ss-src ss-src--you">you</span>
  if (source === 'lab') return <span className="ss-src ss-src--lab">from your Lab note</span>
  if (source === 'check') return <span className="ss-src ss-src--check">from your Session Check</span>
  return null
}

// The three columns of evidence for a trade date: declared · Journal · CSV
function EvidenceTable({ decl, journal, csv, caption }) {
  const j = journal
  const cell = (v) => (v == null ? <span className="mt-muted">—</span> : v)
  return (
    <div className="pf-table-wrap">
      <table className="pf-table ss-table">
        <caption>{caption}</caption>
        <thead><tr><th scope="col"> </th><th scope="col">You declared</th><th scope="col">Journal records</th><th scope="col">CSV (this device)</th></tr></thead>
        <tbody>
          <tr><th scope="row">Trades</th><td>{cell(decl ? decl.trades : null)}</td><td>{j.records}{j.pending ? <span className="mt-muted"> ({j.pending} without outcome)</span> : null}</td><td>{cell(csv ? csv.trades : null)}</td></tr>
          <tr><th scope="row">Losing trades</th><td>{cell(decl ? decl.losses : null)}</td><td>{j.losses}</td><td>{csv && csv.losersMin != null ? <>at least {csv.losersMin} <span className="mt-muted">(before fees)</span></> : cell(null)}</td></tr>
          <tr><th scope="row">Gross P&amp;L</th><td>{cell(decl && decl.grossCents != null ? fmtSignedCents(decl.grossCents) : null)}</td><td><span className="mt-muted">—{j.grossOnly ? ` (${j.grossOnly} record${j.grossOnly === 1 ? '' : 's'} gross-only)` : ''}</span></td><td>{cell(csv && csv.grossCents != null ? fmtSignedCents(csv.grossCents) : null)}</td></tr>
          <tr><th scope="row">Net P&amp;L</th><td>{cell(decl && decl.netCents != null ? <>{fmtSignedCents(decl.netCents)}{decl.netDerived ? <span className="mt-muted"> (gross − fees)</span> : null}</> : null)}</td><td>{j.netCents == null ? cell(null) : <>{fmtSignedCents(j.netCents)}{j.netComplete ? null : <span className="mt-muted"> (partial)</span>}</>}</td><td><span className="mt-muted">not in the CSV</span></td></tr>
        </tbody>
      </table>
    </div>
  )
}

function Discrepancies({ items, id }) {
  const shown = items.filter((x) => x.kind !== 'consistent')
  const ok = items.filter((x) => x.kind === 'consistent')
  if (!items.length) return null
  return (
    <div id={id} className="ss-disc">
      {shown.length ? (
        <ul className="ss-disc__list">
          {shown.map((x) => <li key={x.key} className={`ss-disc__item ss-disc__item--${x.kind}`}><b>{KIND_TEXT[x.kind]}:</b> {x.text}</li>)}
        </ul>
      ) : null}
      {ok.length ? <details className="ss-disc__ok"><summary>{plural(ok.length, 'check agrees', 'checks agree')}</summary><ul>{ok.map((x) => <li key={x.key}>{x.text}</li>)}</ul></details> : null}
    </div>
  )
}

// V1.8 (CSV-first): what the CSV covers for this trade date, what it proves and what only the owner can say
const csvKey = (r) => JSON.stringify(r ? [r.trades, r.losersGross, r.winnersGross, r.breakEvenGross, r.grossCents, r.provisional, r.accounts, r.unproven, r.rows, r.feesEntered, r.feesCents, r.byAccount || null, r.fee ? [r.fee.state, r.fee.suppliedFeesCents, r.fee.estimatedFeesCents] : null] : null)
const unsigned = (c) => fmtSignedCents(c).replace(/^[+−-]/, '')
const FEE_KIND_TEXT = { 'broker-summary': 'from your broker summary for this date (user-supplied)', supplied: 'from your own figures for this date (user-supplied)', typed: 'you typed in the Lab for this date' }
function CsvCoverage({ row, losses, offer, source = null }) {
  if (!row) return null
  const m = evidenceMoney(csvEvidenceOf(row), offer)
  const roots = row.byRoot ? Object.entries(row.byRoot).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])) : null
  const feeKnown = offer && offer.prefillCents != null
  const by = row.byAccount ? Object.entries(row.byAccount).sort((a, b) => a[0].localeCompare(b[0])) : null
  const unknown = [!losses || !losses.exact ? 'losing trades after commission' : null, feeKnown ? null : 'fees and net P&L'].filter(Boolean)
  const lostText = losses ? `${losses.count} losing before fees${losses.exact ? (losses.why === 'all-lost' ? ' (every trade lost before fees, so after commission too)' : ' (fees $0, so after commission too)') : ''}` : 'losing trades before fees'
  return (
    <div className="ss-cover" data-testid="sd-coverage">
      <b>What your CSV covers</b>
      <ul>
        <li data-testid="sd-cover-source">{source ? <>From <b>{source}</b> — this evaluation&apos;s history on this device. One history is not every account: other evaluations, archived histories and accounts you did not import are not in these figures.</> : <>From your current history on this device. One history is not every account.</>}</li>
        {roots && roots.length ? <li data-testid="sd-cover-roots">Contracts: {roots.map(([r, n], i) => <span key={r}>{i ? ', ' : ''}<b>{r === '?' ? 'not read' : r}</b> ({plural(n, 'round trip', 'round trips')})</span>)}.</li> : null}
        <li data-testid="sd-cover-losers">Gross losing round trips: <b>{row.losersGross ?? '—'}</b> of {row.trades} (before fees). This is not your after-commission count — a fee can turn a small winner into a loss, and a day&apos;s commission is never split per trade.</li>
        <li data-testid="sd-cover-money">Gross P&amp;L {m.grossCents != null ? <b>{fmtSignedCents(m.grossCents)}</b> : 'not known'} (CSV, before fees) · fees {m.fees.kind === 'supplied' ? <><b>{unsigned(m.fees.cents)}</b> {FEE_KIND_TEXT[m.fees.source] || 'user-supplied'}</> : m.fees.kind === 'estimated' ? <><b>{unsigned(m.fees.cents)} estimated</b> from your approved rates</> : m.fees.kind === 'conflict' ? 'in conflict (your own figures disagree)' : 'not known'} · net {m.net.kind === 'unknown' ? 'not known' : <><b>{fmtSignedCents(m.net.cents)}</b> {m.net.kind === 'estimated' ? '(estimated — uses estimated fees)' : '(CSV gross − your supplied fees)'}</>}.</li>
        <li>{by ? <>Account labels included: {by.map(([a, n], i) => <span key={a}>{i ? ', ' : ''}<b>{a}</b> ({plural(n, 'round trip', 'round trips')})</span>)}{by.length > 1 ? ' — each rebuilt on its own, then added' : ''}.</> : <>{plural(row.accounts, 'account label', 'account labels')} in this history.</>}</li>
        <li>{row.rows != null ? `${plural(row.rows, 'export row', 'export rows')} → ` : ''}{plural(row.trades, 'round trip', 'round trips')}, flat to flat per account. Your evaluation firm may count trades differently.</li>
        <li>{row.unproven ? `${plural(row.unproven, 'round trip', 'round trips')} at the edge of the export ${row.unproven === 1 ? 'is' : 'are'} not proven complete by the files${row.ownerConfirmed ? ` — you confirmed you were flat at the export boundaries for ${row.ownerConfirmed} (your confirmation, not file proof)` : ''}.` : 'Its first and last round trips are proven complete by the files.'}</li>
        <li>Known: trade count, gross P&amp;L before fees, {lostText}{feeKnown ? `, the fees ${FEE_KIND_TEXT[offer.kind] || 'from your own figures for this date (user-supplied)'}` : ''}.{unknown.length ? <> Not known from the CSV: {unknown.join(' and ')}.</> : null}</li>
        <li>Accounts or histories not imported here are not covered — only you can confirm every account, below.</li>
      </ul>
    </div>
  )
}

// 2026-11-12: what the Lab knows about this date's fees, when it is NOT filled in: an estimate (shown, never stored), a
// disagreement between the owner's own figures, or why it is unknown — the smallest action named. Never "broker-verified".
const REASON = {
  'in-period-summary': (a) => `your broker summary covers ${a.period.from} to ${a.period.to} and is not split by day`,
  'rate-evidence-changed': () => 'the calibrated rate is paused because the rows it was based on changed',
  'typed-not-split': () => 'a fee typed for this date also covers another account',
  'crosses-range-edge': () => 'a trade open that day runs past the date',
  'no-source': () => 'no broker summary, typed fee or approved rate',
}
function FeeNote({ offer, gross }) {
  if (!offer || offer.prefillCents != null) return null
  if (offer.kind === 'estimated') {
    const kind = (r) => (r.reused ? 'reused from an earlier history' : r.source === 'calibrated' ? 'calibrated' : 'set by you')
    const rates = [...new Set(offer.accounts.flatMap((a) => (a.rates || []).map((r) => `${r.root} ${r.text}, ${kind(r)}`)))]
    const part = offer.accounts.some((a) => a.state === 'supplied')
    return (
      <p className="mt-help ss-fee-note" role="note" data-testid="sd-fee-estimate">
        <b>Estimated fees: {fmtSignedCents(offer.estimateCents).replace(/^[+−-]/, '')}</b>{gross != null ? <> (estimated net {fmtSignedCents(gross - offer.estimateCents)})</> : null} — {part ? 'part from your own figures, part estimated from your fee rate' : 'estimated from your fee rate'}{rates.length ? ` (${rates.join('; ')})` : ''}.
        {' '}Shown for reference only — <b>an estimate is not saved with a declaration</b>: a saved declaration cannot yet mark a fee as estimated, so it would read later as fees you supplied. Type the fees from your statement, or leave them blank and declare without them.
      </p>
    )
  }
  if (offer.kind === 'conflict') {
    const a = offer.accounts.find((x) => x.state === 'conflict')
    const sum = a ? a.summaryFeesCents : offer.summaryCents, typed = a ? a.typedFeesCents : offer.typedCents
    return <p className="ss-warn ss-fee-note" role="note" data-testid="sd-fee-conflict">Your broker summary ({fmtSignedCents(sum).replace(/^[+−-]/, '')}) and the fee you typed in the Lab ({fmtSignedCents(typed).replace(/^[+−-]/, '')}) for this date disagree, so neither is filled in. Enter the right one, and correct the other in the Lab.</p>
  }
  const missing = offer.accounts.filter((a) => a.state === 'unknown')
  if (!missing.length) return null
  return (
    <p className="mt-help ss-fee-note" role="note" data-testid="sd-fee-unknown">
      Fees not known for this date: {missing.map((a, i) => <span key={a.account}>{i ? '; ' : ''}<b>{a.account}</b> — {(REASON[a.reason] || REASON['no-source'])(a)}</span>)}.
      {offer.accounts.length > missing.length ? ' A figure for only some accounts is not filled in for the whole date.' : ' Type your statement’s fees, or save a broker summary or approve a rate in the Lab.'}
    </p>
  )
}

// tradeDate · session (stored doc or null) · journal (journalDayOf) · csvRow (labBridge day row or null)
// onConfirm(value, { csvEvidence, journal, discrepancies }, expectedRevision) · onReopen(expectedRevision) -> Promise
// live: TODAY's Session Check counts { trades, losses } (only for the current trade date) — compared, never applied
// csvSource (V3.2): the name of the history the CSV figures come from (the current evaluation's), or null
export default function SessionDeclaration({ tradeDate, session = null, journal, csvRow = null, csvSource = null, live = null, onConfirm = null, onReopen = null, headingLevel = 3, idPrefix = 'sd', intro = null, emphasize = true }) {
  const uid = useId()
  const pid = `${idPrefix}-${uid.replace(/:/g, '')}`
  const H = `h${headingLevel}`
  const deviceCsv = useMemo(() => csvEvidenceOf(csvRow), [csvRow])
  const feeOffer = useMemo(() => declarationFeeOffer(csvRow), [csvRow]) // 2026-11-12: one fee rule for the date (declaration.js)
  // this device's CSV, else the evidence stored with the session (a re-confirmation on a device without the CSV keeps
  // the stored evidence and its comparison — fin M1)
  const liveCsv = deviceCsv || (session && session.csvEvidence) || null
  const stored = session && session.declaration ? session.declaration : null
  const st = declarationStatus(session)
  const evidence = (session && session.csvEvidence) || liveCsv
  const status = sessionStatus({ session, journal, csv: evidence, live })
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState(() => emptyDeclarationForm())
  const [prefill, setPrefill] = useState({ prefilled: [], blocked: null, caution: null, losses: null })
  const [openedKey, setOpenedKey] = useState(null) // the CSV evidence the owner last saw (V1.8: any later change is shown)
  const [errors, setErrors] = useState(null)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const [stale, setStale] = useState(false)
  const [openedRev, setOpenedRev] = useState(0)
  const [askReopen, setAskReopen] = useState(false)
  const keepRef = useRef(null)
  const reopenRef = useRef(null)
  const ask = () => { setAskReopen(true); setTimeout(() => keepRef.current?.focus(), 0) }
  const keep = () => { setAskReopen(false); setTimeout(() => reopenRef.current?.focus(), 0) }
  const summaryRef = useRef(null)
  const openBtnRef = useRef(null)
  const firstFieldRef = useRef(null)
  // a different trade date resets the form
  useEffect(() => { setEditing(false); setErrors(null); setSaid(''); setStale(false); setAskReopen(false) }, [tradeDate])

  const open = () => {
    const base = stored ? formFromDeclaration(stored) : emptyDeclarationForm()
    const p = stored ? { form: base, prefilled: [], blocked: csvUncertainty(liveCsv), caution: null } : prefillFromCsv(deviceCsv, base, { feeOffer })
    setForm(p.form); setPrefill({ prefilled: p.prefilled, blocked: p.blocked, caution: p.caution || null, losses: p.losses || null })
    setOpenedKey(csvKey(csvRow))
    setOpenedRev(stored && Number.isSafeInteger(stored.revision) ? stored.revision : 0)
    setErrors(null); setStale(false); setSaid(''); setEditing(true)
    setTimeout(() => firstFieldRef.current?.focus(), 0)
  }
  const cancel = () => { setEditing(false); setErrors(null); setTimeout(() => openBtnRef.current?.focus(), 0) }
  const set = (k) => (ev) => setForm((f) => editField(f, k, ev.target.value))

  // the live comparison while typing (the same rules as the stored one)
  const v = editing ? validateDeclaration({ ...form, confirmAll: true }) : null
  const draftDecl = v && v.ok ? v.value : null
  const withLive = (decl, xs) => { const lc = live ? liveCountsDiscrepancy(decl, live) : null; return lc ? [lc, ...xs] : xs }
  const draftDisc = draftDecl ? withLive(draftDecl, sessionDiscrepancies({ declaration: draftDecl, csv: liveCsv, journal })) : []

  const submit = async (ev) => {
    ev.preventDefault()
    if (busy) return
    const r = validateDeclaration(form)
    // V1.8: the CSV changed while the form was open — shown, and answered by the owner, before anything is saved
    const errs = r.ok ? {} : { ...r.errors }
    if (evChanged) errs.evidence = 'Your CSV changed while this form was open. Use its new figures or keep yours first.'
    if (Object.keys(errs).length) { setErrors(errs); setTimeout(() => summaryRef.current?.focus(), 0); return }
    setErrors(null); setBusy(true); setSaid('Saving…')
    try {
      const discrepancies = withLive(r.value, sessionDiscrepancies({ declaration: r.value, csv: liveCsv, journal }))
      await onConfirm(r.value, { csvEvidence: liveCsv, journal, discrepancies }, openedRev)
      setEditing(false)
      const open = discrepancies.filter((x) => x.kind === 'conflict' || x.kind === 'missing').length
      setSaid(`Session for ${fmtTradeDate(tradeDate)} confirmed complete${open ? ` — ${plural(open, 'item needs', 'items need')} attention` : ''}.`)
      setTimeout(() => openBtnRef.current?.focus(), 0)
    } catch (e) {
      if (e && e.code === 'stale-session') { setStale(true); setSaid('Not saved: this session was changed on another tab or device. Review the latest and confirm again.'); setEditing(false) }
      else setSaid(e && e.code === 'erased' ? 'Not saved: your trading data was reset — reload the cockpit.' : `Not saved: ${(e && e.message) || 'the session could not be saved'}. Nothing was changed.`)
    } finally { setBusy(false) }
  }
  const reopen = async () => {
    if (busy || !onReopen) return
    setBusy(true); setSaid('Reopening…')
    setAskReopen(false)
    try { await onReopen(stored.revision); setSaid('Reopened: the session is no longer complete. Correct it and confirm again.'); setTimeout(() => openBtnRef.current?.focus(), 0) }
    catch (e) { setSaid(e && e.code === 'stale-session' ? 'Not reopened: this session was changed elsewhere — review the latest.' : `Not reopened: ${(e && e.message) || 'error'}.`) }
    finally { setBusy(false) }
  }

  const evChanged = editing && openedKey != null && csvKey(csvRow) !== openedKey
  const dropErr = (k) => setErrors((e) => { if (!e || !(k in e)) return e; const rest = { ...e }; delete rest[k]; return Object.keys(rest).length ? rest : null })
  // the CSV changed back (or was answered): its error goes with the notice
  useEffect(() => { if (!evChanged) dropErr('evidence') }, [evChanged]) // eslint-disable-line react-hooks/exhaustive-deps
  const CSV_SOURCES = ['csv', 'csv-min', 'lab']
  const holdsCsv = ['trades', 'gross', 'losses', 'fees'].some((k) => CSV_SOURCES.includes((form.sources || {})[k]))
  const afterAnswer = () => setTimeout(() => firstFieldRef.current?.focus(), 0)
  // the new CSV figures go only into the fields that still hold the CSV's earlier figures; the owner's own stay as they are
  const useNewCsv = () => {
    const keepOwn = { ...form, sources: { ...(form.sources || {}) } }
    for (const k of ['trades', 'gross', 'losses', 'fees']) if (['csv', 'csv-min', 'lab'].includes(keepOwn.sources[k])) { keepOwn[k] = ''; delete keepOwn.sources[k] }
    const p = prefillFromCsv(deviceCsv, keepOwn, { feeOffer })
    setForm(p.form); setPrefill({ prefilled: p.prefilled, blocked: p.blocked, caution: p.caution || null, losses: p.losses || null })
    setOpenedKey(csvKey(csvRow)); dropErr('evidence'); afterAnswer()
  }
  // kept: figures from the earlier CSV / the Lab become the owner's (they no longer match the evidence); a before-fees
  // losing count stays to be confirmed
  const keepMine = () => {
    setForm((f) => { const sources = { ...(f.sources || {}) }; for (const k of ['trades', 'gross', 'fees']) if (CSV_SOURCES.includes(sources[k])) sources[k] = 'you'; if (sources.losses === 'csv') sources.losses = 'csv-min'; return { ...f, sources } })
    setOpenedKey(csvKey(csvRow)); dropErr('evidence'); afterAnswer()
  }
  const errList = errors ? Object.entries(errors) : []
  const fieldProps = (k) => ({
    id: `${pid}-${k}`, value: form[k], onChange: set(k), 'aria-invalid': errors && errors[k] ? true : undefined,
    'aria-describedby': [errors && errors[k] ? `${pid}-${k}-err` : null, `${pid}-${k}-help`].filter(Boolean).join(' '),
  })
  // a render function, not a component: a component declared here would remount (and drop focus) on every keystroke
  const field = (k, { inputMode = 'decimal', help, refEl = null }) => (
    <div className={`mt-field${errors && errors[k] ? ' mt-field--err' : ''}`}>
      <label htmlFor={`${pid}-${k}`}>{FIELD_LABEL[k]} <SourceTag source={form.sources && form.sources[k]} /></label>
      <input {...fieldProps(k)} ref={refEl} inputMode={inputMode} autoComplete="off" maxLength={16} />
      <span className="mt-help" id={`${pid}-${k}-help`}>{help}</span>
      {errors && errors[k] ? <span className="mt-err" id={`${pid}-${k}-err`}>{errors[k]}</span> : null}
    </div>
  )
  const netHelp = (() => {
    const g = parseUsd(form.gross), f = parseUsd(form.fees)
    return Number.isInteger(g) && Number.isInteger(f) && form.net === '' ? `Leave blank: gross − fees = ${fmtSignedCents(g - f)}.` : 'Your statement’s net; leave blank to use gross − fees.'
  })()

  return (
    <section className="ss-decl" aria-labelledby={`${pid}-h`}>
      <div className="ss-decl__head">
        <H id={`${pid}-h`} className="ss-decl__h">Session declaration · {fmtTradeDate(tradeDate)}</H>
        <StatusChip status={status.status} />
      </div>
      {intro ? <p className="mt-intro ss-intro">{intro}</p> : null}
      {st === 'not-declared' && !editing ? (
        <p className="ss-note">Not declared yet. The Journal is <b>not</b> assumed to hold every trade until you confirm the session here.</p>
      ) : null}
      {stored && !editing ? (
        <>
          <EvidenceTable decl={stored} journal={journal} csv={evidence} caption={`Trade date ${tradeDate}: what you declared, what the Journal records and what the CSV shows`} />
          <p className="ss-meta">
            {stored.status === 'complete' ? 'Confirmed complete by you' : 'Reopened by you — not complete'}
            {stored.basis === 'csv-prefill' ? <> · {stored.fromCsv && stored.fromCsv.length ? `${stored.fromCsv.map((k) => (k === 'gross' ? 'gross P&L' : 'trade count')).join(' and ')} kept from the CSV prefill` : 'started from the CSV prefill'}</> : null}
            {session && session.csvEvidence ? ' · CSV evidence stored with it' : ''}
          </p>
          {status.status === 'complete' || status.status === 'attention' ? <Discrepancies items={status.discrepancies} id={`${pid}-disc`} /> : null}
        </>
      ) : null}
      {stored && !editing && deviceCsv && session && session.csvEvidence && ['trades', 'grossCents', 'losersMin'].some((k) => deviceCsv[k] !== session.csvEvidence[k]) ? (
        <p className="ss-note" data-testid={`${idPrefix}-newer-csv`}>Your CSV for this date changed since you confirmed: it now shows {plural(deviceCsv.trades, 'round trip', 'round trips')}{deviceCsv.grossCents != null ? `, ${fmtSignedCents(deviceCsv.grossCents)} gross` : ''}{deviceCsv.losersMin != null ? `, ${deviceCsv.losersMin} losing before fees` : ''}. Your declaration is unchanged — review or correct it if the new file is right.</p>
      ) : null}
      {!stored && !editing && deviceCsv && !csvUncertainty(deviceCsv) ? <CsvCoverage row={csvRow} losses={csvLosses(deviceCsv, { feesCents: feeOffer && feeOffer.prefillCents != null ? feeOffer.prefillCents : null })} offer={feeOffer} source={csvSource} /> : null}
      {stale ? <p className="ss-warn" role="alert">This session was changed on another tab or device; the latest is shown above.</p> : null}

      {!editing && onConfirm ? (
        <div className="mt-actions">
          <button type="button" ref={openBtnRef} className={st === 'complete' || !emphasize ? '' : 'primary'} onClick={open}>
            {st === 'not-declared' ? 'Declare this session' : st === 'reopened' ? 'Correct and confirm' : 'Review or correct'}
          </button>
          {st === 'complete' && onReopen && !askReopen ? <button type="button" ref={reopenRef} onClick={ask} disabled={busy}>Reopen (mark not complete)</button> : null}
          {st === 'complete' && onReopen && askReopen ? (
            <span className="ss-ask" role="group" aria-label="Reopen this session?">
              <span>Mark this session not complete?</span>
              <button type="button" onClick={reopen} disabled={busy}>Yes, reopen</button>
              <button type="button" ref={keepRef} onClick={keep}>Keep it complete</button>
            </span>
          ) : null}
        </div>
      ) : null}

      {editing ? (
        <form className="mt-form ss-form" onSubmit={submit} noValidate aria-labelledby={`${pid}-h`}>
          {errList.length ? (
            <div className="mt-summary" ref={summaryRef} tabIndex={-1}>
              <b>Not confirmed — {plural(errList.length, 'item needs', 'items need')} a fix:</b>
              <ul>{errList.map(([k, m]) => <li key={k}><a href={`#${pid}-${k}`} onClick={(ev) => { ev.preventDefault(); document.getElementById(`${pid}-${k}`)?.focus() }}>{FIELD_LABEL[k]}</a>: {m}</li>)}</ul>
            </div>
          ) : null}
          {prefill.prefilled.length ? (
            <p className="ss-prefill" role="note">Prefilled from your Performance CSV: {prefill.prefilled.filter((k) => k !== 'fees').map((k) => (k === 'gross' ? 'gross P&L' : k === 'losses' ? 'losing trades' : 'trade count')).join(', ')}{prefill.prefilled.includes('fees') ? ` — and the fees ${(feeOffer && FEE_KIND_TEXT[feeOffer.kind]) || 'from your own figures for this date (user-supplied)'}` : ''}. Check each value — the CSV is evidence, not your declaration.{prefill.losses ? (prefill.losses.exact ? ` Losing trades: ${prefill.losses.count}, from the CSV (${prefill.losses.why === 'all-lost' ? 'every trade lost before fees' : 'the day’s fees are $0'}).` : ` Losing trades: the CSV proves at least ${prefill.losses.count} before fees — a fee can turn a small winner or a break-even into a loss, so confirm your count after commission.`) : ''}{prefill.caution ? <> <b>Caution:</b> {UNCERTAINTY_TEXT[prefill.caution]}.</> : null}</p>
          ) : prefill.blocked ? (
            <p className="ss-warn" role="note">Nothing prefilled: {UNCERTAINTY_TEXT[prefill.blocked]}. Enter your own numbers. The CSV shows {liveCsv.trades} settled round trip{liveCsv.trades === 1 ? '' : 's'}{liveCsv.grossCents != null ? ` and ${fmtSignedCents(liveCsv.grossCents)} gross` : ''} — for reference only.</p>
          ) : liveCsv ? null : <p className="mt-help">No Performance CSV on this device covers this trade date — enter the numbers from your own records.</p>}
          {!prefill.blocked && deviceCsv ? <CsvCoverage row={csvRow} losses={prefill.losses} offer={feeOffer} source={csvSource} /> : null}
          {evChanged ? (
            // not focusable itself (WebKit touch: a tap that moves focus to a focusable container is spent on that) — the
            // error summary's link goes to its "Keep my figures" button
            <div className="ss-warn ss-evchange" role="alert" aria-label="Your CSV changed">
              <p><b>Your CSV changed while this form was open</b> (a file was imported, removed or replaced). It now shows {deviceCsv ? `${plural(deviceCsv.trades, 'round trip', 'round trips')}${deviceCsv.grossCents != null ? `, ${fmtSignedCents(deviceCsv.grossCents)} gross` : ''}${deviceCsv.losersMin != null ? `, ${deviceCsv.losersMin} losing before fees` : ''}` : 'no figures for this trade date'}. Nothing in the form was changed.</p>
              <span className="mt-actions">
                {deviceCsv && !csvUncertainty(deviceCsv) && holdsCsv ? <button type="button" onClick={useNewCsv}>Use the new CSV figures</button> : null}
                <button type="button" id={`${pid}-evidence`} onClick={keepMine}>Keep my figures</button>
              </span>
            </div>
          ) : null}
          <fieldset className="mt-group">
            <legend>Counts — every account</legend>
            <div className="mt-row">
              {field('trades', { inputMode: 'numeric', refEl: firstFieldRef, help: 'Round trips you completed this ES trade date (rolls at 18:00 ET).' })}
              {field('losses', { inputMode: 'numeric', help: form.sources && form.sources.losses === 'csv-min' ? 'From the CSV before fees — at least this many. Confirm it is your count after commission, or correct it.' : liveCsv && liveCsv.losersMin != null && !prefill.blocked ? `The CSV proves at least ${liveCsv.losersMin} before fees; fees can turn a small winner into a loss.` : 'Trades that lost money after commission.' })}
            </div>
            {form.sources && form.sources.losses === 'csv-min' && /^\d+$/.test(form.losses) ? (
              <p className="ss-suggest" data-testid={`${idPrefix}-losses-confirm`}>
                <button type="button" className="sc-link-btn" onClick={() => { setForm((f) => confirmCsvLosses(f)); dropErr('losses') }}>{form.losses} is my count after commission</button>
              </p>
            ) : null}
            {/* V1.3 (D4): today's own Session Check count is SUGGESTED — one tap fills it, labelled; never prefilled */}
            {live && Number.isInteger(live.losses) && (form.losses === '' || ((form.sources || {}).losses === 'csv-min' && form.losses !== String(live.losses))) ? (
              <p className="ss-suggest" data-testid={`${idPrefix}-losses-suggest`}>
                Your Session Check recorded <b>{live.losses}</b> losing trade{live.losses === 1 ? '' : 's'} for {fmtTradeDate(tradeDate)} ({live.corrected ? 'your correction of a mistaken entry — the limit reading stays on record' : 'as you counted them during the session'}){liveCsv && liveCsv.losersMin != null && live.losses < liveCsv.losersMin && !prefill.blocked ? ` — fewer than the ${liveCsv.losersMin} the CSV proves before fees` : ''}.{' '}
                <button type="button" className="sc-link-btn" onClick={() => { setForm((f) => ({ ...f, losses: String(live.losses), sources: { ...(f.sources || {}), losses: 'check' } })); setTimeout(() => document.getElementById(`${pid}-losses`)?.focus(), 0) }}>Use {live.losses}</button>
              </p>
            ) : null}
          </fieldset>
          <fieldset className="mt-group">
            <legend>Money (optional)</legend>
            <div className="mt-row">
              {field('gross', { help: 'Before fees. Leave blank if you do not know it.' })}
              {field('fees', { help: 'Total for the day, 0 or more — from your statement. Leave blank if you do not have it.' })}
              {editing ? <FeeNote offer={feeOffer} gross={deviceCsv ? deviceCsv.grossCents : null} /> : null}
              {field('net', { help: netHelp })}
            </div>
          </fieldset>
          <div className={`mt-field${errors && errors.confirmAll ? ' mt-field--err' : ''}`}>
            <label className="mt-check" htmlFor={`${pid}-confirmAll`}>
              <input id={`${pid}-confirmAll`} type="checkbox" checked={form.confirmAll} onChange={(ev) => setForm((f) => ({ ...f, confirmAll: ev.target.checked }))} aria-describedby={errors && errors.confirmAll ? `${pid}-confirmAll-err` : undefined} />
              <span>These are <b>all</b> my trades for trade date {tradeDate}, across every account.</span>
            </label>
            {errors && errors.confirmAll ? <span className="mt-err" id={`${pid}-confirmAll-err`}>{errors.confirmAll}</span> : null}
          </div>
          {draftDecl ? (
            <div className="ss-live" aria-live="polite">
              <span className="mt-label">Against the evidence now</span>
              <Discrepancies items={draftDisc} id={`${pid}-draft-disc`} />
              {!draftDisc.length ? <span className="mt-help">No Journal records or CSV for this trade date to compare with.</span> : null}
            </div>
          ) : null}
          <p className="mt-help">Saved to your account for this trade date. It never changes the live Session Check counts or any check, and it never edits a Journal record.</p>
          <div className="mt-actions mt-actions--main">
            <button type="submit" className="primary" disabled={busy}>{busy ? 'Saving…' : 'Confirm session complete'}</button>
            <button type="button" onClick={cancel}>Cancel</button>
          </div>
        </form>
      ) : null}
      <p className="lab-vh" role="status" aria-live="polite">{said}</p>
      {said && !editing ? <p className={`ss-said${/^Not /.test(said) ? ' ss-said--err' : ''}`}>{said}</p> : null}
      <p className="ss-prov mt-help">Journal records here: {journal.byProvenance.user} {PROVENANCE_TEXT.user} · {journal.byProvenance.broker} {PROVENANCE_TEXT.broker} · {journal.byProvenance.unverified} {PROVENANCE_TEXT.unverified}. A manual trade sits on the trade date of its entry; the CSV counts a round trip on the date of its exit.</p>
    </section>
  )
}
