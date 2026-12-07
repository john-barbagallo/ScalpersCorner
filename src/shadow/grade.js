// R5 Shadow Ledger — grading math. PURE, no React, no Firestore. Frozen per docs/SHADOW_LEDGER_LAW.md.
//
// A "call" defines 1R by its stop: risk = |entry - stop| (points). R is signed by direction.
// MES cost model (frozen): $1.24/side commission + 1 tick (0.25 pt) slippage/side. MES = $5/point.
//   round-trip cost = 2*1.24/5 (commission, pts) + 2*0.25 (slippage, pts) = 0.496 + 0.5 = 0.996 pt.
//   costR = 0.996 / risk(points). Every graded R is NET of this.
// Worst-case rule: a call with no exit grades AT ITS STOP (-1R gross) — abandoned calls still grade.

export const MES = { pointValue: 5, tickSize: 0.25, commissionPerSide: 1.24 }

// round-trip cost in POINTS (commission converted via $/point + per-side tick slippage)
export function roundTripCostPoints() {
  return (2 * MES.commissionPerSide) / MES.pointValue + 2 * MES.tickSize // 0.996
}

// cost as a fraction of 1R, given the call's entry/stop
export function costInR(entry, stop) {
  const risk = Math.abs(Number(entry) - Number(stop))
  return risk > 0 ? roundTripCostPoints() / risk : 0
}

// gross R for an exit at `exit` (long: +1 if exit>entry; short: sign flips)
export function grossR(direction, entry, stop, exit) {
  const risk = Math.abs(Number(entry) - Number(stop))
  if (!(risk > 0)) return 0
  const sign = direction === 'short' ? -1 : 1
  return (sign * (Number(exit) - Number(entry))) / risk
}

// A call's stop must be on the correct side of entry to define a real 1R.
export function callIsValid(call) {
  const entry = Number(call?.entry)
  const stop = Number(call?.stop)
  if (!isFinite(entry) || !isFinite(stop) || entry === stop) return false
  if (call?.direction === 'short') return stop > entry // short: stop above entry
  return stop < entry // long (default): stop below entry
}

// Grade one call. `exit` null/undefined => abandoned => worst-case exit at the stop (-1R gross).
// Returns { valid, abandoned, risk, grossR, costR, netR }.
export function gradeCall(call) {
  const valid = callIsValid(call)
  const entry = Number(call?.entry)
  const stop = Number(call?.stop)
  const risk = Math.abs(entry - stop)
  const abandoned = call?.exit == null || call?.exit === ''
  const effExit = abandoned ? stop : Number(call.exit) // worst-case rule
  if (!valid) return { valid: false, abandoned, risk, grossR: 0, costR: 0, netR: 0 }
  const g = grossR(call.direction, entry, stop, effExit)
  const c = costInR(entry, stop)
  return { valid: true, abandoned, risk, grossR: g, costR: c, netR: g - c }
}

// Advisory bar-verification: flag an exit price that falls outside the day's [low, high].
// Never blocks or alters a grade — a prompt for the trader's own honesty (LAW rule 4).
// dayRange = { low, high } or null (no owned bar data for that day).
export function flagExit(call, dayRange) {
  if (!dayRange || call?.exit == null || call?.exit === '') return null
  const x = Number(call.exit)
  const lo = Number(dayRange.low)
  const hi = Number(dayRange.high)
  if (!isFinite(x) || !isFinite(lo) || !isFinite(hi)) return null
  if (x < lo || x > hi) return { flagged: true, reason: `exit ${x} outside day range ${lo}..${hi}` }
  return null
}
