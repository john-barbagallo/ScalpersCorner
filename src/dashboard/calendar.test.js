import { describe, it, expect } from 'vitest'
import { monthGrid, monthsBetween, monthLabel, shiftMonth } from './calendar.js'

// synthetic day rows (the model's `days`): trade dates with rows
const days = [
  { day: '2026-06-01', grossCents: 15000, trips: 4, notCounted: 0, pathUnavailable: false },
  { day: '2026-06-02', grossCents: 2500, trips: 6, notCounted: 0, pathUnavailable: false },
  { day: '2026-06-03', grossCents: 7500, trips: 3, notCounted: 0, pathUnavailable: false },
  { day: '2026-06-08', grossCents: 15000, trips: 4, notCounted: 0, pathUnavailable: false },
  { day: '2026-06-09', grossCents: -50000, trips: 5, notCounted: 5, pathUnavailable: true },
]
const coverage = { firstDay: '2026-06-01', lastDay: '2026-06-09' }

describe('V2.0 month grid (one label; Monday to Friday trade dates; nothing invented)', () => {
  const g = monthGrid({ month: '2026-06', days, coverage, tradeDate: '2026-06-12' }) // today = Fri Jun 12; the last export covers Jun 9
  const cell = (d) => g.weeks.flat().find((c) => c.date === d)
  it('lays June 2026 out in weeks of five trade dates, Monday first, with the days of neighbouring months marked', () => {
    expect(g.label).toBe('June 2026')
    expect(g.weeks).toHaveLength(5)
    expect(g.weeks[0].map((c) => c.date)).toEqual(['2026-06-01', '2026-06-02', '2026-06-03', '2026-06-04', '2026-06-05'])
    expect(g.weeks[4].map((c) => c.date)).toEqual(['2026-06-29', '2026-06-30', '2026-07-01', '2026-07-02', '2026-07-03'])
    expect(cell('2026-07-01').inMonth).toBe(false)
    expect(g.weeks.flat().every((c) => c.date && !/-(00|3[2-9])$/.test(c.date))).toBe(true)
  })
  it('a date with rows is traded (gross, trips, not-counted and path flags carried)', () => {
    expect(cell('2026-06-01')).toMatchObject({ kind: 'traded', grossCents: 15000, trips: 4, notCounted: 0, pathUnavailable: false, inMonth: true })
    expect(cell('2026-06-09')).toMatchObject({ kind: 'traded', grossCents: -50000, trips: 5, notCounted: 5, pathUnavailable: true })
  })
  it('a weekday inside the covered range with no rows is "no rows" (a no-trade day OR a missing export), never 0', () => {
    expect(cell('2026-06-04')).toMatchObject({ kind: 'no-rows', grossCents: null, trips: null })
    expect(cell('2026-06-05').kind).toBe('no-rows')
  })
  it('a date outside the covered range is "no export"; a future trade date is "future"; a holiday is "closed"', () => {
    expect(cell('2026-06-10').kind).toBe('no-export') // after the last export, not after today's trade date
    expect(cell('2026-06-12').kind).toBe('no-export') // today itself, nothing imported yet: still "no export", never 0
    expect(cell('2026-06-15').kind).toBe('future') // after today's trade date
    expect(cell('2026-06-19')).toMatchObject({ kind: 'closed', closedKind: 'market-holiday' }) // Juneteenth
    expect(cell('2026-07-03')).toMatchObject({ kind: 'closed' }) // Independence Day observed
  })
  it('totals describe the month: traded days, gross of the rows shown, trips, and the counts of each uncertain kind', () => {
    expect(g.totals).toEqual({ traded: 5, grossCents: -10000, trips: 22, noRows: 2, noExport: 3, closed: 1, future: 11, outside: 0 }) // 22 weekdays in June 2026
  })
  it('a month with nothing covered reads no-export everywhere (no rows invented), past the last export', () => {
    const m = monthGrid({ month: '2026-05', days, coverage, tradeDate: '2026-06-09' })
    expect(m.weeks.flat().filter((c) => c.inMonth).every((c) => c.kind === 'no-export' || c.kind === 'closed')).toBe(true)
    expect(m.totals.traded).toBe(0)
    expect(m.totals.grossCents).toBeNull()
  })
  it('weekend trade dates with rows (possible only through an unusual export) are listed apart, not dropped', () => {
    const odd = monthGrid({ month: '2026-06', days: [...days, { day: '2026-06-06', grossCents: 100, trips: 1, notCounted: 0, pathUnavailable: false }], coverage, tradeDate: '2026-06-12' })
    expect(odd.weekendRows).toEqual([{ day: '2026-06-06', grossCents: 100, trips: 1 }])
    expect(odd.totals.traded).toBe(6)
  })
  it('with a range, dates outside it are "outside" (no figure), and the month totals reconcile to the rows inside it', () => {
    const r = monthGrid({ month: '2026-06', days, coverage, tradeDate: '2026-06-12', bounds: { from: '2026-06-02', to: '2026-06-08' } })
    expect(r.weeks.flat().find((c) => c.date === '2026-06-01')).toMatchObject({ kind: 'outside', grossCents: null })
    expect(r.weeks.flat().find((c) => c.date === '2026-06-09').kind).toBe('outside')
    expect(r.totals).toMatchObject({ traded: 3, grossCents: 2500 + 7500 + 15000, trips: 13, noRows: 2 })
  })
  it('monthsBetween / shiftMonth / monthLabel walk the covered months', () => {
    expect(monthsBetween('2026-04-20', '2026-06-09')).toEqual(['2026-04', '2026-05', '2026-06'])
    expect(monthsBetween(null, null)).toEqual([])
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(monthLabel('2026-06')).toBe('June 2026')
  })
})
