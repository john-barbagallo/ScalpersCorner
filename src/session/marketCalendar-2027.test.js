// SC-R1.4 (audit SC-004): the 2027 calendar against the two published schedules, transcribed here separately from the code
// (docs/cockpit2/MARKET_CALENDAR_2027.md): NYSE holidays & hours, and Cboe "2027 Options Holiday Schedule", read 2026-12-02.
import { describe, it, expect } from 'vitest'
import { marketDay, marketDayAt, nextTradingDay, inTradingWindow, COVERAGE } from './marketCalendar.js'
import { NO_RECORD, HOLIDAY_GTH, EARLY_CLOSE, hasVixRecord, sessionKind, lastVixDayBefore } from '../feed/vixCalendar.js'
import { coverageStatus, COVERAGE_WARN_DAYS } from '../feed/calendarCoverage.js'

const NYSE_2027_CLOSED = ['2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24']
const NYSE_2027_EARLY = ['2027-11-26']
const CBOE_2027_NO_SESSION = ['2027-01-01', '2027-03-26', '2027-12-24'] // regular hours None, global hours None
const CBOE_2027_GTH_ONLY = ['2027-01-18', '2027-02-15', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25']
const y27 = (set) => [...set].filter((d) => d.startsWith('2027')).sort()

describe('2027 lists', () => {
  it('equal the two published schedules, which agree with each other', () => {
    expect(COVERAGE).toEqual({ from: '2025-01-01', to: '2027-12-31' })
    expect(y27(NO_RECORD)).toEqual(CBOE_2027_NO_SESSION)
    expect(y27(HOLIDAY_GTH)).toEqual(CBOE_2027_GTH_ONLY)
    expect(y27(EARLY_CLOSE)).toEqual(NYSE_2027_EARLY)
    expect([...CBOE_2027_NO_SESSION, ...CBOE_2027_GTH_ONLY].sort()).toEqual(NYSE_2027_CLOSED)
  })
  it('every 2027 day: weekends and listed days closed, every other weekday open', () => {
    const closed = new Set([...NYSE_2027_CLOSED, ...NYSE_2027_EARLY])
    let open = 0
    for (let t = Date.parse('2027-01-01T00:00:00Z'); t <= Date.parse('2027-12-31T00:00:00Z'); t += 86400000) {
      const d = new Date(t).toISOString().slice(0, 10), w = new Date(t).getUTCDay()
      const want = w === 0 || w === 6 || closed.has(d) ? 'closed' : 'open'
      expect(marketDay(d).status, d).toBe(want)
      if (want === 'open') open++
    }
    expect(open).toBe(250) // 261 weekdays - 10 holidays - 1 early close
  })
  it('neither schedule lists the eve of the observed holidays: ordinary days', () => {
    for (const d of ['2027-07-02', '2027-12-23', '2027-12-31', '2026-12-31']) expect(marketDay(d).kind, d).toBe('regular')
  })
  it('VIX rows: none on New Year, Good Friday and Christmas (observed); a holiday-session row on the others', () => {
    for (const d of CBOE_2027_NO_SESSION) expect(hasVixRecord(d)).toBe(false)
    for (const d of CBOE_2027_GTH_ONLY) expect(sessionKind(d)).toBe('holiday-gth')
    expect(sessionKind('2027-11-26')).toBe('early-close')
  })
})

describe('year boundaries', () => {
  it('2026 into 2027', () => {
    expect(nextTradingDay('2026-12-31')).toBe('2027-01-04')
    expect(lastVixDayBefore('2027-01-04')).toBe('2026-12-31')
    expect(marketDay('2027-01-04').status).toBe('open')
  })
  it('2027 into 2028: fail closed (no 2028 schedule in the calendar)', () => {
    expect(nextTradingDay('2027-12-31')).toBeNull()
    expect(marketDay('2028-01-03')).toMatchObject({ status: 'unavailable', kind: 'uncovered' })
    expect(lastVixDayBefore('2028-01-03')).toBeNull()
    expect(inTradingWindow(Date.parse('2028-01-03T16:00:00Z'))).toBeNull()
  })
})

describe('Eastern time and the 2027 clock changes (2027-03-14, 2027-11-07)', () => {
  const edge = (utcOpen) => { const t = Date.parse(utcOpen); return [inTradingWindow(t - 1000), inTradingWindow(t), inTradingWindow(t + 5 * 3600e3 - 1000), inTradingWindow(t + 5 * 3600e3)] }
  it('the window is 10:00:00 to 14:59:59 ET on both sides of each change', () => {
    expect(edge('2027-03-12T15:00:00Z')).toEqual([false, true, true, false]) // Fri EST
    expect(edge('2027-03-15T14:00:00Z')).toEqual([false, true, true, false]) // Mon EDT
    expect(edge('2027-11-05T14:00:00Z')).toEqual([false, true, true, false]) // Fri EDT
    expect(edge('2027-11-08T15:00:00Z')).toEqual([false, true, true, false]) // Mon EST
  })
  it('the ET date decides, not the UTC date', () => {
    expect(marketDayAt(Date.parse('2027-01-19T04:59:00Z')).date).toBe('2027-01-18') // MLK, 23:59 EST
    expect(marketDayAt(Date.parse('2027-01-19T04:59:00Z')).status).toBe('closed')
    expect(marketDayAt(Date.parse('2027-01-19T05:00:00Z'))).toMatchObject({ date: '2027-01-19', status: 'open' })
  })
  it('a holiday and an early-close day never open the window', () => {
    for (const d of [...NYSE_2027_CLOSED, ...NYSE_2027_EARLY]) expect(inTradingWindow(Date.parse(`${d}T17:00:00Z`)), d).toBe(false)
  })
})

describe('coverageStatus — the expiry is said before it happens', () => {
  it('ok, then warn from COVERAGE_WARN_DAYS, then expired; an unreadable date is never ok', () => {
    expect(COVERAGE_WARN_DAYS).toBe(60)
    expect(coverageStatus('2026-12-02')).toEqual({ state: 'ok', daysLeft: 394, to: '2027-12-31' })
    expect(coverageStatus('2027-11-01')).toEqual({ state: 'ok', daysLeft: 60, to: '2027-12-31' })
    expect(coverageStatus('2027-11-02')).toEqual({ state: 'warn', daysLeft: 59, to: '2027-12-31' })
    expect(coverageStatus('2027-12-31')).toEqual({ state: 'warn', daysLeft: 0, to: '2027-12-31' })
    expect(coverageStatus('2028-01-01')).toEqual({ state: 'expired', daysLeft: -1, to: '2027-12-31' })
    expect(coverageStatus('nope').state).toBe('expired')
    expect(coverageStatus('2027-02-30').state).toBe('expired')
  })
})
