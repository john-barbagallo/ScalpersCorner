import { describe, it, expect } from 'vitest'
import { ROOTS, INSTRUMENTS } from '../instruments/registry.js'
import {
  validatePaperForm, makePaperCall, makePaperExit, validatePaperExit, paperOutcome, scoreComponents, assemblePaperTrades,
  paperTotals, centsText, priceToTicks, PAPER_CALL, PAPER_EXIT, PAPER_SCHEMA, PAPER_ROOTS,
} from './paper.js'
import { gradeCall } from './grade.js'

// One hand-worked synthetic paper trade per registry root: ticks and cents computed by hand from the exchange spec.
// [root, direction, entry, stop, exit, size, ticks, cents, points]
const CASES = [
  ['ES', 'long', 5000, 4995, 5003.25, 1, 13, 16250, '3.25'],
  ['MES', 'long', 5000, 4995, 4998.5, 3, -6, -2250, '-1.50'],
  ['NQ', 'short', 18000, 18010, 17990.5, 1, 38, 19000, '9.50'],
  ['MNQ', 'long', 18000, 17990, 18001, 2, 4, 400, '1.00'],
  ['YM', 'long', 40000, 39980, 40015, 1, 15, 7500, '15.00'],
  ['MYM', 'short', 40000, 40020, 40030, 2, -30, -3000, '-30.00'],
  ['RTY', 'long', 2000, 1995, 2001.3, 1, 13, 6500, '1.30'],
  ['M2K', 'short', 2000, 2003, 1999.9, 5, 1, 250, '0.10'],
  ['GC', 'long', 2400, 2395, 2401.7, 1, 17, 17000, '1.70'],
  ['MGC', 'short', 2400, 2402, 2400.5, 4, -5, -2000, '-0.50'],
  ['SI', 'long', 30, 29.9, 30.125, 1, 25, 62500, '0.125'],
  ['SIL', 'short', 30, 30.1, 29.995, 2, 1, 1000, '0.005'],
  ['CL', 'long', 75, 74.8, 75.37, 1, 37, 37000, '0.37'],
  ['MCL', 'short', 75, 75.2, 75.05, 3, -5, -1500, '-0.05'],
  ['NG', 'long', 3.456, 3.4, 3.462, 1, 6, 6000, '0.006'],
  ['MNG', 'short', 3.456, 3.5, 3.441, 10, 15, 15000, '0.015'],
]

const trade = ([root, direction, entry, stop, exit, size], extra = {}) => ({
  id: `p-${root}`, ...makePaperCall({ instrument: root, direction, entry: String(entry), stop: String(stop), target: '', size: String(size), reason: 'synthetic' }), exit, ...extra,
})

