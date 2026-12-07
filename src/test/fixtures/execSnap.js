// Test helper: the execution snapshot (review/executionSnapshot.js, EXEC-1) of a SYNTHETIC history, built exactly the way
// the Lab builds it — the object Insights › Execution / Patterns / Dashboard read. Synthetic data only.
import { parsePerformanceCsv } from '../../review/performance.js'
import { emptyState, addImport, brokerSummariesOf, setDayFee, setFeeRates, setBrokerSummaries } from '../../review/store.js'
import { deriveLab } from '../../review/index.js'
import { sha256Hex } from '../../review/sha256.js'
import { journalCandidates } from '../../review/journalCandidates.js'
import { executionSnapshot, ownerFlatId } from '../../review/executionSnapshot.js'
import { V17_FILE_1, V17_FILE_2, V17_OTHER_FILE } from './v17Synthetic.js'

// files: [[csvText, fileName, accountLabel]]; dayFees: { 'YYYY-MM-DD': cents }
export function historyOf(files, { dayFees = {}, rates = [], summaries = [] } = {}) {
  let s = emptyState()
  for (const [t, n, a] of files) {
    const meta = { importId: sha256Hex(t), fileName: n, accountLabel: a, timeZone: 'America/New_York' }
    s = addImport(s, parsePerformanceCsv(t, meta), meta).state
  }
  for (const [day, cents] of Object.entries(dayFees)) s = setDayFee(s, day, cents)
  if (rates.length) s = setFeeRates(s, rates)
  if (summaries.length) s = setBrokerSummaries(s, summaries)
  return s
}

export function snapshotOf(files, { dayFees = {}, rates = [], summaries = [], flat = false, history = null } = {}) {
  const s = historyOf(files, { dayFees, rates, summaries })
  const lab = deriveLab(s)
  const j = journalCandidates(lab, { lotImports: s.lotImports, imports: s.imports })
  const ownerFlat = new Set(flat ? j.pending.map((c) => ownerFlatId(c.tripKey, c.check.key)) : [])
  return { state: s, lab, jcand: j, snap: executionSnapshot(lab, s, j, { summaries: brokerSummariesOf(s), ownerFlat, history }) }
}

export const V17_FILES = [[V17_FILE_1, 'jun-a.csv', 'Sim Eval 1'], [V17_FILE_2, 'jun-b.csv', 'Sim Eval 1'], [V17_OTHER_FILE, 'other.csv', 'Sim Eval 2']]
export const v17Snapshot = (opts) => snapshotOf(V17_FILES, opts)
export const acct = (snap, name) => snap.accounts.find((a) => a.account === name)
