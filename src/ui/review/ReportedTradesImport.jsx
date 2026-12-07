// Import card for a NinjaTrader TRADES report (Trade Performance > Trades CSV): previewed, then — on the trader's
// confirmation — saved as SOURCE-REPORTED MATCHED TRADES (review/reportedTrades.js) for the account confirmed in the
// import form. Never imported as fills, lots or round trips; never added to the reconstructed trades.
import { useState } from 'react'
import { DestinationLine } from './ImportCoverage.jsx'
import { usd } from './format.js'
import { plural } from './copy.js'
import { buildReportedRecord, admitReported, coverageRelations, reportedStats, PROFIT_MEANING_TEXT, REPORTED_LABEL, REPORTED_TRADES_ADAPTER_ID } from '../../review/reportedTrades.js'

const MAX_ROWS = 25
const span = (c) => `${c.firstEntryWall.replace('T', ' ')} → ${c.lastExitWall.replace('T', ' ')}`
export const PROFIT_LABEL = { net: 'Profit (net, as reported)', gross: 'Profit (gross, as reported)', 'no-costs': 'Profit (no costs listed)', 'as-reported': 'Profit, as reported', mixed: 'Profit, as reported' }

// Words for "what else in this history covers the same account and span" (shown, never added together).
export function CoverageNote({ rel, account, testId }) {
  if (!rel || (!rel.reconstructed && !rel.summaries.length)) return null
  return (
    <p className="lab-notice lab-notice--info" data-testid={testId}>
      Also covered by{' '}
      {rel.reconstructed ? <>{plural(rel.reconstructed.count, 'reconstructed fill pair')} for {account} from {rel.reconstructed.files.join(', ') || 'your imported CSVs'}</> : null}
      {rel.reconstructed && rel.summaries.length ? ' and ' : null}
      {rel.summaries.length ? <>{plural(rel.summaries.length, 'saved Performance summary', 'saved Performance summaries')} for {account} ({rel.summaries.map((s) => `${s.period.startText} → ${s.period.endText}`).join('; ')})</> : null}
      . They describe the same activity from another source, so they are shown side by side and never added together.
    </p>
  )
}