describe('Shadow Ledger V2 — capture + outcome for all 16 registry roots (integer ticks and cents)', () => {
  it('covers exactly the 16 registry roots', () => {
    expect(PAPER_ROOTS).toEqual(ROOTS)
    expect(CASES.map((c) => c[0])).toEqual([...ROOTS])
  })

  for (const c of CASES) {
    const [root, , entry, stop, , size, ticks, cents, points] = c
    it(`${root}: ${ticks} ticks x ${size} = ${cents} cents, in ${root}'s own economics`, () => {
      const t = trade(c)
      expect(t.kind).toBe(PAPER_CALL)
      expect(t.schema).toBe(PAPER_SCHEMA)
      expect(t.instrument).toBe(root)
      expect(t.economics).toEqual({ tick: INSTRUMENTS[root].tick, pointValue: INSTRUMENTS[root].pointValue, tickValueCents: INSTRUMENTS[root].tickValueCents })
      const o = paperOutcome(t)
      expect(o.status).toBe('closed')
      expect(o.ticks).toBe(ticks)
      expect(o.cents).toBe(cents)
      expect(o.points).toBe(points)
      expect(Number.isInteger(o.ticks) && Number.isInteger(o.cents) && Number.isInteger(o.riskTicks) && Number.isInteger(o.riskCents)).toBe(true)
      // cross-check against dollars = points x point value x size (independent route)
      expect(o.cents).toBe(Math.round(Number(points) * INSTRUMENTS[root].pointValue * size * 100))
      expect(o.riskTicks).toBe(Math.round(Math.abs(entry - stop) / INSTRUMENTS[root].tick))
      expect(o.riskCents).toBe(o.riskTicks * INSTRUMENTS[root].tickValueCents * size)
      expect(o.grossR).toBeCloseTo(ticks / o.riskTicks, 12)
    })
  }

  it('an open paper trade has no outcome yet (no worst-case number is invented)', () => {
    const o = paperOutcome(trade(CASES[8], { exit: null }))
    expect(o.status).toBe('open')
    expect(o.cents).toBeNull()
    expect(o.riskTicks).toBe(50)
    expect(o.riskCents).toBe(50000)
  })

  it('planned reward and R:R from the target, on the grid', () => {
    const t = { ...makePaperCall({ instrument: 'CL', direction: 'long', entry: '75', stop: '74.8', target: '75.6', size: '1', reason: 'r' }), exit: null }
    expect(paperOutcome(t)).toMatchObject({ rewardTicks: 60, riskTicks: 20, plannedRR: 3 })
  })

  it('totals are per contract, in cents; centsText never goes through float dollars', () => {
    const trades = assemblePaperTrades(CASES.flatMap((c, i) => [
      { ...trade(c), exit: undefined, id: `p${i}`, createdAt: 1000 + i },
      { id: `x${i}`, ...makePaperExit(`p${i}`, { exitPrice: String(c[4]) }), createdAt: 5000 + i },
    ]))
    const tot = paperTotals(trades)
    expect(tot.rows.map((r) => r.root)).toEqual([...ROOTS])
    expect(tot.cents).toBe(CASES.reduce((a, c) => a + c[7], 0))
    expect(centsText(16250)).toBe('+$162.50')
    expect(centsText(-2250)).toBe('-$22.50')
    expect(centsText(0)).toBe('$0.00')
    expect(centsText(123456789)).toBe('+$1,234,567.89')
  })
})

describe('validation in each contract\'s own grid', () => {
  it('off-grid prices are refused with the contract\'s tick, never rounded', () => {
    expect(priceToTicks(5000.1, 0.25)).toBeNull()
    expect(priceToTicks('3.4565', 0.001)).toBeNull()
    expect(priceToTicks('3.456', 0.001)).toBe(3456)
    const v = validatePaperForm({ instrument: 'GC', direction: 'long', entry: '2400.05', stop: '2395', size: '1', reason: 'r' })
    expect(v.errors.entry).toMatch(/GC prices move in steps of 0\.1/)
  })
  it('stop and target sides, size and reason', () => {
    expect(validatePaperForm({ instrument: 'NQ', direction: 'long', entry: '100', stop: '101', size: '1', reason: 'r' }).errors.stop).toMatch(/BELOW/)
    expect(validatePaperForm({ instrument: 'NQ', direction: 'short', entry: '100', stop: '99', size: '1', reason: 'r' }).errors.stop).toMatch(/ABOVE/)
    expect(validatePaperForm({ instrument: 'NQ', direction: 'long', entry: '100', stop: '99', target: '98', size: '1', reason: 'r' }).errors.target).toMatch(/ABOVE entry/)
    expect(validatePaperForm({ instrument: 'NQ', direction: 'long', entry: '100', stop: '99', size: '1.5', reason: 'r' }).errors.size).toBeTruthy()
    expect(validatePaperForm({ instrument: 'NQ', direction: 'long', entry: '100', stop: '99', size: '101', reason: 'r' }).errors.size).toBeTruthy()
    expect(validatePaperForm({ instrument: 'NQ', direction: 'long', entry: '100', stop: '99', size: '1', reason: ' ' }).errors.reason).toBeTruthy()
    expect(validatePaperForm({ instrument: 'ZB', direction: 'long', entry: '100', stop: '99', size: '1', reason: 'r' }).errors.instrument).toBeTruthy()
    expect(() => makePaperCall({ instrument: 'ZB', entry: '1', stop: '0', size: '1', reason: 'r' })).toThrow()
    expect(validatePaperExit({ instrument: 'SI' }, { exitPrice: '30.001' }).ok).toBe(false)
    expect(validatePaperExit({ instrument: 'SI' }, { exitPrice: '30.005' }).ok).toBe(true)
  })
})

