// Import card for a NinjaTrader EXECUTIONS export: PREVIEWED first (review/executionPreview.js — a dry run of the save
// against the history as it is now), then saved only on the trader's "Save these trades". Cancel saves nothing.
// Changing the account or the time zone in the form above re-runs the preview (the parent recomputes `view`).
import { useId, useState } from 'react'
import { usd } from './format.js'
import { plural } from './copy.js'
import { DestinationLine, ImportCoverageNote } from './ImportCoverage.jsx'
import { PROVENANCE_LABEL } from '../../import/executionIdentity.js'

const MAX_ROWS = 25
const LEVELS = ['native-id', 'fingerprint', 'manual']
const HELD_TEXT = {
  conflict: 'Conflict: same execution ID, different values',
  'id-changed': 'Execution ID changed?',
  ambiguous: 'Ambiguous: identical fills, counts differ',
  partial: 'Export and history disagree',
}
const FILL_TEXT = { new: 'new', saved: 'already saved', linked: 'linked by you', conflict: 'conflict', 'id-changed': 'ID changed?', ambiguous: 'ambiguous' }
const lineList = (items, text) => (
  <ul>{items.slice(0, MAX_ROWS).map((x, i) => <li key={i}>{x.line != null ? <span className="sl-mono">line {x.line}: </span> : null}{text(x)}</li>)}
    {items.length > MAX_ROWS ? <li>…and {items.length - MAX_ROWS} more.</li> : null}</ul>
)

