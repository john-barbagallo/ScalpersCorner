// Commission calibration constants. Kept apart from ./config.js, which is frozen at the accepted base. Nothing here can
// reach goNoGo, the gates or sizing: fee estimates are an analytical overlay (review/feeView.js).
import { ROOTS, instrumentOf } from '../instruments/registry.js'

// How far a broker gross typed by the owner may sit from the CSV's gross and still be the same data set.
// 50 cents covers a figure typed to the whole dollar. It is below the smallest non-zero amount one trade can move the gross
// (one MES tick = $1.25), so a difference this small is rounding. Anything larger is refused. Gross alone cannot see a missing
// break-even trade or two that cancel out: that is what the optional row count is for, and the workflow says so.
export const GROSS_MATCH_TOLERANCE_CENTS = 50
// Universal futures (2026-11-17): the rounding allowance must stay BELOW one tick of every instrument in the evidence, or a
// missing one-tick trade would pass as rounding. MYM and M2K ticks are worth $0.50 (registry), so with them in the dates
// the allowance is 49 cents; ES / MES (tick $12.50 / $1.25) keep 50 cents exactly as before.
export function grossToleranceCents(roots) {
  let t = GROSS_MATCH_TOLERANCE_CENTS
  for (const r of roots || []) { const i = instrumentOf(r); if (i) t = Math.min(t, i.tickValueCents - 1) }
  return Math.max(0, t)
}

// Below this many contract round trips a rate is allowed but carries a caution: one rounded dollar in the fee total moves
// it by more than a few cents per contract. Same sample line as the Lab's other "building" figures.
export const SMALL_VOLUME_CONTRACTS = 20

export const MAX_FEE_RATES = 200
// A rate outside these bounds cannot be a real fee per contract round trip: below one cent every small day would read an estimated
// $0, which is what the zero-fee refusal exists to prevent; above $1,000 a restored or mistyped rate could overflow exact cents.
export const MIN_RATE_CENTS = 1
export const MAX_RATE_CENTS = 100000
export const FEE_ROOTS = ROOTS // the instruments the CSV import accepts (the instrument registry)
export const FEE_VIEW_VERSION = 'FEE-1'
