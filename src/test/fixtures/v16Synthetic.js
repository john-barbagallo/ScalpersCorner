// V1.6 SYNTHETIC fixtures (test-only) for Performance Intelligence. No real fill ids, prices, dates, account names or
// P&L: every value is generated. The SHAPES are the awkward ones a real history has:
//   * busy and quiet sessions, losing runs, quick re-entries after a loss, a size-up after losses;
//   * two exports that OVERLAP by one trading day (the same rows in both: imported once, counted once);
//   * a session holding same-second fills (order unproven: provisional);
//   * fees typed for some days only (one day made money before fees and lost after them);
//   * a second account label with one short export (every trade waits for the flat check).
// ES, $50 / point, 0.25 tick. buildCsv: a trip enters at `atMin` (ET minutes) and exits at atMin + 1.
import { buildCsv } from './v12Synthetic.js'

export const V16_DAYS = Object.freeze(['2026-05-04', '2026-05-05', '2026-05-06', '2026-05-07', '2026-05-08', '2026-05-11'])
const [D1, D2, D3, D4, D5, D6] = V16_DAYS
const T = (day, atMin, pts, { dir = 'long', qty = 1 } = {}) => ({ day, atMin, dir, qty, entry: 5000, exits: [[qty, pts]] })
const OPEN = 9 * 60 + 30

// day -> trips. Gaps: exit at atMin + 1, so the next trip at atMin + 2 re-enters 1 minute after the exit (rapid, < 2 min).
export const V16_SESSIONS = Object.freeze({
  // D1, 3 trades, finished up: +2, −1, +3 (all re-entries 4 min or more after the exit)
  [D1]: [T(D1, OPEN + 5, 2), T(D1, OPEN + 15, -1), T(D1, OPEN + 25, 3, { dir: 'short' })],
  // D2, 8 trades, finished down: +2, −1, −1, (rapid) +1, −2, −1, −1, (rapid, sized up to 2) −2
  [D2]: [
    T(D2, OPEN + 5, 2), T(D2, OPEN + 10, -1), T(D2, OPEN + 15, -1), T(D2, OPEN + 17, 1),
    T(D2, OPEN + 25, -2), T(D2, OPEN + 30, -1), T(D2, OPEN + 35, -1, { dir: 'short' }), T(D2, OPEN + 37, -2, { qty: 2 }),
  ],
  // D3, 12 trades, finished down: the first five +1 each, then seven −1 in a row after 11:00 ET
  [D3]: [
    ...[0, 1, 2, 3, 4].map((i) => T(D3, OPEN + 5 + i * 6, 1)),
    ...[0, 1, 2, 3, 4, 5, 6].map((i) => T(D3, 11 * 60 + 5 + i * 6, -1, { dir: i % 2 ? 'short' : 'long' })),
  ],
  // D4, 5 trades, finished up only just (+0.25 point = +$12.50 before fees, $20 fees): +1, −1, +1, −1, +0.25
  [D4]: [T(D4, OPEN + 5, 1), T(D4, OPEN + 12, -1), T(D4, OPEN + 19, 1), T(D4, OPEN + 26, -1), T(D4, OPEN + 33, 0.25)],
  // D5, 3 trades: the second enters in the SAME SECOND the first exits (opposite-side fills): order unproven
  [D5]: [T(D5, OPEN + 5, 2), T(D5, OPEN + 6, -1), T(D5, OPEN + 15, 1)],
  // D6, 4 trades, finished up: −1, +2, +2, −0.5
  [D6]: [T(D6, OPEN + 5, -1), T(D6, OPEN + 12, 2), T(D6, OPEN + 19, 2), T(D6, OPEN + 26, -0.5)],
})

const tripsOn = (days) => days.flatMap((d) => V16_SESSIONS[d].map((t) => ({ ...t, exits: t.exits.map((e) => [...e]) })))
// fill ids are fixed per trip so the overlapping day has the SAME rows in both files
function csvFor(days) {
  const blocks = days.map((d) => buildCsv(tripsOn([d]), { firstId: 900001600000 + V16_DAYS.indexOf(d) * 1000 }))
  const header = blocks[0].split('\n')[0]
  return header + '\n' + blocks.map((b) => b.split('\n').slice(1).filter(Boolean).join('\n')).join('\n') + '\n'
}
// export 1: D1–D4; export 2: D4–D6 (D4 in both)
export const V16_FILE_1 = csvFor([D1, D2, D3, D4])
export const V16_FILE_2 = csvFor([D4, D5, D6])
// fees typed for D1–D4 only ($4.00 per contract round turn); D5, D6 have none
export const V16_DAY_FEES = Object.freeze({ [D1]: 1200, [D2]: 3600, [D3]: 4800, [D4]: 2000 })

// Sim Eval 2: one short export, one trading day (both file edges): every trade waits for the flat check
export const V16_OTHER_DAY = '2026-05-08'
export const V16_OTHER_FILE = buildCsv([T(V16_OTHER_DAY, OPEN + 40, 1), T(V16_OTHER_DAY, OPEN + 50, -1), T(V16_OTHER_DAY, OPEN + 60, 2)], { firstId: 900001700000 })
