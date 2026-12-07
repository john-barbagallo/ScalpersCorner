// V1.4 SYNTHETIC fixture (test-only) for the directive's known case. No real fill ids, prices, dates, account names or
// P&L: every value is generated (v12Synthetic's PERIOD_B with one winner made five points larger).
//   62 platform rows -> 53 round trips over 3 trading dates, gross +$2,825; $365 commissions supplied separately
//   (typed per day, or as a broker summary) -> net +$2,460.
import { buildCsv, periodBTrips } from './v12Synthetic.js'

export const KNOWN_DAYS = Object.freeze(['2026-04-15', '2026-04-16', '2026-04-22'])
export function knownCaseTrips() {
  return periodBTrips(KNOWN_DAYS).map((t) => (t.exits.length === 1 && t.exits[0][1] === 6.5 ? { ...t, exits: [[t.exits[0][0], 11.5]] } : t))
}
export const KNOWN_CASE_CSV = buildCsv(knownCaseTrips(), { firstId: 900000400000 })
export const KNOWN_DAY_FEES = Object.freeze({ '2026-04-15': 15500, '2026-04-16': 14000, '2026-04-22': 7000 }) // $365.00
export const KNOWN_SUMMARY = Object.freeze({ from: '2026-04-15', to: '2026-04-22', rows: 62, grossCents: 282500, feesCents: 36500, netCents: 246000, winners: 30, losers: 32 })