// fileName, platform ('NinjaTrader — Executions'), formatId, account, destination (history · label), timeZone,
// waiting (why the preview cannot run now, or null), blocked ({ message, errors } when the file cannot be saved under the
// current account / zone), view (previewExecutionImport result), readOnly, onSave (async), onCancel
// zoneConfirmed / onConfirmZone(on): the trader's explicit confirmation of a time zone that differs from this account's
// earlier NinjaTrader Executions imports (view.zoneHold holds the whole file until then; financial review M1)
export function ExecutionImportPreview({ fileName, platform, formatId, account, destination, timeZone, waiting = null, blocked = null, view = null, readOnly = false, onSave, onCancel, zoneConfirmed = false, onConfirmZone }) {
  const [busy, setBusy] = useState(false)
  const offId = useId()
  const held = Boolean(view && view.zoneHold)
  const full = Boolean(view && !view.identical && !held)
  const canSaveIt = Boolean(full && !waiting && !blocked && !readOnly && !busy)
  let status
  if (waiting) status = waiting
  else if (blocked) status = `${blocked.message} Nothing has been saved.`
  else if (!view) status = 'Reading the file…'
  else if (held) status = `Held — ${fileName} cannot be saved yet: ${view.zoneHold.message}.`
  else if (view.identical) status = `This file is already saved (as ${view.savedAs.fileName} for ${view.savedAs.accountLabel}) — nothing to add. Nothing will change.`
  else if (view.nothingNew) status = `Already saved, nothing to add: every round trip in ${fileName} is already in this history. Saving only records this export as another source for the same fills (no trade is added or counted twice).`
  else status = `Preview — nothing has been saved yet. Saving would add ${plural(view.roundTrips.added, 'round trip')} (${plural(view.lots.added, 'matched lot')})${view.roundTrips.held ? ` and hold ${plural(view.roundTrips.held, 'round trip')} for your decision` : ''}.`
  return (
    <section className="lab-section imp-preview imp-summary imp-exec" aria-labelledby="imp-exec-h" data-testid="import-exec-preview">
      <h4 id="imp-exec-h" tabIndex={-1}>Check before saving: {fileName}</h4>
      <p className="lab-notice lab-notice--info" role="status" data-testid="import-exec-status">{status}</p>
      <dl className="imp-facts" data-testid="import-exec-facts">
        <div><dt>Platform and report</dt><dd>{platform}</dd></div>
        <div><dt>Account (you chose it above)</dt><dd data-testid="import-exec-account">{destination || account || 'not chosen yet'}</dd></div>
        <div><dt>Times read as</dt><dd data-testid="import-exec-zone">{timeZone} (NinjaTrader writes no zone: change it above if it differs)</dd></div>
        {full ? (
          <>
            <div><dt>Executions read</dt><dd>{view.executions} (of {plural(view.rowCount, 'row')})</dd></div>
            <div><dt>Round trips that would be added</dt><dd data-testid="import-exec-added">{view.roundTrips.added} ({plural(view.lots.added, 'matched lot')})</dd></div>
            <div><dt>Already saved (not added again)</dt><dd data-testid="import-exec-saved">{plural(view.fills.saved, 'fill')} · {plural(view.lots.alreadySaved, 'lot')}</dd></div>
            <div><dt>Held for your decision</dt><dd data-testid="import-exec-held-count">{view.roundTrips.held ? `${plural(view.roundTrips.held, 'round trip')} (${plural(view.fills.held, 'fill')})` : 'none'}</dd></div>
            <div><dt>Left out of pairing</dt><dd>{view.excluded.length ? plural(view.excluded.length, 'row') : 'none'}</dd></div>
            <div><dt>Gross for {account}</dt><dd data-testid="import-exec-gross">{usd(view.gross.before)} → {usd(view.gross.after)}</dd></div>
            <div><dt>Identity of the lots from this file</dt><dd data-testid="import-exec-provenance">{LEVELS.filter((k) => view.provenance[k]).map((k) => `${view.provenance[k]} ${PROVENANCE_LABEL[k]}`).join(' · ') || 'none'} <span className="cal-sub">(from the export itself — not broker-verified)</span></dd></div>
          </>
        ) : null}
      </dl>
      {!waiting && !blocked && (held || (full && view.zoneConfirmed)) && onConfirmZone ? (
        <div className="lab-problems lab-problems--warn" data-testid="import-exec-zone-hold">
          {held ? <p>Earlier NinjaTrader exports for {account}: {view.zoneHold.earlier.map((e) => `${e.fileName} (${e.timeZone})`).join(', ')}. Change the time zone above to read this file the same way, or confirm below.</p> : null}
          <label><input type="checkbox" data-testid="import-exec-zone-confirm" checked={zoneConfirmed} onChange={(e) => onConfirmZone(e.target.checked)} /> This export&apos;s times really are {timeZone}, unlike the earlier exports for this account (recorded with the import)</label>
        </div>
      ) : null}
      {!waiting && !blocked && full ? (
        <>
          <DestinationLine formatId={formatId} account={destination || account} testId="import-exec-destination" />
          {view.tzClash ? <p className="lab-notice lab-notice--warn" data-testid="import-exec-tz">An earlier file for {account} ({view.tzClash.fileName}) was read as {view.tzClash.timeZone}; this one would be read as {timeZone}. Check the time zone above.</p> : null}
          {view.held.length ? (
            <div className="lab-problems lab-problems--warn" data-testid="import-exec-held">
              <b>Would be held, not added ({plural(view.held.length, 'round trip')})</b>
              <p className="cal-sub">These fills do not agree with what is already saved. After saving they wait under <b>Held executions</b> for your answer; nothing else in the file is held, and saved fills are never replaced.</p>
              <ul>
                {view.held.map((s) => (
                  <li key={s.key}><b>{HELD_TEXT[s.status] || s.status}</b> — {s.symbol}: {s.reason}.
                    <ul>{s.fills.map((f) => <li key={f.fillId}><span className="sl-mono">line {f.line}: {f.nativeId}</span> — {FILL_TEXT[f.status] || f.status}</li>)}</ul>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {view.conflicts.length ? (
            <div className="lab-problems lab-problems--error" data-testid="import-exec-conflicts"><b>Would conflict ({view.conflicts.length})</b>{lineList(view.conflicts, (c) => c.reason)}</div>
          ) : null}
          {view.excluded.length ? (
            <details className="lab-more" data-testid="import-exec-excluded"><summary>Rows left out, and why ({view.excluded.length})</summary>{lineList(view.excluded, (x) => x.reason)}</details>
          ) : null}
          {view.warnings.length ? (
            <details className="lab-more"><summary>Warnings ({view.warnings.length})</summary>{lineList(view.warnings, (w) => w.message)}</details>
          ) : null}
          <div className="imp-exec__also"><ImportCoverageNote state={view.next} importId={view.next.imports.at(-1).importId} testId="import-exec-also" /></div>
        </>
      ) : null}
      {blocked && blocked.errors && blocked.errors.length ? <div className="lab-problems lab-problems--error"><b>Problems ({blocked.errors.length})</b>{lineList(blocked.errors, (e) => e.message)}</div> : null}
      {readOnly ? <p className="cal-sub" id={offId}>This account history is archived, so it is read-only: nothing can be saved to it.</p> : null}
      <div className="lab-actions">
        {view && !view.identical ? (
          <button type="button" className="lab-btn lab-btn--primary" data-testid="import-exec-save" disabled={!canSaveIt} aria-describedby={readOnly ? offId : undefined}
            onClick={async () => { setBusy(true); try { await onSave() } finally { setBusy(false) } }}>
            {busy ? 'Saving…' : 'Save these trades'}
          </button>
        ) : null}
        <button type="button" className="lab-btn" data-testid="import-exec-cancel" onClick={onCancel}>{view && view.identical ? 'Close' : 'Cancel'}</button>
      </div>
    </section>
  )
}
