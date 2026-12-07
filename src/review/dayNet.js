// ONE rule for a trading day's net P&L, wherever a day is shown (2026-11-13 acceptance: Today, Journal › CSV trades,
// Execution and the Dashboard disagreed — only Today read the fee selector's estimates and per-day broker summaries). PURE.
//
// d:   a snapshot day row { netCents, feesCents, feeWithheld } (fees the owner TYPED for the day, or null)
// fee: the fee selector's day (review/feeView.js feeLedger day) or null
// netBasis: the account's net basis ('broker-summary' = the summary covers a whole range)
// -> { kind, netCents, feesCents, why }
//   kind 'net'        typed fees: net = gross − fees
//   kind 'estimated'  fees estimated from the owner's own fee rate (labelled an estimate)
//   kind 'summary-day' a broker summary for exactly this day (user-supplied)
//   kind 'period'     a broker summary covers this day inside a longer period: never split to a day
//   kind 'unknown'    no fee source — never $0 (why: 'withheld' | 'summary-range' | 'no-fee')
export function dayNetState(d, fee = null, netBasis = null) {
  if (d && d.netCents != null) return { kind: 'net', netCents: d.netCents, feesCents: d.feesCents ?? null, why: null }
  if (fee && fee.provenance === 'estimated' && fee.estimatedNetCents != null) return { kind: 'estimated', netCents: fee.estimatedNetCents, feesCents: fee.feesCents ?? null, why: null }
  if (fee && fee.provenance === 'actual-period' && fee.summaryDayNetCents != null) return { kind: 'summary-day', netCents: fee.summaryDayNetCents, feesCents: fee.summaryDayFeesCents ?? null, why: null }
  if (fee && fee.provenance === 'actual-period') return { kind: 'period', netCents: null, feesCents: null, why: null }
  return { kind: 'unknown', netCents: null, feesCents: null, why: d && d.feeWithheld ? 'withheld' : netBasis === 'broker-summary' ? 'summary-range' : 'no-fee' }
}

export const UNKNOWN_WHY = {
  withheld: 'the fee typed for this date also covers another account',
  'summary-range': 'fees come from your broker summary — whole range, not per day',
  'no-fee': 'no fee for this day yet',
}
