import { describe, it, expect } from 'vitest'
import { marketDay, marketDayAt, nextTradingDay, etDateOf, inTradingWindow, UNSCHEDULED_CLOSURES, COVERAGE } from './marketCalendar.js'
import { NO_RECORD, HOLIDAY_GTH, EARLY_CLOSE } from '../feed/vixCalendar.js'

describe('marketDay — regular full trading days only', () => {
  it('an ordinary weekday is open', () => {
    expect(marketDay('2026-10-21')).toEqual({ date: '2026-10-21', status: 'open', kind: 'regular', reason: '' })
  })
  it('weekends are closed (also outside the calendar)', () => {
    expect(marketDay('2026-10-17')).toMatchObject({ status: 'closed', kind: 'weekend' })
    expect(marketDay('2026-10-18')).toMatchObject({ status: 'closed', kind: 'weekend' })
    expect(marketDay('2028-01-01')).toMatchObject({ status: 'closed', kind: 'weekend' })
  })
  it('every listed holiday, market holiday and early-close day is closed all day', () => {
    for (const d of NO_RECORD) if (marketDay(d).kind !== 'weekend') expect(marketDay(d)).toMatchObject({ status: 'closed', kind: 'holiday' })
    for (const d of HOLIDAY_GTH) expect(marketDay(d)).toMatchObject({ status: 'closed', kind: 'market-holiday' })
    for (const d of EARLY_CLOSE) expect(marketDay(d)).toMatchObject({ status: 'closed', kind: 'early-close' })
  })
  it('2026 named days', () => {
    expect(marketDay('2026-11-26').kind).toBe('market-holiday') // Thanksgiving
    expect(marketDay('2026-11-27').kind).toBe('early-close')
    expect(marketDay('2026-12-24').kind).toBe('early-close')
    expect(marketDay('2026-12-25').kind).toBe('holiday')
    expect(marketDay('2026-04-03').kind).toBe('holiday') // Good Friday
    expect(marketDay('2026-07-03').kind).toBe('market-holiday') // Independence Day observed
  })
  it('a listed unscheduled closure is closed', () => {
    expect(UNSCHEDULED_CLOSURES.has('2025-01-09')).toBe(true)
    expect(marketDay('2025-01-09')).toMatchObject({ status: 'closed', kind: 'unscheduled' })
  })
  it('a weekday outside COVERAGE is unavailable (never assumed open)', () => {
    expect(COVERAGE).toEqual({ from: '2025-01-01', to: '2027-12-31' })
    expect(marketDay('2028-01-03')).toMatchObject({ status: 'unavailable', kind: 'uncovered' })
    expect(marketDay('2024-12-31')).toMatchObject({ status: 'unavailable', kind: 'uncovered' })
  })
  it('an unreadable date is unavailable', () => {
    for (const d of [null, undefined, '', '2026-13-01x', '2026/10/21', 20261021, '2026-02-30', '2026-04-31', '2026-06-31', '2026-13-01', '2026-00-10']) {
      expect(marketDay(d).status, String(d)).toBe('unavailable')
    }
  })
  it('every weekday of 2025–2026 is open unless it is listed', () => {
    const listed = new Set([...NO_RECORD, ...HOLIDAY_GTH, ...EARLY_CLOSE, ...UNSCHEDULED_CLOSURES])
    for (let t = Date.parse('2025-01-01T00:00:00Z'); t <= Date.parse('2026-12-31T00:00:00Z'); t += 86400000) {
      const d = new Date(t).toISOString().slice(0, 10)
      const w = new Date(t).getUTCDay()
      const want = w === 0 || w === 6 || listed.has(d) ? 'closed' : 'open'
      expect(marketDay(d).status, d).toBe(want)
    }
  })
})

describe('etDateOf / marketDayAt — the ET calendar date of the instant (DST-safe)', () => {
  it('uses the ET date, not the UTC date', () => {
    expect(etDateOf(Date.parse('2026-10-17T03:30:00Z'))).toBe('2026-10-16') // Fri 23:30 EDT
    expect(marketDayAt(Date.parse('2026-10-17T03:30:00Z')).status).toBe('open')
    expect(etDateOf(Date.parse('2026-01-17T04:59:00Z'))).toBe('2026-01-16') // Fri 23:59 EST
    expect(etDateOf(Date.parse('2026-01-17T05:00:00Z'))).toBe('2026-01-17')
  })
})

describe('nextTradingDay', () => {
  it('skips weekends and listed days', () => {
    expect(nextTradingDay('2026-10-16')).toBe('2026-10-19')
    expect(nextTradingDay('2026-11-25')).toBe('2026-11-30') // Thanksgiving + early-close Friday + weekend
    expect(nextTradingDay('2026-12-23')).toBe('2026-12-28')
  })
  it('null when the walk leaves the calendar', () => {
    expect(nextTradingDay('2027-12-31')).toBeNull()
  })
})

describe('inTradingWindow — retrospective classification only', () => {
  it('10:00:00 in, 14:59:59 in, 15:00:00 out, 09:59:59 out (EDT and EST)', () => {
    expect(inTradingWindow(Date.parse('2026-10-14T13:59:59Z'))).toBe(false)
    expect(inTradingWindow(Date.parse('2026-10-14T14:00:00Z'))).toBe(true)
    expect(inTradingWindow(Date.parse('2026-10-14T18:59:59Z'))).toBe(true)
    expect(inTradingWindow(Date.parse('2026-10-14T19:00:00Z'))).toBe(false)
    expect(inTradingWindow(Date.parse('2026-01-14T15:00:00Z'))).toBe(true)
    expect(inTradingWindow(Date.parse('2026-01-14T14:59:59Z'))).toBe(false)
  })
  it('false on closed days, null when the calendar cannot say', () => {
    expect(inTradingWindow(Date.parse('2026-11-27T16:00:00Z'))).toBe(false)
    expect(inTradingWindow(Date.parse('2026-10-17T16:00:00Z'))).toBe(false)
    expect(inTradingWindow(Date.parse('2028-01-03T16:00:00Z'))).toBeNull()
    expect(inTradingWindow(NaN)).toBeNull()
  })
})
