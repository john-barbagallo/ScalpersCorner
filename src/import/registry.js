// V2.3 MULTI-PLATFORM IMPORT — the adapter registry and report detection. PURE.
//
// Detection reads ONLY the header row. A report is recognised when every column an adapter requires is present
// (order-insensitive, exact names). Two adapters that both match = ambiguous: the user picks, never the app.
// Nothing is detected from file names, row content or row order.

import { parseCsv } from '../review/csv.js'
import { ADAPTER_STATUS } from './canonical.js'
import { tradovatePerformance } from './adapters/tradovatePerformance.js'
import { ninjatraderTrades } from './adapters/ninjatraderTrades.js'
import { ninjatraderExecutions } from './adapters/ninjatraderExecutions.js'
import { topstepxTrades } from './adapters/topstepxTrades.js'
import { isNinjaTraderSummary, readNinjaTraderSummary } from './ntSummary.js'

// Order = display order. Only adapters with a parser live here; research-only reports live in directory.js.
const ADAPTERS = [tradovatePerformance, ninjatraderTrades, ninjatraderExecutions, topstepxTrades]

export const adapters = () => ADAPTERS.slice()
export const adapterById = (id) => ADAPTERS.find((a) => a.id === id) || null
// saveable: validated against a real export, or saved with per-fill identity provenance (NinjaTrader Executions)
export const canSave = (adapter) => Boolean(adapter) && (adapter.status === ADAPTER_STATUS.VALIDATED || adapter.status === ADAPTER_STATUS.SUPPORTED_WITH_PROVENANCE)

// Register an adapter (module load time only; tests use it to prove detection rules).
export function registerAdapter(a) {
  for (const k of ['id', 'platform', 'platformLabel', 'reportType', 'reportLabel', 'status', 'evidence', 'pnlMeaning', 'requiredColumns', 'parse']) {
    if (a[k] == null) throw new Error(`adapter ${a.id || '?'}: missing ${k}`)
  }
  if (ADAPTERS.some((x) => x.id === a.id)) throw new Error(`adapter ${a.id} already registered`)
  ADAPTERS.push(a)
  return () => { const i = ADAPTERS.indexOf(a); if (i >= 0) ADAPTERS.splice(i, 1) }
}

// header fields -> [{ adapter, missing, extra }] sorted best first
function scoreHeader(fields) {
  const cols = fields.map((h) => String(h).trim())
  return ADAPTERS.map((adapter) => ({
    adapter,
    missing: adapter.requiredColumns.filter((c) => !cols.includes(c)),
    extra: cols.filter((c) => !adapter.requiredColumns.includes(c)),
  })).sort((a, b) => a.missing.length - b.missing.length)
}

// text -> { kind: 'detected', adapter, extra }
//       | { kind: 'ambiguous', candidates: [adapter] }       (two or more match: the user chooses)
//       | { kind: 'summary', summary }   a NinjaTrader Performance SUMMARY (totals only): recognised, never imported
//       | { kind: 'unknown', closest: { adapter, missing } | null, header: [string] }
//       | { kind: 'unreadable', message }
export function detectReport(text) {
  const csv = parseCsv(text)
  if (csv.error) return { kind: 'unreadable', message: `not a readable CSV (line ${csv.error.line}: ${csv.error.message})` }
  if (!csv.records.length) return { kind: 'unreadable', message: 'the file is empty' }
  // a statistics grid is named for what it is before any trade-report column check (it is not a malformed trade file)
  if (isNinjaTraderSummary(csv.records)) return { kind: 'summary', summary: readNinjaTraderSummary(text) }
  const header = csv.records[0].fields
  const dup = header.map((h) => String(h).trim()).find((c, i, all) => all.indexOf(c) !== i)
  if (dup) return { kind: 'unreadable', message: `the header repeats the column "${dup}"` }
  const scored = scoreHeader(header)
  const full = scored.filter((s) => !s.missing.length)
  if (full.length > 1) return { kind: 'ambiguous', candidates: full.map((s) => s.adapter) }
  if (full.length === 1) return { kind: 'detected', adapter: full[0].adapter, extra: full[0].extra }
  const best = scored[0]
  // "closest" only when it shares most of its columns: otherwise naming a platform would mislead
  const closest = best && best.missing.length <= Math.floor(best.adapter.requiredColumns.length / 3) ? { adapter: best.adapter, missing: best.missing } : null
  return { kind: 'unknown', closest, header: header.map((h) => String(h).trim()) }
}
