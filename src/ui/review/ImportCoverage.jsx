// Import destinations and coverage relationships, in words (import/destinations.js, review/importCoverage.js).
//   DestinationLine            what saving this format does, and where (shown BEFORE saving)
//   SummaryCoverageNote        a Performance summary's "also covered by" (reconstructed trades, Trades reports)
//   ImportCoverageNote         an import of reconstructed trades: "also covered by" Trades reports / summaries
//   ReconstructedCoverageNotes per account in Review › Overview: the other populations covering the same dates
// Every note NAMES the relationship; nothing here (or anywhere) adds the populations together.
import { useMemo } from 'react'
import { plural } from './copy.js'
import { destinationLine } from '../../import/destinations.js'
import { summaryCoverage, importCoverage, reconstructedCoverage } from '../../review/importCoverage.js'

const NEVER = 'They describe the same activity from another source, so they are shown side by side and never added together.'
const reportedText = (list) => `${plural(list.length, 'saved NinjaTrader Trades report')} (${list.map((r) => r.fileName).join(', ')}) — under Reported trades`
const summaryText = (list) => `${plural(list.length, 'saved Performance summary', 'saved Performance summaries')} (${list.map((s) => `${s.period.startText} → ${s.period.endText}`).join('; ')}) — under Account performance`

export function DestinationLine({ formatId, account, testId = 'import-destination' }) {
  const text = destinationLine(formatId, account)
  if (!text) return null
  return <p className="cal-sub imp-destination" data-testid={testId}><b>Destination:</b> {text}</p>
}

export function SummaryCoverageNote({ summary, state, testId }) {
  if (!summary || !state) return null
  const rel = summaryCoverage(summary, state)
  if (!rel.reconstructed && !rel.reported.length) return null
  return (
    <p className="lab-notice lab-notice--info" data-testid={testId}>
      Also covered by{' '}
      {rel.reconstructed ? <>{plural(rel.reconstructed.count, 'reconstructed fill pair')} for {summary.account} from {rel.reconstructed.files.join(', ') || 'your imported CSVs'}</> : null}
      {rel.reconstructed && rel.reported.length ? ' and ' : null}
      {rel.reported.length ? reportedText(rel.reported) : null}. {NEVER}
    </p>
  )
}

export function ImportCoverageNote({ state, importId, testId = 'import-also' }) {
  const rel = importCoverage(state, importId)
  if (!rel || (!rel.reported.length && !rel.summaries.length)) return null
  return (
    <span className="lab-notice lab-notice--info lab-import-result__also" data-testid={testId}>
      Also covered for {rel.account} by{' '}
      {rel.reported.length ? reportedText(rel.reported) : null}
      {rel.reported.length && rel.summaries.length ? ' and ' : null}
      {rel.summaries.length ? summaryText(rel.summaries) : null}. {NEVER}
    </span>
  )
}

export function ReconstructedCoverageNotes({ state, testId = 'lab-also-covered' }) {
  const rows = useMemo(() => reconstructedCoverage(state), [state])
  if (!rows.length) return null
  return (
    <div className="lab-section" data-testid={testId}>
      {rows.map((r) => (
        <p key={r.account} className="lab-notice lab-notice--info">
          <b>{r.account}:</b> your reconstructed trades here are also covered by{' '}
          {r.reported.length ? reportedText(r.reported) : null}
          {r.reported.length && r.summaries.length ? ' and ' : null}
          {r.summaries.length ? summaryText(r.summaries) : null}. The figures above count reconstructed trades only. {NEVER}
        </p>
      ))}
    </div>
  )
}
