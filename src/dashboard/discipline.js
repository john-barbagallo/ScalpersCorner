// V2.0 Dashboard — the discipline card: the owner's V1.9 self-assessments (Followed / Not followed / Couldn't assess) for
// the range and the label, through the V1.9 selectors (discipline/select.js). SELF-REPORTED, kept apart from every
// financial figure: no row here carries money, and nothing here reads the execution snapshot. A commitment made for all
// labels (account null) counts for every label. Pure, no React.
import { assessmentRows, adherence, SHARE_MIN_ASSESSED } from '../discipline/select.js'
import { inRange } from './range.js'

const EMPTY = { empty: true, rows: [], counts: adherence([]), months: [], shareMin: SHARE_MIN_ASSESSED }

export function disciplineSummary(discipline, bounds, account = null) {
  if (!discipline || !discipline.assessments || !discipline.commitments) return EMPTY
  const rows = assessmentRows(discipline)
    .filter((r) => inRange(r.day, bounds) && (account == null || r.account == null || r.account === account))
    .map((r) => ({ id: r.id, day: r.day, answer: r.answer, note: r.note, text: r.text, commitmentId: r.commitmentId, account: r.account, status: r.status }))
  if (!rows.length) return EMPTY
  const counts = adherence(rows)
  const months = [...counts.byMonth].sort((x, y) => (x.month < y.month ? -1 : 1)).map((m) => ({ ...m, n: m.followed + m.notFollowed + m.na }))
  return { empty: false, rows, counts, months, shareMin: SHARE_MIN_ASSESSED }
}
