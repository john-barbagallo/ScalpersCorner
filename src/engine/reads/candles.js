// Candle-read predicates (Appendix A). PURE — no framework. Mirrored EXACTLY in
// tradovate/ccReadsT2B-signals.js — keep in sync (guardrail 1). Unit-tested.
//
// resumptionCandle — the S2/S3 entry TRIGGER: a bar that resumes the trend after a
// pullback, converting a condition ZONE into an ACTION bar. A bar is a resumption for
// direction `dir` iff ALL of:
//   1. close in the trend-direction `closePct`% of the bar's range (long: close >=
//      high - closePct%·range; short: mirror) — the bar closed strong in `dir`.
//   2. range >= `rangeAtrMin` × ATR — no doji triggers.
//   3. close beyond the prior bar's counter-extreme (long: close > prevHigh; short:
//      close < prevLow) — the simple, codable form of "beyond the pullback's extreme".
//   4. per-bar delta agrees with `dir` (long: barDelta > 0) when `deltaAgree` is on.

export function resumptionCandle(dir, close, high, low, prevHigh, prevLow, atr, barDelta, opts = {}) {
  const closePct = opts.closePct != null ? opts.closePct : 30
  const rangeAtrMin = opts.rangeAtrMin != null ? opts.rangeAtrMin : 0.5
  const deltaAgree = opts.deltaAgree != null ? opts.deltaAgree : 1
  const range = high - low
  if (!(range > 0)) return false
  const closeOk = dir === 'long'
    ? close >= high - (closePct / 100) * range
    : close <= low + (closePct / 100) * range
  const rangeOk = atr > 0 ? range >= rangeAtrMin * atr : range > 0
  const beyondOk = dir === 'long' ? close > prevHigh : close < prevLow
  const deltaOk = !deltaAgree ? true : (dir === 'long' ? barDelta > 0 : barDelta < 0)
  return !!(closeOk && rangeOk && beyondOk && deltaOk)
}

// failedAuctionTrigger — the S4 (fade) TRIGGER. A bar that REJECTS a structure `level`,
// confirming the failed auction, in the fade direction `dir`. Either form fires:
//   ACCEPTANCE-FAILED — the bar pokes BEYOND the level but closes back on the origin side
//     (short: high>level & close<level; long: low<level & close>level).
//   RECLAIMED-INSIDE — price was beyond the level last bar, closes back through it this bar
//     (short: prevClose>=level & close<level; long: prevClose<=level & close>level).
// SIMPLE CODEABLE FORM — flagged for the owner's confirmation (as resumptionCandle was).
export function failedAuctionTrigger(dir, high, low, close, prevClose, level) {
  if (level == null || isNaN(level)) return false
  if (dir === 'short') {
    const acceptanceFailed = high > level && close < level
    const reclaimedInside = prevClose != null && prevClose >= level && close < level
    return !!(acceptanceFailed || reclaimedInside)
  }
  if (dir === 'long') {
    const acceptanceFailed = low < level && close > level
    const reclaimedInside = prevClose != null && prevClose <= level && close > level
    return !!(acceptanceFailed || reclaimedInside)
  }
  return false
}

// retestHeld — the S1 middle step (01-GO appendix). After an opening-range BREAK, price
// returns to within `tolTicks` of the broken level, the retest bar's ADVERSE extreme
// penetrates <= tolTicks past it, AND the bar closes back on the break side. A close beyond
// the level (wrong side) is a disqualifier (handled by the caller clearing the break state).
//   long break  (level = OR high): adverse = low;  low in [level-tol, level+tol], close > level
//   short break (level = OR low):  adverse = high; high in [level-tol, level+tol], close < level
export function retestHeld(dir, high, low, close, level, tolTicks, tickSize) {
  if (level == null || isNaN(level)) return false
  const tick = tickSize > 0 ? tickSize : 0.25
  const tol = (tolTicks > 0 ? tolTicks : 0) * tick
  if (dir === 'long') {
    return low <= level + tol && low >= level - tol && close > level
  }
  if (dir === 'short') {
    return high >= level - tol && high <= level + tol && close < level
  }
  return false
}

export default resumptionCandle
