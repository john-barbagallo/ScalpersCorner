// S4 — buildTrades performance change: lot→trip attribution and the per-trip row sums are INDEXED instead of
// scanning every trip / every lot (quadratic on a long history). The output must be identical to the accepted
// v0.1 implementation, frozen at src/test/fixtures/review/reference/reconstruct-v0.1.js (base 78c3abf). The FIFO
// pairer is untouched. Randomised position paths (partials, scale-ins, reversals, same-second fills, several
// accounts and contracts) plus deliberately broken inputs (dropped rows, conflicting fills) are compared field by field.

import { buildTrades } from './reconstruct.js'
import { buildTrades as buildTradesV01 } from '../test/fixtures/review/reference/reconstruct-v0.1.js'
import { allLots } from './store.js'
import { importText, SYNTHETIC_CSV } from '../test/fixtures/review/fixtures.js'
import { emptyState } from './store.js'

// small deterministic PRNG
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 } }

// Simulate fills on one account/contract and FIFO-match them into Performance-style lots.
function simulate(rand, { account, symbol, startMs, nFills, idBase, tick = 0.25, tickValueCents = 1250 }) {
  const fills = []
  let pos = 0, t = startMs, id = idBase, px = 20000
  for (let i = 0; i < nFills; i++) {
    t += rand() < 0.15 ? 0 : Math.floor(rand() * 600) * 1000 // same-second fills ~15%
    px += Math.floor(rand() * 9) - 4
    let side, qty
    if (pos === 0) { side = rand() < 0.5 ? 'buy' : 'sell'; qty = 1 + Math.floor(rand() * 3) }
    else {
      const closing = rand() < 0.6
      side = closing ? (pos > 0 ? 'sell' : 'buy') : (pos > 0 ? 'buy' : 'sell')
      qty = closing && rand() < 0.25 ? Math.abs(pos) + 1 + Math.floor(rand() * 2) : 1 + Math.floor(rand() * 2) // sometimes reverse
    }
    fills.push({ id: String(id++), side, qty, ticks: px, ms: t })
    pos += side === 'buy' ? qty : -qty
  }
  if (pos !== 0) { t += 60000; fills.push({ id: String(id++), side: pos > 0 ? 'sell' : 'buy', qty: Math.abs(pos), ticks: px, ms: t }) }
  // FIFO match into lots
  const open = []
  const lots = []
  let line = 2
  for (const f of fills) {
    let q = f.qty
    while (q > 0 && open.length && open[0].side !== f.side) {
      const o = open[0]
      const m = Math.min(q, o.qty)
      const buy = o.side === 'buy' ? o : f, sell = o.side === 'buy' ? f : o
      const grossCents = (sell.ticks - buy.ticks) * tickValueCents * m
      lots.push({
        lotKey: `${buy.id}|${sell.id}`, accountLabel: account, symbol, root: symbol.slice(0, -2), tick, pointValue: 50, tickValueCents,
        buyFillId: buy.id, sellFillId: sell.id, qty: m, buyPrice: buy.ticks * tick, sellPrice: sell.ticks * tick, buyMs: buy.ms, sellMs: sell.ms,
        direction: buy.ms <= sell.ms ? 'long' : 'short', directionFromIdOrder: buy.ms === sell.ms,
        entryMs: Math.min(buy.ms, sell.ms), exitMs: Math.max(buy.ms, sell.ms), grossCents, reportedPnlCents: grossCents,
        source: { importId: 'x'.repeat(64), fileName: 'sim.csv', line: line++, text: '' },
      })
      o.qty -= m; q -= m
      if (o.qty === 0) open.shift()
    }
    if (q > 0) open.push({ ...f, qty: q })
  }
  return lots
}

const sortLots = (lots) => [...lots].sort((a, b) => a.entryMs - b.entryMs || (a.lotKey < b.lotKey ? -1 : 1))

describe('buildTrades (indexed) is identical to the accepted v0.1 implementation', () => {
  it('on the synthetic report fixture', () => {
    const s = importText(emptyState(), SYNTHETIC_CSV, { fileName: 'p.csv' }).state
    const lots = allLots(s)
    expect(buildTrades(lots)).toEqual(buildTradesV01(lots))
  })

  it('on 60 randomised multi-account, multi-contract histories (partials, reversals, same-second fills)', () => {
    let compared = 0
    for (let seed = 1; seed <= 60; seed++) {
      const rand = rng(seed)
      const lots = [
        ...simulate(rand, { account: 'Eval A', symbol: 'ESZ6', startMs: Date.UTC(2026, 9, 5, 14), nFills: 30 + Math.floor(rand() * 40), idBase: 1_000_000 }),
        ...simulate(rand, { account: 'Eval A', symbol: 'ESH7', startMs: Date.UTC(2026, 9, 6, 14), nFills: 20, idBase: 2_000_000 }),
        ...simulate(rand, { account: 'Eval B', symbol: 'MESZ6', startMs: Date.UTC(2026, 9, 5, 14), nFills: 25, idBase: 3_000_000, tickValueCents: 125 }),
      ]
      const sorted = sortLots(lots)
      expect(buildTrades(sorted)).toEqual(buildTradesV01(sorted))
      compared += sorted.length
    }
    expect(compared).toBeGreaterThan(2000)
  })

  it('on broken inputs: dropped rows (unassigned lots, mismatches) and conflicting fills', () => {
    for (let seed = 100; seed < 130; seed++) {
      const rand = rng(seed)
      const lots = sortLots(simulate(rand, { account: 'Eval A', symbol: 'ESZ6', startMs: Date.UTC(2026, 9, 5, 14), nFills: 40, idBase: 5_000_000 }))
      const dropped = lots.filter(() => rand() > 0.12)
      expect(buildTrades(dropped)).toEqual(buildTradesV01(dropped))
      if (lots.length > 2) {
        const conflicting = lots.map((l, i) => (i === 1 ? { ...l, buyMs: l.buyMs + 1000 } : l))
        expect(buildTrades(conflicting)).toEqual(buildTradesV01(conflicting))
      }
    }
  })

  it('is fast on a long history: 6,000 lots well under the old quadratic time', () => {
    const rand = rng(7)
    const lots = []
    for (let k = 0; k < 40; k++) lots.push(...simulate(rand, { account: 'Eval A', symbol: 'MESZ6', startMs: Date.UTC(2025, 0, 2 + k * 7, 14), nFills: 200, idBase: 10_000_000 + k * 1000, tickValueCents: 125 }))
    const sorted = sortLots(lots)
    expect(sorted.length).toBeGreaterThan(5000)
    const t0 = Date.now()
    const out = buildTrades(sorted)
    expect(Date.now() - t0).toBeLessThan(5_000)
    expect(out.issues.filter((i) => i.severity === 'error')).toEqual([])
  }, 60_000)
})
