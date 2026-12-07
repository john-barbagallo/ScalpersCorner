import { describe, it, expect } from 'vitest'
import { buildTrades } from './reconstruct.js'
import { SYNTHETIC_CSV, toCsv, parse, row } from '../test/fixtures/review/fixtures.js'

const lotsOf = (text, opts) => parse(text, opts).lots
const tripsOf = (text, opts) => buildTrades(lotsOf(text, opts))
const byFirst = (trips, id) => trips.find((t) => t.legs[0].id === id)

describe('buildTrades — synthetic fixture', () => {
  const { trips, issues } = tripsOf(SYNTHETIC_CSV)

  it('14 rows -> 12 completed round trips, no issues, gross preserved', () => {
    expect(issues).toEqual([])
    expect(trips).toHaveLength(12)
    expect(trips.reduce((a, t) => a + t.grossCents, 0)).toBe(243000)
  })

  it('every row belongs to exactly one trip (no double counting)', () => {
    const all = trips.flatMap((t) => t.lotUids)
    expect(all).toHaveLength(14)
    expect(new Set(all).size).toBe(14)
    for (const t of trips) expect(t.reportedPnlCents).toBe(t.grossCents)
  })

  it('two contracts entered together, closed by two partial exits = ONE trip', () => {
    const t = byFirst(trips, '900000000101')
    expect(t).toMatchObject({ direction: 'long', qty: 2, maxPosition: 2, openingFills: 1, closingFills: 2, grossCents: 30000, entryAvg: 5000, exitAvg: 5003 })
    expect(t.sourceLines.map((s) => s.line)).toEqual([3, 4])
  })

  it('a scale-in (two entries) closed by one exit = ONE trip with averaged entry', () => {
    const t = byFirst(trips, '900000000108')
    expect(t).toMatchObject({ qty: 2, openingFills: 2, closingFills: 1, grossCents: 75000, entryAvg: 5007.5, exitAvg: 5015 })
  })

  it('a fill that crosses flat closes a short and opens a long (reversal, supported by the shared fill id)', () => {
    const s = byFirst(trips, '900000000111')
    const l = byFirst(trips, '900000000112')
    expect(s).toMatchObject({ direction: 'short', grossCents: 10000, reversalOut: true })
    expect(l).toMatchObject({ direction: 'long', grossCents: 15000, reversalIn: true })
    expect(s.legs.at(-1).id).toBe('900000000112')
  })

  it('18:00 ET roll: a Monday 18:30 trade belongs to Tuesday; a Sunday-evening trade to Monday', () => {
    expect(byFirst(trips, '900000000101')).toMatchObject({ tradingDay: '2026-03-03', calendarDayEt: '2026-03-02' })
    expect(byFirst(trips, '900000000114')).toMatchObject({ tradingDay: '2026-03-09', calendarDayEt: '2026-03-08' })
  })

  it('same-second opposite-side fills are ordered by fill id and flagged PROVISIONAL', () => {
    const a = byFirst(trips, '900000000120')
    const b = byFirst(trips, '900000000122')
    expect(a.tieOrdered && b.tieOrdered).toBe(true)
    expect(a.provisional && b.provisional).toBe(true)
    expect(byFirst(trips, '900000000104').provisional).toBe(false)
  })

  it('different contracts never share a position (ES and MES interleaved in time)', () => {
    const mes = trips.filter((t) => t.symbol === 'MESH6')
    expect(mes).toHaveLength(1)
    expect(mes[0].grossCents).toBe(500)
  })

  it('row order in the file does not change the result (deterministic)', () => {
    const shuffled = SYNTHETIC_CSV.split('\n').filter(Boolean)
    const again = buildTrades(lotsOf(toCsv(shuffled.slice(1).reverse())))
    expect(again.trips.map((t) => [t.tripKey, t.grossCents])).toEqual(trips.map((t) => [t.tripKey, t.grossCents]))
  })

  it('stable trip keys: account | contract | first fill | last fill', () => {
    expect(byFirst(trips, '900000000104').tripKey).toBe('Eval A|ESH6|900000000104|900000000105')
  })
})