// read: readReportedTrades(text, { timeZone }); save: { account, destination, timeZone, existing, state, readOnly, onSave }
export function ReportedTradesImport({ fileName, read, save, onClose }) {
  const [busy, setBusy] = useState(false)
  const built = read.ok ? buildReportedRecord(read.draft, { account: save.account, fileName, savedAt: '2000-01-01T00:00:00.000Z' }) : null
  const rec = built && built.record
  const admission = rec ? admitReported(save.existing, rec) : null
  const rel = rec ? coverageRelations(rec, save.state) : null
  const canSaveIt = Boolean(rec && !save.readOnly && admission && admission.kind === 'new' && !busy)
  const trades = rec ? rec.trades.map((t) => ({ ...t, profitMeaning: rec.profitMeaning })) : []
  const st = rec ? reportedStats(trades) : null
  const when = (r) => `${r.fileName}, ${span(r.coverage)}`
  return (
    <section className="lab-section imp-preview imp-summary" aria-labelledby="imp-reported-h" data-testid="import-reported">
      <h4 id="imp-reported-h" tabIndex={-1}>NinjaTrader Trades report</h4>
      <p><span className="imp-badge imp-badge--reported">{REPORTED_LABEL}</span></p>
      <p className="lab-notice lab-notice--info">
        {fileName} lists trades NinjaTrader matched itself (a scaled position can be split into several trades). It names no
        executions, so it is never turned into fills or round trips. You can keep it as <b>reported trades</b> for the
        account you confirmed: saved beside your trades, never added to them, your Journal, Patterns, Insights, Dashboard,
        fees or session counts. Nothing has been saved yet.
      </p>
      {!read.ok ? (
        <div data-testid="import-reported-cannot">
          <p className="lab-notice lab-notice--warn" role="status">This file cannot be kept as reported trades: {read.reason}. Nothing was saved.</p>
          {read.errors && read.errors.length ? (
            <div className="lab-problems lab-problems--error"><b>Problems ({read.errors.length})</b>
              <ul>{read.errors.slice(0, MAX_ROWS).map((e, i) => <li key={i}>{e.line != null ? <span className="sl-mono">line {e.line}: </span> : null}{e.message}</li>)}</ul>
            </div>
          ) : null}
        </div>
      ) : built.error ? (
        <p className="lab-notice lab-notice--warn" role="status">{built.error}. Nothing was saved.</p>
      ) : (
        <>
          <DestinationLine formatId={REPORTED_TRADES_ADAPTER_ID} account={save.destination || save.account} />
          <dl className="imp-facts" data-testid="import-reported-facts">
            <div><dt>Account (you chose it above)</dt><dd data-testid="import-reported-account">{save.destination || save.account}</dd></div>
            <div><dt>Account in the file</dt><dd>{rec.fileAccount}</dd></div>
            <div><dt>Times</dt><dd>read as {rec.timeZone} (the file states no zone)</dd></div>
            <div><dt>Trades</dt><dd>{st.trades} ({st.winners} winning, {st.losers} losing, {st.even} even)</dd></div>
            <div><dt>Covers</dt><dd>{span(rec.coverage)}</dd></div>
            <div><dt>{PROFIT_LABEL[rec.profitMeaning]}</dt><dd>{usd(st.profitCents)}</dd></div>
            <div><dt>Commission listed</dt><dd>{usd(st.commissionCents, { sign: false })}</dd></div>
            <div><dt>Fees listed</dt><dd>{st.feeCents == null ? 'not stated (no fee columns)' : usd(st.feeCents, { sign: false })}</dd></div>
            {rec.excluded.length ? <div><dt>Left out</dt><dd>{plural(rec.excluded.length, 'row')} (backtest / playback)</dd></div> : null}
          </dl>
          <p className="cal-sub" data-testid="import-reported-meaning">{PROFIT_MEANING_TEXT[rec.profitMeaning]}</p>
          <CoverageNote rel={rel} account={save.account} testId="import-reported-also" />
          {read.warnings && read.warnings.length ? (
            <details className="lab-more"><summary>Warnings ({read.warnings.length})</summary>
              <ul>{read.warnings.slice(0, MAX_ROWS).map((w, i) => <li key={i}>{w.line != null ? <span className="sl-mono">line {w.line}: </span> : null}{w.message}</li>)}</ul>
            </details>
          ) : null}
          <details className="lab-more">
            <summary>The trades in this file ({trades.length})</summary>
            <ul className="cal-sub">{trades.slice(0, MAX_ROWS).map((t) => <li key={t.line}>{t.entryWall.replace('T', ' ')} {t.instrument.native}{t.instrument.known ? '' : ' (instrument not recognised)'} {t.side} {t.qty} @ {t.entryPrice} → {t.exitPrice}: {usd(t.profitCents)}</li>)}</ul>
            {trades.length > MAX_ROWS ? <p className="cal-sub">…and {trades.length - MAX_ROWS} more.</p> : null}
          </details>
          {admission.kind === 'duplicate' ? <p className="lab-notice lab-notice--info" role="status" data-testid="import-reported-dup">Already saved: {when(admission.with)} holds these same trades for {admission.with.account}. Nothing new to save.</p> : null}
          {admission.kind === 'other-account' ? <p className="lab-notice lab-notice--warn" role="status" data-testid="import-reported-dup">These trades are already saved as {admission.with.account}&apos;s reported trades. One report cannot belong to two accounts — check the account name above. Nothing was saved.</p> : null}
          {admission.kind === 'conflict' ? <p className="lab-notice lab-notice--warn" role="status" data-testid="import-reported-dup">{admission.with.account} already has a Trades report covering exactly this span ({when(admission.with)}) with different trades — a revised export. Reconcile first: remove the superseded report under Reported trades, then save this one. Nothing was saved.</p> : null}
          {admission.kind === 'overlap' ? <p className="lab-notice lab-notice--warn" role="status" data-testid="import-reported-dup">This report overlaps {admission.with.length === 1 ? 'a Trades report' : `${admission.with.length} Trades reports`} already saved for {save.account} ({admission.with.map(when).join('; ')}). Overlapping reports are never added twice. If this one replaces it, remove the earlier one under Reported trades first, then save. Nothing was saved.</p> : null}
          {save.readOnly ? <p className="cal-sub">This account history is archived, so it is read-only.</p> : null}
          {admission.kind === 'new' ? <p className="cal-sub">Will be saved as reported trades for {save.account}: kept apart from your reconstructed trades, with every figure exactly as the file states it.</p> : null}
          <div className="lab-actions">
            <button type="button" className="lab-btn lab-btn--primary" data-testid="import-reported-save-btn" disabled={!canSaveIt}
              onClick={async () => { setBusy(true); try { await save.onSave() } finally { setBusy(false) } }}>
              Save as {save.account}&apos;s reported trades
            </button>
          </div>
        </>
      )}
      <div className="lab-actions"><button type="button" className="lab-btn" onClick={onClose}>Close</button></div>
    </section>
  )
}

