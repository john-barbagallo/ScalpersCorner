// V1.2 SYNTHETIC fixtures (test-only). No real fill ids, prices, dates, account names or P&L: every value is generated.
// Only the COUNT SHAPES follow the kind of history the feature was built for (an earlier one-day export kept beside a
// later multi-day one; rows that rebuild into fewer round trips); every amount is synthetic:
//   PERIOD_A  one trading day:   9 platform rows -> 8 round trips, gross +$1,400
//   PERIOD_B  three trading days: 62 platform rows -> 53 round trips, gross +$2,325, 30 winning / 32 losing rows,
//             110 contracts (synthetic fees $4.00 per contract round turn = $440 -> net +$1,885)
// Each trip is { day, dir, qty, entry, exits: [[qty, points]] } on ES ($50 / point, 0.25 tick). One row per exit.

const HEADER = 'symbol,_priceFormat,_priceFormatType,_tickSize,buyFillId,sellFillId,qty,buyPrice,sellPrice,pnl,boughtTimestamp,soldTimestamp,duration'
const pad = (n) => String(n).padStart(2, '0')
const stamp = (day, min, sec = 0) => { const [y, m, d] = day.split('-'); return `${m}/${d}/${y} ${pad(Math.floor(min / 60))}:${pad(min % 60)}:${pad(sec)}` }
const money = (c) => (c < 0 ? `$(${(-c / 100).toFixed(2)})` : `$${(c / 100).toFixed(2)}`)

// trips -> CSV text. startMin: ET minutes of the first entry per day; each trip takes 4 minutes (exits at +1, +2 min).
export function buildCsv(trips, { firstId = 900000000000, startMin = 9 * 60 + 35, spacingMin = 5, symbol = 'ESM6' } = {}) {
  let id = firstId
  const clock = {}
  const rows = []
  for (const t of trips) {
    const t0 = t.atMin ?? (clock[t.day] ?? startMin)
    clock[t.day] = t0 + spacingMin
    const entryId = id++
    t.exits.forEach(([q, pts], i) => {
      const exitId = id++
      const exitPx = t.entry + (t.dir === 'long' ? pts : -pts)
      const long = t.dir === 'long'
      const buyPx = long ? t.entry : exitPx, sellPx = long ? exitPx : t.entry
      const inMin = t0, outMin = t0 + 1 + i
      const buyAt = long ? stamp(t.day, inMin) : stamp(t.day, outMin), sellAt = long ? stamp(t.day, outMin) : stamp(t.day, inMin)
      const pnl = Math.round((sellPx - buyPx) * 50 * q * 100)
      rows.push([symbol, -2, 0, 0.25, long ? entryId : exitId, long ? exitId : entryId, q, buyPx.toFixed(2), sellPx.toFixed(2), money(pnl), buyAt, sellAt, `${(outMin - inMin) * 60}sec`].join(','))
    })
  }
  return HEADER + '\n' + rows.join('\n') + '\n'
}

const single = (day, dir, pts, qty = 2) => ({ day, dir, qty, entry: 5000, exits: [[qty, pts]] })
const split = (day, dir, a, b, qty = 2) => ({ day, dir, qty, entry: 5000, exits: [[qty / 2, a], [qty / 2, b]] })

// PERIOD_A: 7 single-row trips (4 × +4 pts, 1 × +3 pts, 2 × −3 pts at 2 contracts) + 1 two-row winner (+1 pt each, 1 + 1)
export function periodATrips(day = '2026-04-14') {
  return [
    single(day, 'long', 4), single(day, 'short', 3), single(day, 'long', -3), single(day, 'long', 4),
    single(day, 'short', 4), single(day, 'short', -3), single(day, 'long', 4), split(day, 'long', 1, 1),
  ]
}

// PERIOD_B over days [d1, d2, d3] with 22 / 20 / 11 round trips:
//   44 single-row trips at 2 contracts: 20 × +3 pts, 1 × +6.5 pts, 23 × −2 pts
//   9 two-row trips: 3 winners (+2 pts × 1 + 1), 1 winner (+2 pts × 2 + 2), 3 losers (−1.5 × 1 + 1),
//   1 loser (−1.5 × 2 + 2), 1 mixed (+1 and −0.5, 1 + 1)
export function periodBTrips([d1, d2, d3] = ['2026-04-15', '2026-04-16', '2026-04-22']) {
  const kinds = [
    ...Array(20).fill(['s', 3]), ['s', 6.5], ...Array(23).fill(['s', -2]),
    ...Array(3).fill(['w2']), ['w4'], ...Array(3).fill(['l2']), ['l4'], ['mix'],
  ]
  // deterministic interleave so every day mixes winners and losers
  const order = []
  for (let i = 0; i < kinds.length; i++) order.push(kinds[(i * 17) % kinds.length])
  const days = [...Array(22).fill(d1), ...Array(20).fill(d2), ...Array(11).fill(d3)]
  return order.map((k, i) => {
    const day = days[i], dir = i % 3 === 0 ? 'short' : 'long'
    if (k[0] === 's') return single(day, dir, k[1])
    if (k[0] === 'w2') return split(day, dir, 2, 2)
    if (k[0] === 'w4') return split(day, dir, 2, 2, 4)
    if (k[0] === 'l2') return split(day, dir, -1.5, -1.5)
    if (k[0] === 'l4') return split(day, dir, -1.5, -1.5, 4)
    return split(day, dir, 1, -0.5)
  })
}

export const PERIOD_A_CSV = buildCsv(periodATrips(), { firstId: 900000000000 })
export const PERIOD_B_CSV = buildCsv(periodBTrips(), { firstId: 900000100000 })
// a broker summary for PERIOD_B as the trader would type it (cents / counts)
export const PERIOD_B_SUMMARY = Object.freeze({ from: '2026-04-15', to: '2026-04-22', rows: 62, grossCents: 232500, feesCents: 44000, netCents: 188500, winners: 30, losers: 32 })