describe('buildTrades — boundaries and ambiguity', () => {
  it('an overnight trip across the 18:00 roll is assigned to its EXIT trading day and flagged', () => {
    const { trips } = tripsOf(toCsv([row({ buy: '1', sell: '2', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: '03/03/2026 17:50:00', st: '03/03/2026 18:10:00', dur: '20min 0sec' })]))
    expect(trips[0]).toMatchObject({ entryTradingDay: '2026-03-03', tradingDay: '2026-03-04', crossesSession: true })
  })
  it('a midnight crossing keeps one trading day', () => {
    const { trips } = tripsOf(toCsv([row({ buy: '1', sell: '2', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: '03/03/2026 23:50:00', st: '03/04/2026 00:10:00', dur: '20min 0sec' })]))
    expect(trips[0]).toMatchObject({ crossesMidnight: true, crossesSession: false })
  })
  it('two account labels are never combined into one position', () => {
    const a = lotsOf(toCsv([row({ buy: '1', sell: '2', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: '03/03/2026 10:00:00', st: '03/03/2026 10:05:00' })]), { accountLabel: 'A' })
    const b = lotsOf(toCsv([row({ buy: '3', sell: '4', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: '03/03/2026 10:01:00', st: '03/03/2026 10:04:00' })]), { accountLabel: 'B' })
    const { trips } = buildTrades([...a, ...b])
    expect(trips.map((t) => t.accountLabel)).toEqual(['A', 'B'])
    expect(trips.every((t) => t.qty === 1)).toBe(true)
  })
  it('a fill id that disagrees with itself blocks that contract (error, no trips invented)', () => {
    const text = toCsv([
      row({ buy: '1', sell: '2', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: '03/03/2026 10:00:00', st: '03/03/2026 10:05:00' }),
      row({ buy: '1', sell: '3', bp: '5000.25', sp: '5001.00', pnl: '$37.50', bt: '03/03/2026 10:00:00', st: '03/03/2026 10:06:00' }),
    ])
    const { trips, issues } = tripsOf(text)
    expect(trips).toEqual([])
    expect(issues[0]).toMatchObject({ kind: 'fill-conflict', severity: 'error' })
  })
  it('lots whose fills interleave impossibly are reported unassigned, not forced into a trip', () => {
    // lot (buy 1 @10:00, sell 2 @10:10) + lot (buy 3 @10:20, sell 4 @10:05): the second lot is short, sold at
    // 10:05 while the first long is still open -> FIFO walks 1, 4(close), 2(open short), 3(close): rows no
    // longer fit the cycles Tradovate matched -> flagged.
    const text = toCsv([
      row({ buy: '1', sell: '2', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: '03/03/2026 10:00:00', st: '03/03/2026 10:10:00' }),
      row({ buy: '3', sell: '4', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: '03/03/2026 10:20:00', st: '03/03/2026 10:05:00' }),
    ])
    const { issues } = tripsOf(text)
    expect(issues.some((i) => i.kind === 'lot-unassigned' || i.kind === 'trip-mismatch')).toBe(true)
  })
  it('no lots -> no trips, no issues', () => {
    expect(buildTrades([])).toEqual({ trips: [], issues: [], lotTrip: {} })
  })
})

describe('buildTrades — disclosures from the adversarial review', () => {
  it('a position open across the export edge is invisible to the report, so edge trades are MARKED (not provisional)', () => {
    // buy 2 (fill 200) day 1, sell 1 (201) day 1; the other lot (200/202) closed after the export -> absent
    const { trips } = tripsOf(toCsv([row({ buy: '200', sell: '201', bp: '5000.00', sp: '5004.00', pnl: '$200.00', bt: '03/03/2026 10:00:00', st: '03/03/2026 10:30:00' })]))
    expect(trips[0]).toMatchObject({ qty: 1, atExportEdge: true, provisional: false })
    expect(trips[0].notes.join(' ')).toMatch(/may be truncated/)
  })
  it('partial exits on two trading days are disclosed (P&L counted on the final exit day)', () => {
    const { trips } = tripsOf(toCsv([
      row({ buy: '200', sell: '201', bp: '5000.00', sp: '5004.00', pnl: '$200.00', bt: '03/03/2026 10:00:00', st: '03/03/2026 10:30:00' }),
      row({ buy: '200', sell: '202', bp: '5000.00', sp: '4990.00', pnl: '$(500.00)', bt: '03/03/2026 10:00:00', st: '03/04/2026 10:00:00' }),
    ]))
    expect(trips).toHaveLength(1)
    expect(trips[0]).toMatchObject({ qty: 2, exitsSpanDays: true, tradingDay: '2026-03-04', grossCents: -30000 })
    expect(trips[0].notes.join(' ')).toMatch(/different trading days/)
  })
  it('only the first and last trade of a contract are edge-marked', () => {
    const { trips } = tripsOf(SYNTHETIC_CSV)
    const es = trips.filter((t) => t.symbol === 'ESH6')
    expect(es.filter((t) => t.atExportEdge).map((t) => t.legs[0].id)).toEqual(['900000000101', '900000000122'])
  })
})
