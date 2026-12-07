// V1.7 SYNTHETIC fixtures (test-only) for Trading Intelligence & Workflow Clarity. No real fill ids, prices, dates,
// account names or P&L: every value is generated. The SHAPES reproduce the cases the owner reported (structure only):
//   * a session that was UP at its best closed-trade point and finished DOWN, with three losses after the peak
//     (−3, +20.5, −9, −11, −7.5 points = −$150, +$1,025, −$450, −$550, −$375: peak +$875 after trip 2,
//     close −$500, giveback $1,375 across the 3 trips after the peak; 1 win, 4 losses);
//   * re-entries close together in the same direction (the Lab suggests them as one idea: never confirmed by itself);
//   * no fees anywhere (net unknown);
//   * a second account label trading the same latest date;
//   * two exports that overlap by one day (duplicate rows counted once);
//   * a short history (5 sessions): too few for group rankings.
// ES, $50 / point, 0.25 tick. buildCsv: a trip enters at `atMin` (ET minutes) and exits at atMin + 1.
import { buildCsv } from './v12Synthetic.js'

export const V17_DAYS = Object.freeze(['2026-06-01', '2026-06-02', '2026-06-03', '2026-06-08', '2026-06-09'])
const [D1, D2, D3, D4, D5] = V17_DAYS
const T = (day, atMin, pts, { dir = 'long', qty = 1 } = {}) => ({ day, atMin, dir, qty, entry: 5000, exits: [[qty, pts]] })
const OPEN = 9 * 60 + 30

export const V17_SESSIONS = Object.freeze({
  // D1, 4 trades, finished up: +3, −1, +2, −1 (spread out)
  [D1]: [T(D1, OPEN + 5, 3), T(D1, OPEN + 20, -1), T(D1, OPEN + 40, 2, { dir: 'short' }), T(D1, OPEN + 60, -1)],
  // D2, 6 trades: two short re-entries 1 min apart (−1, −1.5), later two long ones 1 min apart (+2, +1), then −1, +1
  [D2]: [
    T(D2, OPEN + 5, -1, { dir: 'short' }), T(D2, OPEN + 7, -1.5, { dir: 'short' }),
    T(D2, OPEN + 30, 2), T(D2, OPEN + 32, 1), T(D2, OPEN + 60, -1), T(D2, OPEN + 80, 1, { dir: 'short' }),
  ],
  // D3, 3 trades: +1, +1, −0.5
  [D3]: [T(D3, OPEN + 5, 1), T(D3, OPEN + 25, 1), T(D3, OPEN + 45, -0.5)],
  // D4, 4 trades: −1, +2 (size 2), −1, +1
  [D4]: [T(D4, OPEN + 5, -1), T(D4, OPEN + 20, 2, { qty: 2 }), T(D4, OPEN + 40, -1), T(D4, OPEN + 60, 1)],
  // D5 — the giveback session: −3, +20.5 (peak +$875), then −9, −11, −7.5 (−$1,375 after the peak) = −$500
  [D5]: [
    T(D5, OPEN + 5, -3), T(D5, OPEN + 15, 20.5), T(D5, OPEN + 35, -9), T(D5, OPEN + 37, -11), T(D5, OPEN + 55, -7.5, { dir: 'short' }),
  ],
})
// the giveback session, as the review must state it (hand-counted from the points above, $50 / point)
export const V17_GIVEBACK = Object.freeze({ day: D5, trips: 5, wins: 1, losses: 4, grossCents: -50000, peakCents: 87500, givebackCents: 137500, tradesAfterPeak: 3 })

const tripsOn = (days) => days.flatMap((d) => V17_SESSIONS[d].map((t) => ({ ...t, exits: t.exits.map((e) => [...e]) })))
function csvFor(days) {
  const blocks = days.map((d) => buildCsv(tripsOn([d]), { firstId: 900001800000 + V17_DAYS.indexOf(d) * 1000 }))
  const header = blocks[0].split('\n')[0]
  return header + '\n' + blocks.map((b) => b.split('\n').slice(1).filter(Boolean).join('\n')).join('\n') + '\n'
}
// export 1: D1–D3; export 2: D3–D5 (D3 in both: duplicate rows, imported once)
export const V17_FILE_1 = csvFor([D1, D2, D3])
export const V17_FILE_2 = csvFor([D3, D4, D5])

// a second account label trading the same latest date (one short export)
export const V17_OTHER_FILE = buildCsv([T(D5, OPEN + 10, 1), T(D5, OPEN + 50, -0.5)], { firstId: 900001900000 })