describe('scored evaluations: ES-specific scores are UNAVAILABLE for the other 14 roots — never a value', () => {
  const others = ROOTS.filter((r) => r !== 'ES' && r !== 'MES')
  it('the 14 other roots', () => expect(others).toHaveLength(14))
  for (const root of others) {
    it(`${root}: every ES-dependent component is unavailable and names its evidence for ${root}`, () => {
      const c = CASES.find((x) => x[0] === root)
      const comps = scoreComponents(trade(c))
      expect(comps.map((x) => x.key)).toEqual(['paper-outcome', 'es-scored', 'bar-verification', 'setup-grade'])
      expect(comps[0]).toMatchObject({ status: 'available', value: c[7] })
      for (const x of comps.slice(1)) {
        expect(x.status).toBe('unavailable')
        expect(x.value).toBeNull()
        expect(x.needs).toMatch(new RegExp(`^needs .*\\b${root}\\b`))
        expect(x.needs).toMatch(new RegExp(`for ${root}$`))
      }
    })
  }
  it('a gold / crude / Nasdaq trade NEVER carries a number computed with the MES cost model', () => {
    for (const root of ['GC', 'CL', 'NQ']) {
      const c = CASES.find((x) => x[0] === root)
      const t = trade(c)
      const mesNet = gradeCall({ direction: t.direction, entry: t.entry, stop: t.stop, exit: t.exit }).netR
      const values = scoreComponents(t).slice(1).map((x) => x.value)
      expect(values).toEqual([null, null, null])
      expect(values).not.toContain(mesNet)
    }
  })
  it('ES / MES: the frozen exam arithmetic is shown as reference only (exactly gradeCall), labeled not an exam call', () => {
    for (const root of ['ES', 'MES']) {
      const c = CASES.find((x) => x[0] === root)
      const t = trade(c)
      const es = scoreComponents(t).find((x) => x.key === 'es-scored')
      expect(es.status).toBe('available')
      expect(es.value).toBe(gradeCall({ direction: t.direction, entry: t.entry, stop: t.stop, exit: t.exit }).netR)
      expect(es.note).toMatch(/not an exam call/)
    }
    const open = scoreComponents(trade(CASES[0], { exit: null })).find((x) => x.key === 'es-scored')
    expect(open).toMatchObject({ status: 'pending', value: null })
  })
})

describe('reading stored records defensively (new client)', () => {
  it('unknown instrument -> shown as stored, no outcome, no score', () => {
    const t = { kind: PAPER_CALL, schema: 2, instrument: 'ZB', direction: 'long', entry: 110, stop: 109, size: 1, exit: 111 }
    expect(paperOutcome(t)).toMatchObject({ status: 'unreadable', reason: 'unknown-instrument', cents: null })
    const comps = scoreComponents(t)
    expect(comps.every((x) => x.value === null)).toBe(true)
    expect(comps.find((x) => x.key === 'es-scored').needs).toMatch(/for ZB$/)
  })
  it('a record from a NEWER schema -> shown as stored, not computed', () => {
    const t = { ...trade(CASES[0]), schema: 3 }
    expect(paperOutcome(t)).toMatchObject({ status: 'unreadable', reason: 'newer-version', cents: null })
  })
  it('stored economics are used (and flagged) if the registry ever disagrees', () => {
    const t = { ...trade(CASES[0]), economics: { tick: 0.25, pointValue: 40, tickValueCents: 1000 } }
    expect(paperOutcome(t)).toMatchObject({ cents: 13000, economicsChanged: true })
  })
  it('first exit stands; later exits are corrections; exam events are ignored', () => {
    const ev = [
      { ...trade(CASES[2]), id: 'p1', exit: undefined, createdAt: 1 },
      { id: 'e2', kind: PAPER_EXIT, schema: 2, paperId: 'p1', exitPrice: 18020, createdAt: 3 },
      { id: 'e1', kind: PAPER_EXIT, schema: 2, paperId: 'p1', exitPrice: 17990.5, createdAt: 2 },
      { id: 'c1', kind: 'call', instrument: 'MES', direction: 'long', entry: 5000, stop: 4990, createdAt: 1 },
      { id: 'x1', kind: 'exit', callId: 'c1', exitPrice: 5010, createdAt: 2 },
    ]
    const [p] = assemblePaperTrades(ev)
    expect(assemblePaperTrades(ev)).toHaveLength(1)
    expect(p.exit).toBe(17990.5)
    expect(p.corrected).toBe(true)
    expect(p.outcome.cents).toBe(19000)
  })
})

