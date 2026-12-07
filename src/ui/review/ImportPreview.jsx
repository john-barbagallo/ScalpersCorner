// V2.3 MULTI-PLATFORM IMPORT — the parts of the one "Import trades" workflow that are not Tradovate:
//   ImportPreview      a recognised report whose adapter is NOT validated yet: everything it read is shown (accepted
//                      rows, excluded rows and why, money and what it means, evidence and what is withheld, overlaps)
//                      and NOTHING is saved
//   PlatformChoice     two adapters fit the header: the trader says which export it is (never the app)
//   PlatformDirectory  what can be imported, how to export it, and what is not supported yet
//   SummaryReport      a NinjaTrader Performance SUMMARY (totals only): named, explained, never imported AS TRADES; its totals
//                      are shown as the file states them, with the file's own fee arithmetic, and the trader may keep it
//                      as an account performance summary (platformSummary.js) for the account they confirmed
import { usd } from './format.js'
import { plural } from './copy.js'
import { PLATFORMS, VERIFIED_ON, statusLabel } from '../../import/directory.js'
import { EVIDENCE, PNL_MEANING, WITHHELD_REASON, reconcileRecord } from '../../import/canonical.js'
import { crossSourceDecision } from '../../import/crossSource.js'
import { shortLabel } from '../../import/pipeline.js'
import { SUMMARY_EXPORT_STEPS } from '../../import/ntSummary.js'
import { buildSummaryRecord, admitSummary } from '../../review/platformSummary.js'
import { useState } from 'react'
import { SUMMARY_FORMAT } from '../../import/destinations.js'
import { DestinationLine, SummaryCoverageNote } from './ImportCoverage.jsx'

const MAX_ROWS = 25
const MEANING = {
  [PNL_MEANING.GROSS]: 'gross (before commissions and fees)',
  [PNL_MEANING.NET]: 'net (after the commissions and fees it lists)',
  [PNL_MEANING.UNKNOWN]: 'not stated by this report',
}

// What a real export must settle before each format can be saved (research 2026-11-16, docs/cockpit2/V2_3_IMPORT_RESEARCH.md)
export const UNLOCK = {
  'topstepx-trades-v1': 'whether Id stays the same in a later export, what Fees includes, and that one file holds one account',
}

