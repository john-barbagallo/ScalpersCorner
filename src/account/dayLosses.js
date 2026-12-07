// Fill-derived TODAY'S day-losses count for the loss-limit gate, with safe degradation. PURE.
//
// The loss-limit gate is the stronger of the two protections — two losses ends the day and stops a bad
// session compounding — yet it was still running on a hand-typed number. This derives it from the exact
// round-trips already wired for the trade count (Commit B), reusing the SAME CME 6:00pm-ET trade-date
// boundary (etSessionDayKey) — no second implementation, no second boundary.
//
// DEFINITION: a loss is a COMPLETED round-trip in today's session whose realized P&L is strictly NEGATIVE,
// NET OF COMMISSION (realizedPnl = gross - commission, from finalizeCycle). Consequences, stated:
//  - A gross-positive but commission-negative trip IS a loss (reachable on MES: commission has eaten 14% of
//    the risk unit on a 3.5pt stop in this account's history).
//  - SCRATCH (net exactly 0) is NOT a loss — the test is strictly < 0.
//  - OPEN positions do NOT count — unrealized drawdown is not a realized loss. Realized round-trips only.
//  - Confirmation state is irrelevant, exactly as with the trade count.

import { etSessionDayKey, fillsVerification, IMPORT_OFF_REASON } from './tradeCount.js'

export const DAYLOSSES_STALE_MS = 10 * 60 * 1000

// Completed round-trips in today's ET session whose net-of-commission P&L is strictly negative.
// SC-037 (fail closed): a trip whose net is not known counts as a loss when its GROSS is negative (fees only add to it);
// otherwise (a gross gain, or no money at all) the count is not known -> null, so the gate fails closed — never a silent 0.
export function lossesToday(roundTrips, nowMs) {
  const todayKey = etSessionDayKey(new Date(nowMs))
  let n = 0
  for (const t of roundTrips || []) {
    const exitMs = Date.parse(t && t.exitTs)
    if (!Number.isFinite(exitMs)) continue
    if (etSessionDayKey(new Date(exitMs)) !== todayKey) continue
    const fin = (v) => v != null && v !== '' && Number.isFinite(Number(v))
    if (fin(t.realizedPnl)) { if (Number(t.realizedPnl) < 0) n++; continue } // realized = gross - commission; 0 is not a loss
    if (fin(t.grossPnl) && Number(t.grossPnl) < 0) { n++; continue }
    return null
  }
  return n
}

// Resolve today's day-losses count for the cap.
//   { count, source: 'override'|'live'|null, status: 'ok'|'stale'|'unavailable', ageMs, reason }
// - status 'unavailable' <=> count null: caller MUST fail the gate closed (never a silent zero).
// - source 'override'    <=> a manual number is in play (caller MUST render the override marker).
export function resolveDayLosses({ fills, override = null, nowMs = null, staleMs = DAYLOSSES_STALE_MS } = {}) {
  if (override != null && override !== '' && Number.isFinite(Number(override))) {
    return { count: Math.max(0, Math.trunc(Number(override))), source: 'override', status: 'ok', ageMs: null, reason: '' }
  }

  const hasData = fills && fills.connected && Array.isArray(fills.roundTrips)
  if (!hasData) {
    // §25 import-off: the broker is never read — an explicit reason, never a zero; the gate asks for the self-report
    return { count: null, source: null, status: 'unavailable', ageMs: null, reason: fills && fills.importOff ? 'day losses unavailable — ' + IMPORT_OFF_REASON : 'day losses unavailable — fills not loaded' }
  }

  // only VERIFIED data (account + contract separated) may count for the loss limit — otherwise fail closed
  const v = fillsVerification(fills, nowMs)
  if (!v.ok) return { count: null, source: null, status: 'unavailable', ageMs: null, reason: `day losses unavailable — ${v.reason}` }
  const losses = lossesToday(fills.roundTrips, nowMs)
  if (losses == null) return { count: null, source: null, status: 'unavailable', ageMs: null, reason: 'day losses unavailable — a round trip today has its net P&L not known' }
  const asOfMs = fills.asOf ? Date.parse(fills.asOf) : NaN
  const ageMs = Number.isFinite(asOfMs) && nowMs != null ? Math.max(0, nowMs - asOfMs) : null
  const stale = ageMs != null && ageMs > staleMs
  return { count: losses, source: 'live', status: stale ? 'stale' : 'ok', ageMs, reason: '' }
}

export default resolveDayLosses