// sec-L1: firestore.js (LAW-hashed) spreads { id: d.id, ...d.data() }, so a data field `id` replaces the doc id. Forged or
// colliding paper records are shown as invalid — never scored, never allowed to shadow another record or take its exit.
describe('paper records are validated on READ (sec-L1)', () => {
  const call = (id, over = {}) => ({ id, ...makePaperCall({ instrument: 'ES', direction: 'long', entry: '5000', stop: '4995', target: '', size: '1', reason: 'r' }), createdAt: 1, ...over })
  const exit = (id, paperId, price, at = 2) => ({ id, ...makePaperExit(paperId, { exitPrice: String(price) }), createdAt: at })
  it('a forged record whose data id collides with another record makes both invalid; no exit is attached to either', () => {
    const ev = [call('p1'), call('p1', { createdAt: 3, entry: 4000, stop: 3990 }), exit('x1', 'p1', 5010)]
    const ts = assemblePaperTrades(ev)
    expect(ts).toHaveLength(2)
    for (const t of ts) {
      expect(t.outcome).toMatchObject({ status: 'unreadable', reason: 'invalid-record' })
      expect(t.exits).toEqual([])
      expect(t.components.find((c) => c.key === 'es-scored').status).toBe('unavailable')
    }
    expect(paperTotals(ts).n).toBe(0)
  })
  it('an exit whose forged id collides with a call is ignored, and the call is invalid', () => {
    const ts = assemblePaperTrades([call('p1'), exit('p1', 'p1', 5010)])
    expect(ts[0].outcome.reason).toBe('invalid-record')
    expect(ts[0].exit).toBeNull()
  })
  it('extra keys, wrong schema, oversized text or a malformed plan are invalid, never mis-scored', () => {
    const bad = [
      call('a', { grossR: 99 }), call('b', { schema: 1 }), call('c', { reason: 'x'.repeat(281) }), call('d', { entry: '5000' }),
      call('e', { economics: { tick: 0.25, pointValue: 50, tickValueCents: 1250, extra: 1 } }), call('f', { direction: 'up' }),
    ]
    const ev = [...bad, ...bad.map((t, i) => exit(`x${i}`, t.id, 5010))]
    const ts = assemblePaperTrades(ev)
    expect(ts.map((t) => t.outcome.reason)).toEqual(Array(6).fill('invalid-record'))
    expect(paperTotals(ts).n).toBe(0)
  })
  it('a malformed exit is never attached; a valid record still scores exactly as before', () => {
    const ts = assemblePaperTrades([call('ok'), exit('x0', 'ok', 5010, 1), { ...exit('x1', 'ok', 4900, 0), note: 'y'.repeat(281) }, { ...exit('x2', 'ok', 4900, 0), hack: 1 }])
    expect(ts[0].outcome).toMatchObject({ status: 'closed', ticks: 40, cents: 50000 })
    expect(ts[0].exits).toHaveLength(1)
  })
})
