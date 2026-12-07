// EXECUTION INTELLIGENCE V1 — REALIZED R against the trader's PLANNED initial risk. PURE.
//
// R exists only with a valid denominator: the plan's BASELINE (what was planned; changed only by an audited correction)
//   planned initial gross risk = stop distance (ticks) × tick value × INTENDED contracts      (tradePlan.plannedRisk)
//   gross R      = the trade's realized gross P&L / planned initial gross risk
//   after-fee R  = (gross − the fees of THIS trade) / planned risk — only from a per-contract rate the trader approved for
//                  that account, contract and day (review/feeRates.js), labelled "after estimated fees". A fee typed for a
//                  whole day is never divided among trades: then fees are "not attributable to this trade".
// A loss is NOT the risk the position carried: R is realized result over PLANNED risk, nothing else.
//
// status (one, in this order):
//   'no-plan'        no plan attached                          -> no R
//   'mismatch'       the plan's contract or direction is not the trade's -> no R (the attachment is wrong)
//   'incomplete'     the trade is provisional (its fill order could not be proven) -> no R
//   + edge           the first / last trade of a contract in the imported data (reconstruct.js atExportEdge): R is
//                    computed, with the caution that a position open at the export start / end may be cut
//   'no-risk'        the plan has no valid stop / quantity     -> no R
//   'ok'             R computed; basis: 'planned-entry' (a price stop measured from the plan's entry, or a distance stop)
//                    | 'actual-entry' (a price stop with no single planned entry: measured from the actual average entry)
//   + retrospective: the plan was recorded after the trade — R is an estimate and says so

import { plannedRisk, singleEntry } from './tradePlan.js'
import { symbolRoot } from '../review/performance.js'
import { applicableRate, estimateFeeCents } from '../review/feeRates.js'

// rateUsable(rate) -> bool: the rate's evidence still stands (review/feeRates.js rateEvidenceStatus); default: usable
export function realizedR(trip, plan, { feeRates = [], incomplete = false, rateUsable = () => true } = {}) {
  if (!plan) return { status: 'no-plan' }
  const root = symbolRoot(trip.symbol)
  if (root !== plan.root || trip.direction !== plan.direction) return { status: 'mismatch', why: root !== plan.root ? `the plan is for ${plan.root}, the trade is ${root}` : `the plan is ${plan.direction}, the trade is ${trip.direction}` }
  // a plan naming its exact contract month is that contract only (roll week: ESZ6 is not ESH7)
  if (plan.contract && plan.contract.toUpperCase() !== String(trip.symbol).toUpperCase()) return { status: 'mismatch', why: `the plan is for ${plan.contract}, the trade is ${trip.symbol}` }
  if (incomplete || trip.provisional) return { status: 'incomplete' }
  const b = plan.baseline
  let basis = 'planned-entry'
  let r = plannedRisk(plan.root, b, plan.direction)
  if (!r.ok && r.reason === 'needs-entry' && singleEntry(b.entry) == null) {
    // financial review M2: the INITIAL risk is from the first entry fill (on the tick grid), never the average with adds
    const first = trip.legs.find((l) => (l.side === 'buy') === (trip.direction === 'long'))
    r = plannedRisk(plan.root, b, plan.direction, first.priceTicks * trip.tick)
    basis = 'actual-entry'
  }
  if (!r.ok || !(r.riskCents > 0)) return { status: 'no-risk', why: r.reason === 'needs-entry' ? 'a stop price needs an entry to measure from' : r.reason }
  const grossR = trip.grossCents / r.riskCents
  // after-fee: this trade's contracts × the approved rate for its account, contract and closing day — the same count the
  // rate was calibrated on (feeRates.contractVolume: a trip's quantity, i.e. a round turn per contract)
  const found = applicableRate(feeRates, trip.accountLabel, root, trip.tradingDay)
  const rate = found && rateUsable(found) ? found : null
  let afterFee = { state: 'unavailable', why: found ? 'the approved fee rate no longer matches its evidence (see Fees & evidence)' : 'no approved per-contract fee rate for this account and contract' }
  if (rate) {
    const fee = estimateFeeCents(trip.qty, rate)
    if (fee != null) afterFee = { state: 'estimated', feeCents: fee, netCents: trip.grossCents - fee, r: (trip.grossCents - fee) / r.riskCents }
  }
  return {
    status: 'ok', basis, retrospective: plan.method === 'retrospective', edge: Boolean(trip.atExportEdge),
    riskCents: r.riskCents, stopPts: r.stopPts, grossCents: trip.grossCents, grossR, afterFee,
    oversize: trip.maxPosition > b.qty ? { intended: b.qty, peak: trip.maxPosition } : null,
    undersize: trip.maxPosition < b.qty ? { intended: b.qty, peak: trip.maxPosition } : null,
    overBudget: plan.budgetCents != null && r.riskCents > plan.budgetCents ? { budgetCents: plan.budgetCents, riskCents: r.riskCents } : null,
  }
}

export const R_LABEL = Object.freeze({
  'no-plan': 'Unknown initial risk — no plan attached',
  mismatch: 'Plan does not match this trade',
  incomplete: 'Incomplete position — no R',
  'no-risk': 'Unknown initial risk — the plan has no usable stop',
})