// preview: { adapter, parsed, fileName, overlap (crossSourceOverlaps result) | null, labelOf, destination? }
export function ImportPreview({ preview, onClose }) {
  const { adapter, parsed, fileName } = preview
  const recs = parsed.records || []
  const gross = (parsed.lots || []).reduce((a, l) => a + l.grossCents, 0)
  const reported = recs.filter((r) => r.reported.pnlCents != null)
  const reportedSum = reported.reduce((a, r) => a + r.reported.pnlCents, 0)
  const fees = recs.reduce((a, r) => a + (r.reported.feeCents || 0), 0)
  const recon = recs.map(reconcileRecord)
  const bad = recon.filter((k) => /mismatch/.test(k.kind)).length
  const ambiguities = [...new Set(recs.flatMap((r) => r.ambiguities))]
  const hold = preview.overlap ? crossSourceDecision(preview.overlap, preview.labelOf) : { hold: false }
  return (
    <section className="lab-section imp-preview" aria-labelledby="imp-preview-h" data-testid="import-preview">
      <h4 id="imp-preview-h" tabIndex={-1}>{shortLabel(adapter)} — preview</h4>
      <p><span className="imp-badge imp-badge--preview">Preview only — not validated yet</span></p>
      <p className="lab-notice lab-notice--warn">
        {fileName}{preview.destination ? <> for <b>{preview.destination}</b></> : null}: <b>Nothing was saved</b> — your history is unchanged.
      </p>
      {!parsed.ok ? (
        <div className="lab-problems lab-problems--error"><b>Problems ({parsed.errors.length})</b>
          <ul>{parsed.errors.slice(0, MAX_ROWS).map((e, i) => <li key={i}>{e.line != null ? <span className="sl-mono">line {e.line}: </span> : null}{e.message}</li>)}</ul>
        </div>
      ) : (
        <>
          <dl className="imp-facts">
            <div><dt>Rows read</dt><dd>{parsed.rowCount}</dd></div>
            <div><dt>Accepted</dt><dd>{adapter.evidence === EVIDENCE.EXECUTION_RECONSTRUCTED ? `${plural(parsed.lots.length, 'matched buy/sell pair')} (paired here from the fills; round trips are counted after saving)` : plural(parsed.lots.length, 'trade')}</dd></div>
            <div><dt>Left out</dt><dd>{parsed.excluded.length}</dd></div>
            <div><dt>Gross from prices</dt><dd>{usd(gross)}</dd></div>
            <div><dt>P&amp;L the report states</dt><dd>{reported.length ? <>{usd(reportedSum)} — {MEANING[adapter.pnlMeaning]}</> : MEANING[PNL_MEANING.UNKNOWN]}</dd></div>
            <div><dt>Fees the report states</dt><dd>{recs.some((r) => r.reported.feeCents != null) ? `${usd(fees, { sign: false })} (stated by the export)` : parsed.pairedCommissionCents != null ? `${usd(parsed.pairedCommissionCents, { sign: false })} commissions on the paired fills, stated by the export${parsed.fileCommissionCents !== parsed.pairedCommissionCents ? ` (${usd(parsed.fileCommissionCents, { sign: false })} on all fills in the file)` : ''}` : 'none listed'}</dd></div>
            <div><dt>Times</dt><dd>{adapter.needs.timeZone ? `read as ${recs[0] ? recs[0].timeZone.zone : 'the zone you chose'} (the file states no zone)` : 'from the file (each time carries its own offset)'}</dd></div>
            {parsed.fileAccounts && parsed.fileAccounts.length ? <div><dt>Account in the file</dt><dd>{parsed.fileAccounts.join(', ')}</dd></div> : null}
          </dl>
          <p className={`lab-notice lab-notice--${bad ? 'error' : 'ok'}`}>
            {bad ? `${plural(bad, 'trade')} where the report's P&L does not match its prices and fees.` : reported.length ? 'Every trade\'s stated P&L matches its prices and fees.' : 'The report states no P&L: gross is computed from prices.'}
          </p>
          <details className="lab-more" data-testid="import-why">
            <summary>Why can&apos;t I save this?</summary>
            <p className="cal-sub">This format has not been checked against a real export yet.{UNLOCK[adapter.id] ? <> A real export must still show {UNLOCK[adapter.id]}.</> : null} Saving stays off for this format until it has been validated against a real export.</p>
            {WITHHELD_REASON[adapter.evidence] ? <p className="cal-sub">{WITHHELD_REASON[adapter.evidence]}</p> : null}
          </details>
          {hold.hold ? <p className="lab-notice lab-notice--error" role="alert">{hold.message}</p> : null}
          {parsed.excluded.length ? (
            <details className="lab-more"><summary>Left out ({parsed.excluded.length})</summary>
              <ul>{parsed.excluded.slice(0, MAX_ROWS).map((e, i) => <li key={i}><span className="sl-mono">line {e.line}: </span>{e.reason}</li>)}</ul>
            </details>
          ) : null}
          {parsed.warnings.length ? (
            <details className="lab-more"><summary>Warnings ({parsed.warnings.length})</summary>
              <ul>{parsed.warnings.slice(0, MAX_ROWS).map((w, i) => <li key={i}>{w.line != null ? <span className="sl-mono">line {w.line}: </span> : null}{w.message}</li>)}</ul>
            </details>
          ) : null}
          {ambiguities.length ? <details className="lab-more"><summary>Not proven by this report ({ambiguities.length})</summary><ul>{ambiguities.map((a) => <li key={a}>{a}</li>)}</ul></details> : null}
        </>
      )}
      <button type="button" className="lab-btn" onClick={onClose}>Close preview</button>
    </section>
  )
}

export function PlatformChoice({ fileName, candidates, onPick, onCancel, disabled = false }) {
  return (
    <fieldset className="lab-section imp-choice" data-testid="import-choice">
      <legend>{fileName} fits more than one report. Which export is it?</legend>
      {candidates.map((a) => (
        <button key={a.id} type="button" className="lab-btn" disabled={disabled} onClick={() => onPick(a)}>{shortLabel(a)}</button>
      ))}
      <button type="button" className="lab-btn" onClick={onCancel}>Cancel</button>
    </fieldset>
  )
}

