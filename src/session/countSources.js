// Session Check · ONE count-resolution model for a trade date (2026-11-13, CSV-assisted counts). PURE.
//
// It names every source of a trade / losing-trade count and what each one can and cannot prove. It never decides a gate:
// the engine and session/check.js read the counts exactly as before (self-report through the limit latch, or a verified
// broker count). This module only adds:
//   * integrity — impossible counts (losing > trades, not a whole number) are surfaced as NEEDING RECONCILIATION,
//     never accepted quietly, never erased, never "fixed" by the app;
//   * the CSV offer — what the imported Performance CSV for THIS trade date supports, and whether the trader may adopt it
//     with one tap. An offer only ever FILLS a missing count or RAISES one: a CSV never lowers a count, never clears a
//     limit and is never proof that no other trade happened (it holds only what was uploaded, up to the export time, for
//     the account labels imported).
//
// Sources, by definition (they are NOT the same unit):
//   csv round trips    flat-to-flat round trips rebuilt from the uploaded fills (labDayCounts), per account label. Not the
//                      broker's or the evaluation firm's own trade counter, not orders, not fills, not contract sides.
//   csv gross losers   round trips below 0 BEFORE commission. Fees are known per day at best, never per trade, so the
//                      after-fee losing count is AT LEAST this many — a break-even or small winner can lose after fees.
//   broker             verified per account and contract only when the broker is connected (import is OFF in production).
//   self               what the trader typed or confirmed for this trade date (expires at the 18:00 ET roll).
//   latch              the counts at the moment a limit was reached — a floor for the rest of the trade date.

const whole = (v) => (v == null || v === '' ? null : Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : NaN)

// trades / losses as the gate reads them (after the latch floor). -> { valid, problem }
//   problem: null | 'not-whole' | 'losses-exceed-trades' | 'incomplete' (one count known, the other not)
export function countIntegrity({ trades, losses }) {
  const t = whole(trades), l = whole(losses)
  if (Number.isNaN(t) || Number.isNaN(l)) return { valid: false, problem: 'not-whole' }
  if (t == null && l == null) return { valid: true, problem: null }
  if (t == null || l == null) return { valid: true, problem: 'incomplete' }
  if (l > t) return { valid: false, problem: 'losses-exceed-trades' }
  return { valid: true, problem: null }
}

// The CSV's day row (labBridge day counts for this trade date) -> what it supports, or null when there is none.
// self: the counts in force { trades, losses } (latch floor applied) · typed: what the trader's own entry says (no floor)
// windowOpen: the SW-3 window is open now (or still ahead today) — a CSV is then an export of the session SO FAR
// Review V2: the offer still asks the trader something (fill / raise a count, confirm losing trades) — display only
export function csvCountsOpen(o) {
  if (!o) return false
  return o.tradesAction === 'adopt' || o.tradesAction === 'raise' || ['confirm', 'raise', 'after-trades'].includes(o.lossesAction)
}
export function csvCountOffer({ csv, self = {}, windowOpen = false }) {
  if (!csv || !Number.isInteger(csv.trades)) return null
  const provisional = Number.isInteger(csv.provisional) ? csv.provisional : 0
  // a position still open at the end of the file is a trade taken (Step 4's own definition: "plus any open positions")
  const tradesSeen = csv.trades + provisional
  if (tradesSeen === 0) return null
  const losersGross = Number.isInteger(csv.losersGross) ? csv.losersGross : null
  const accounts = csv.byAccount ? Object.entries(csv.byAccount).map(([label, n]) => ({ label, trips: n })) : []
  const coverage = csv.unproven == null ? 'unknown' : csv.unproven === 0 && provisional === 0 ? 'complete' : 'partial'
  const feeState = csv.fee && csv.fee.state ? csv.fee.state : csv.feesEntered === 1 ? 'supplied' : 'unknown'
  const t = whole(self.trades), l = whole(self.losses)
  const tKnown = t != null && !Number.isNaN(t), lKnown = l != null && !Number.isNaN(l)
  // trades: fill a missing count, or raise a lower one; never lower
  const tradesAction = !tKnown ? 'adopt' : t < tradesSeen ? 'raise' : t === tradesSeen ? 'matches' : 'fewer'
  // losses: the CSV proves AT LEAST losersGross after fees; adopting needs the trader's confirmation that it IS the
  // after-fee count. Never offered above the trades the count would then have (losing <= trades).
  const tradesAfter = Math.max(tKnown ? t : 0, tradesSeen)
  let lossesAction = null
  if (losersGross != null) {
    if (losersGross > tradesAfter) lossesAction = null
    // a losing count needs the trades taken first (losing <= trades): unknown trades, or fewer trades recorded than the
    // losses offered (raise the trades first) — never a button the app would refuse (re-review M)
    else if (!tKnown || losersGross > t) lossesAction = 'after-trades'
    else if (!lKnown) lossesAction = 'confirm'
    else if (l < losersGross) lossesAction = 'raise'
    else lossesAction = l === losersGross ? 'matches' : 'more-recorded'
  }
  return {
    trips: csv.trades,
    provisional,
    tradesSeen,
    losersGross,
    breakEvenGross: Number.isInteger(csv.breakEvenGross) ? csv.breakEvenGross : null,
    grossCents: Number.isSafeInteger(csv.grossCents) ? csv.grossCents : null,
    accounts,
    accountCount: Number.isInteger(csv.accounts) ? csv.accounts : accounts.length,
    coverage,
    unproven: Number.isInteger(csv.unproven) ? csv.unproven : null,
    ownerConfirmed: Number.isInteger(csv.ownerConfirmed) ? csv.ownerConfirmed : 0,
    feeState,
    // the export is a snapshot: while the session can still trade, later trades are not in it
    snapshot: Boolean(windowOpen),
    tradesAction,
    lossesAction,
    // what a one-tap adoption would write (null = nothing to adopt)
    adoptTrades: tradesAction === 'adopt' || tradesAction === 'raise' ? tradesSeen : null,
    adoptLosses: lossesAction === 'confirm' || lossesAction === 'raise' ? losersGross : null,
  }
}
