// Coverage relationships between the three populations a trading history can hold for one account. PURE.
//
//   reconstructed trades   lots / round trips rebuilt from fills (Tradovate Performance, NinjaTrader Executions)
//   reported trades        NinjaTrader Trades reports (reportedTrades.js) — NinjaTrader's own matched trades
//   performance summaries  NinjaTrader Performance Summaries (platformSummary.js) — totals for a period
//
// When two of them describe the same account over overlapping dates, the relationship is NAMED ("also covered by …") and
// nothing more: no function here adds, subtracts or reconciles figures across populations, and nothing that derives
// trades, totals, Insights or the Journal reads these results. reportedTrades.coverageRelations answers the question for
// a Trades report; this module answers it for a summary, for an import of reconstructed trades, and per account.
//
// Times: reconstructed lots and reported trades carry instants (ms) and are compared as instants. A summary states its
// period as NinjaTrader display-zone WALL CLOCK with no zone ('YYYY-MM-DDTHH:MM'): a lot is compared with it in the zone
// its own import was read in (the zone the trader declared for that file); reported trades by their own wall clock.
// Both ends included, to the minute (the same conservative rule as summary admission).

const fmtCache = new Map()
function wallMinute(ms, timeZone) {
  const zone = timeZone || 'America/New_York'
  if (!fmtCache.has(zone)) {
    fmtCache.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }))
  }
  const p = Object.fromEntries(fmtCache.get(zone).formatToParts(new Date(ms)).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}T${String(+p.hour % 24).padStart(2, '0')}:${p.minute}`
}

const importsById = (state) => new Map(((state && state.imports) || []).map((i) => [i.importId, i]))
const lotsOf = (state, account) => Object.values((state && state.lots) || {}).filter((l) => l.accountLabel === account)
const summariesOf = (state, account) => ((state && state.platformSummaries) || []).filter((s) => s.account === account)
const reportedOf = (state, account) => ((state && state.reportedTrades) || []).filter((r) => r.account === account)
const lotOverlapsSummary = (lot, s, zone) => wallMinute(lot.entryMs, zone) <= s.period.end && s.period.start <= wallMinute(lot.exitMs, zone)
const reportedOverlapsMs = (r, from, to) => r.coverage.firstEntryMs <= to && from <= r.coverage.lastExitMs
const reportedOverlapsSummary = (r, s) => r.coverage.firstEntryWall.slice(0, 16) <= s.period.end && s.period.start <= r.coverage.lastExitWall.slice(0, 16)

// A Performance summary (saved or about to be saved: { account, period: { start, end } }) ->
//   { reconstructed: { count, files } | null, reported: [Trades report records] }
export function summaryCoverage(summary, state) {
  const byId = importsById(state)
  const lots = lotsOf(state, summary.account).filter((l) => {
    const imp = byId.get(l.source && l.source.importId)
    return lotOverlapsSummary(l, summary, imp && imp.timeZone)
  })
  const files = [...new Set(lots.map((l) => byId.get(l.source && l.source.importId)).filter(Boolean).map((i) => i.fileName))]
  const reported = reportedOf(state, summary.account).filter((r) => reportedOverlapsSummary(r, summary))
  return { reconstructed: lots.length ? { count: lots.length, files } : null, reported }
}

// One import of reconstructed trades (Tradovate Performance or NinjaTrader Executions), by its import id ->
//   { account, reported: [records], summaries: [records] } — what else covers that account over the dates of the fill
//   pairs this file brought (its own lots: every lot whose source is this import), or null when the import is unknown.
export function importCoverage(state, importId) {
  const imp = importsById(state).get(importId)
  if (!imp) return null
  const account = imp.accountLabel
  const lots = lotsOf(state, account).filter((l) => l.source && l.source.importId === importId)
  const span = lots.length ? { from: Math.min(...lots.map((l) => l.entryMs)), to: Math.max(...lots.map((l) => l.exitMs)) }
    : imp.firstMs != null && imp.lastMs != null ? { from: imp.firstMs, to: imp.lastMs } : null
  if (!span) return { account, reported: [], summaries: [] }
  const reported = reportedOf(state, account).filter((r) => reportedOverlapsMs(r, span.from, span.to))
  const fromWall = wallMinute(span.from, imp.timeZone), toWall = wallMinute(span.to, imp.timeZone)
  const summaries = summariesOf(state, account).filter((s) => fromWall <= s.period.end && s.period.start <= toWall)
  return { account, reported, summaries }
}

// Per account holding reconstructed trades: which saved Trades reports and Performance summaries cover any of its
// lots' dates -> [{ account, lots, reported: [records], summaries: [records] }] (accounts with nothing else omitted).
export function reconstructedCoverage(state) {
  const byId = importsById(state)
  const accounts = [...new Set(Object.values((state && state.lots) || {}).map((l) => l.accountLabel))].sort()
  const out = []
  for (const account of accounts) {
    const lots = lotsOf(state, account)
    const reported = reportedOf(state, account).filter((r) => lots.some((l) => reportedOverlapsMs(r, l.entryMs, l.exitMs)))
    const sums = summariesOf(state, account)
    let walls = null // each lot's wall-clock span, formatted once (only when the account has summaries)
    if (sums.length) {
      walls = lots.map((l) => {
        const imp = byId.get(l.source && l.source.importId)
        return [wallMinute(l.entryMs, imp && imp.timeZone), wallMinute(l.exitMs, imp && imp.timeZone)]
      })
    }
    const summaries = sums.filter((s) => walls.some(([from, to]) => from <= s.period.end && s.period.start <= to))
    if (reported.length || summaries.length) out.push({ account, lots: lots.length, reported, summaries })
  }
  return out
}