export function PlatformDirectory({ open = false }) {
  return (
    <details className="lab-more imp-directory" open={open || undefined} data-testid="platform-directory">
      <summary>Supported platforms and how to export</summary>
      <p className="cal-sub">Checked {VERIFIED_ON}. Only a format checked against real exports is marked Supported.</p>
      {PLATFORMS.map((p) => (
        <section key={p.platform} className="imp-platform" aria-label={p.name}>
          <h4>{p.name}</h4>
          <ul>
            {p.reports.map((r) => (
              <li key={r.report}>
                <b>{r.report}</b> <span className={`imp-badge imp-badge--${r.status}`}>{statusLabel(r.status)}</span>
                {r.steps ? <ol>{r.steps.map((s) => <li key={s}>{s}</li>)}</ol> : null}
                {r.notes ? <ul className="cal-sub">{r.notes.map((n) => <li key={n}>{n}</li>)}</ul> : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </details>
  )
}

// The file's own fee arithmetic, in words (ntSummary.feeTreatment). Never an assumption about NinjaTrader's settings.
export const SUMMARY_FEE_TEXT = {
  'none-listed': 'No commission or fee is listed in this report.',
  deducted: 'In this file, net = gross profit + gross loss − the listed commission and fees.',
  unclear: 'In this file, net equals gross profit + gross loss although a commission is listed. The report does not say whether fees are included. These figures are not treated as net of fees.',
  inconsistent: 'The profit, commission and fee figures in this file do not add up either way; they are shown exactly as stated.',
  unreadable: 'A profit, commission or fee figure in this file could not be read, so how fees are treated cannot be checked.',
}

// summary: ntSummary.readNinjaTraderSummary result; fileName
// save (optional — absent: read-only, as before): { read: platformSummary.readSummaryForSave(text), account, destination,
//   existing: the history's saved summaries, state (the history, for "also covered by"), readOnly, onSave(dateOrder) } — the trader may keep the report as an
//   ACCOUNT PERFORMANCE SUMMARY: aggregate evidence for the account they confirmed above, never trades.
export function SummaryReport({ summary, fileName, onClose, save = null }) {
  const { trades, money, period } = summary
  const amt = (c, opts) => (c == null ? 'not stated' : usd(c, opts))
  const read = save && save.read
  const ambiguous = Boolean(read && read.ok && read.draft.period.orders.length > 1)
  const [order, setOrder] = useState('')
  const [busy, setBusy] = useState(false)
  const chosenOrder = read && read.ok ? (ambiguous ? order : read.draft.period.orders[0]) : ''
  // what saving would do, checked against what this history already holds (the same file, the same or an overlapping period)
  const built = read && read.ok && chosenOrder ? buildSummaryRecord(read.draft, { account: save.account, fileName, dateOrder: chosenOrder, savedAt: '2000-01-01T00:00:00.000Z' }) : null
  const admission = built && built.record ? admitSummary(save.existing, built.record) : null
  const canSaveIt = Boolean(save && !save.readOnly && built && built.record && admission && admission.kind === 'new' && !busy)
  const when = (r) => `${r.period.startText} → ${r.period.endText}`
  return (
    <section className="lab-section imp-preview imp-summary" aria-labelledby="imp-summary-h" data-testid="import-summary">
      <h4 id="imp-summary-h" tabIndex={-1}>NinjaTrader Performance summary</h4>
      <p className="lab-notice lab-notice--info">
        {fileName} is a <b>Performance summary</b>: totals for a period, with no individual trades, times, contracts or execution ids. {save
          ? <>You can keep it as an <b>account performance summary</b> — reported totals, saved beside your trades but never counted as trades. Nothing has been saved yet.</>
          : <>It is a valid NinjaTrader report, but there are no trades in it to import. <b>Nothing was imported</b> — your history is unchanged.</>}
      </p>
      <dl className="imp-facts" data-testid="import-summary-totals">
        {save ? <div><dt>Account (you chose it above)</dt><dd data-testid="import-summary-account">{save.destination || save.account}</dd></div> : null}
        <div><dt>Period, as written in the file</dt><dd>{period.start || period.end ? `${period.start || '?'} → ${period.end || '?'}` : 'not stated'}</dd></div>
        <div><dt>Trades</dt><dd>{trades.total == null ? 'not stated' : `${trades.total}${trades.consistent ? ` (${trades.winners} winning, ${trades.losers} losing, ${trades.even} even)` : ' (the counts do not add up)'}`}</dd></div>
        <div><dt>Gross profit</dt><dd>{amt(money.grossProfitCents)}</dd></div>
        <div><dt>Gross loss</dt><dd>{amt(money.grossLossCents)}</dd></div>
        <div><dt>Commission listed</dt><dd>{amt(money.commissionCents, { sign: false })}</dd></div>
        <div><dt>Total fees listed</dt><dd>{amt(money.totalFeesCents, { sign: false })}</dd></div>
        <div><dt>Total net profit, as stated</dt><dd>{amt(money.netCents)}</dd></div>
      </dl>
      <p className="cal-sub" data-testid="import-summary-fees">{SUMMARY_FEE_TEXT[summary.feeTreatment]}</p>
      {save && read && read.ok ? <DestinationLine formatId={SUMMARY_FORMAT} account={save.destination || save.account} /> : null}
      {save && built && built.record ? <SummaryCoverageNote summary={built.record} state={save.state} testId="import-summary-also" /> : null}
      {save ? (
        <div className="imp-summary__save" data-testid="import-summary-save">
          {!read.ok ? (
            <p className="lab-notice lab-notice--warn" role="status" data-testid="import-summary-cannot">This report cannot be kept as a performance summary: {read.reason}. Nothing was saved.</p>
          ) : (
            <>
              {ambiguous ? (
                <fieldset className="mt-field imp-summary__order" data-testid="import-summary-order">
                  <legend className="mt-label">The dates {period.start.split(' ')[0]} and {period.end.split(' ')[0]} can be read two ways. How does NinjaTrader write dates on your computer?</legend>
                  <div className="mt-seg">
                    {[['mdy', 'Month first (e.g. 9/25/2026)'], ['dmy', 'Day first (e.g. 25/9/2026)']].map(([k, label]) => (
                      <label key={k} className="mt-seg__opt"><input type="radio" name="imp-summary-order" value={k} checked={order === k} onChange={() => setOrder(k)} /> {label}</label>
                    ))}
                  </div>
                </fieldset>
              ) : null}
              {admission && admission.kind === 'duplicate' ? <p className="lab-notice lab-notice--info" role="status" data-testid="import-summary-dup">Already saved: {admission.with.fileName} ({when(admission.with)}) holds this same report for {admission.with.account}. Nothing new to save.</p> : null}
              {admission && admission.kind === 'other-account' ? <p className="lab-notice lab-notice--warn" role="status" data-testid="import-summary-dup">This exact file is already saved as {admission.with.account}&apos;s report. One report cannot belong to two accounts — check the account name above. Nothing was saved.</p> : null}
              {admission && admission.kind === 'conflict' ? <p className="lab-notice lab-notice--warn" role="status" data-testid="import-summary-dup">{admission.with.account} already has a report for exactly this period ({admission.with.fileName}) with different figures. Reconcile first: remove the one that is wrong under Account performance, then save this one. Nothing was saved.</p> : null}
              {admission && admission.kind === 'overlap' ? <p className="lab-notice lab-notice--warn" role="status" data-testid="import-summary-dup">This period overlaps {admission.with.length === 1 ? 'a report' : `${admission.with.length} reports`} already saved for {save.account} ({admission.with.map(when).join('; ')}). Overlapping reports are never added together. Keep only reports that do not overlap: remove the earlier one under Account performance first if this one replaces it. Nothing was saved.</p> : null}
              {save.readOnly ? <p className="cal-sub">This account history is archived, so it is read-only.</p> : null}
              {admission && admission.kind === 'new' ? <p className="cal-sub">Saved as reported totals for {save.account}: not added to your trades, Journal, Patterns, Insights, fees or session counts, and nothing is subtracted from the figures.</p> : null}
              <div className="lab-actions">
                <button type="button" className="lab-btn lab-btn--primary" data-testid="import-summary-save-btn" disabled={!canSaveIt}
                  onClick={async () => { setBusy(true); try { await save.onSave(chosenOrder) } finally { setBusy(false) } }}>
                  Save as {save.account}&apos;s performance summary
                </button>
              </div>
              {ambiguous && !order ? <p className="cal-sub">Choose how the dates are written first.</p> : null}
            </>
          )}
        </div>
      ) : null}
      <details className="lab-more">
        <summary id="imp-summary-steps-h">To import individual trades instead</summary>
        <ol className="imp-summary__steps" aria-labelledby="imp-summary-steps-h">
          <li><b>Executions (preferred)</b> — one row per fill, with its execution id.<ol>{SUMMARY_EXPORT_STEPS.executions.map((s) => <li key={s}>{s}</li>)}</ol></li>
          <li><b>Trades</b> — one row per completed trade.<ol>{SUMMARY_EXPORT_STEPS.trades.map((s) => <li key={s}>{s}</li>)}</ol></li>
        </ol>
        <p className="cal-sub">Then, above, set &quot;Platform and export&quot; to NinjaTrader — Executions (or Trades) and choose the new file. A Trades export can be kept as reported trades (NinjaTrader&apos;s own matched trades, apart from your reconstructed trades); an Executions export is saved as reconstructed trades (rebuilt from its fills, each fill with its identity provenance).</p>
      </details>
      <div className="lab-actions"><button type="button" className="lab-btn" onClick={onClose}>Close</button></div>
    </section>
  )
}
