// The Lab's ESM pairCycles must stay behaviour-identical to the deployed server pairRoundTrips
// (functions/tradovate-core.js) — one FIFO algorithm, two module formats. Same fills in, same cycles out.
import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import { pairCycles } from '../review/fifo.js'
import { parse, SYNTHETIC_CSV } from './fixtures/review/fixtures.js'
import { buildTrades } from '../review/reconstruct.js'

const require = createRequire(import.meta.url)
const core = require('../../functions/tradovate-core.js')

// fills in the shapes each implementation takes (ids are equal-length, so both tie-breakers agree)
function fillsFromLots(lots) {
  const by = new Map()
  for (const l of lots) {
    for (const [id, side, price, ms] of [[l.buyFillId, 'buy', l.buyPrice, l.buyMs], [l.sellFillId, 'sell', l.sellPrice, l.sellMs]]) {
      const f = by.get(id)
      if (f) f.qty += l.qty
      else by.set(id, { id, side, qty: l.qty, price, ms, tick: l.tick, contractId: l.symbol, instrument: l.symbol })
    }
  }
  return [...by.values()]
}

describe('pairCycles parity with server pairRoundTrips', () => {
  const lots = parse(SYNTHETIC_CSV).lots.filter((l) => l.symbol === 'ESH6')
  const fills = fillsFromLots(lots)

  it('same cycles: direction, fill ids, entry/exit times and gross ticks', () => {
    const server = core.pairRoundTrips(fills.map((f) => ({ ...f, timestamp: new Date(f.ms).toISOString() })))
    const sorted = [...fills].sort((a, b) => a.ms - b.ms || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    const lab = pairCycles(sorted.map((f) => ({ id: f.id, side: f.side, qty: f.qty, priceTicks: Math.round(f.price / f.tick), ms: f.ms })))

    expect(server.open).toBeNull()
    expect(lab.open).toBeNull()
    expect(lab.cycles).toHaveLength(server.trips.length)
    lab.cycles.forEach((c, i) => {
      const s = server.trips[i]
      expect(c.dir).toBe(s.dir)
      expect(c.legs.map((l) => l.id)).toEqual(s.fillIds)
      expect(new Date(c.legs[0].ms).toISOString()).toBe(s.entryTs)
      expect(new Date(c.legs.at(-1).ms).toISOString()).toBe(s.exitTs)
      const grossTicks = c.legs.reduce((a, l) => a + (l.side === 'sell' ? 1 : -1) * l.qty * l.priceTicks, 0)
      expect(grossTicks * 0.25 * 50 * 100).toBeCloseTo(s.grossPnl * 100, 6) // server: (sell - buy notional) x $50
    })
  })

  it('the Lab never applies the server placeholder commission (fees stay unknown)', () => {
    const { trips } = buildTrades(lots)
    for (const t of trips) {
      expect(t).not.toHaveProperty('commission')
      expect(t).not.toHaveProperty('realizedPnl')
    }
  })
})
