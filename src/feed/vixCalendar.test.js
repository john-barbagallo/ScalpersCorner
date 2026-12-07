// VIX reference-date contract (vixStatus.js header; design note §8): for ES trade date T, the reference is Cboe's
// daily VIX row for the last calendar day before T that has a row. Times below are ET; the trade date comes from the
// app's own 18:00 ET roll (sessionKeyAt), so these walk the real boundaries.
import { describe, it, expect } from 'vitest'
import { hasVixRecord, sessionKind, lastVixDayBefore, COVERAGE, NO_RECORD, HOLIDAY_GTH } from './vixCalendar.js'
import { vixReading, canConfirm, expectedCloseFor } from './vixStatus.js'
import { sessionKeyAt } from '../session/entries.js'

const ok = (date, value = 18) => ({ status: 'ok', data: { value, date, asOf: '2026-10-19T20:00:00Z' } })
// EDT (UTC-4) instants for October 2026
const et = (day, hhmm) => Date.parse(`2026-10-${day}T${hhmm}:00-04:00`)
const at = (ms, fileLastRow) => { const T = sessionKeyAt(ms); return { T, r: vixReading(ok(fileLastRow), T) } }

describe('the boundary walk: Friday close -> Sunday 18:00 -> Monday RTH -> Monday close -> Monday evening', () => {
  it('Fri 15:00 (trade date Fri 10-16): reference is Thu 10-15', () => {
    const { T, r } = at(et(16, '15:00'), '10/15/2026')
    expect(T).toBe('2026-10-16')
    expect(r).toMatchObject({ status: 'latest', expected: '2026-10-15' })
  })
  it('Fri 17:30, Cboe published Friday early: Friday\'s row is the NEXT trade date\'s — "early", not usable now', () => {
    const { r } = at(et(16, '17:30'), '10/16/2026')
    expect(r.status).toBe('early')
    expect(canConfirm(r)).toBe(false)
  })
  it('Fri 18:00 roll (trade date Sat 10-17) before publication (~21:11): not updated, never Thursday\'s', () => {
    const { T, r } = at(et(16, '18:00'), '10/15/2026')
    expect(T).toBe('2026-10-17')
    expect(r).toMatchObject({ status: 'not-updated', expected: '2026-10-16', behind: 1 })
  })
  it('Fri 21:30 after publication: Friday\'s close is the reference', () => {
    expect(at(et(16, '21:30'), '10/16/2026').r.status).toBe('latest')
  })
  it('Sun 18:00 (trade date Mon 10-19): Friday\'s close', () => {
    const { T, r } = at(et(18, '18:00'), '10/16/2026')
    expect(T).toBe('2026-10-19')
    expect(r).toMatchObject({ status: 'latest', expected: '2026-10-16' })
  })
  it('Mon 10:00 RTH: still Friday\'s close', () => {
    expect(at(et(19, '10:00'), '10/16/2026').r).toMatchObject({ status: 'latest', expected: '2026-10-16' })
  })
  it('Mon 16:30 after the close, before the roll: Friday\'s close still applies; Monday\'s row (if out early) is "early"', () => {
    expect(at(et(19, '16:30'), '10/16/2026').r.status).toBe('latest')
    expect(at(et(19, '17:59'), '10/19/2026').r.status).toBe('early')
  })
  it('Mon 18:00 roll (trade date Tue 10-20) during the publication delay: not updated — Friday is never used for Tuesday', () => {
    const { T, r } = at(et(19, '18:00'), '10/16/2026')
    expect(T).toBe('2026-10-20')
    expect(r).toMatchObject({ status: 'not-updated', expected: '2026-10-19', behind: 1 })
    expect(canConfirm(r)).toBe(false)
  })
  it('Mon 21:15 after publication: Monday\'s close for Tuesday', () => {
    expect(at(et(19, '21:15'), '10/19/2026').r).toMatchObject({ status: 'latest', expected: '2026-10-19' })
  })
  it('never a future close: a row dated after the trade date is invalid', () => {
    expect(vixReading(ok('10/21/2026'), '2026-10-20')).toMatchObject({ status: 'invalid', reason: 'future' })
  })
})

describe('DST: the 18:00 ET roll on both sides of both 2026 changes', () => {
  it('spring forward (Sun 2026-03-08): Fri 18:00 EST and Sun 18:00 EDT roll correctly; Monday uses Friday', () => {
    expect(sessionKeyAt(Date.parse('2026-03-06T22:59:00Z'))).toBe('2026-03-06') // Fri 17:59 EST
    expect(sessionKeyAt(Date.parse('2026-03-06T23:00:00Z'))).toBe('2026-03-07') // Fri 18:00 EST
    expect(sessionKeyAt(Date.parse('2026-03-08T21:59:00Z'))).toBe('2026-03-08') // Sun 17:59 EDT
    expect(sessionKeyAt(Date.parse('2026-03-08T22:00:00Z'))).toBe('2026-03-09') // Sun 18:00 EDT
    expect(vixReading(ok('03/06/2026'), sessionKeyAt(Date.parse('2026-03-09T14:00:00Z'))).status).toBe('latest')
    // Mon 18:00 EDT (first EDT weekday roll): Tuesday needs Monday's row
    expect(vixReading(ok('03/06/2026'), sessionKeyAt(Date.parse('2026-03-09T22:00:00Z')))).toMatchObject({ status: 'not-updated', expected: '2026-03-09' })
  })
  it('fall back (Sun 2026-11-01): Sun 18:00 EST rolls to Monday, which uses Friday 10-30', () => {
    expect(sessionKeyAt(Date.parse('2026-11-01T22:59:00Z'))).toBe('2026-11-01') // Sun 17:59 EST
    expect(sessionKeyAt(Date.parse('2026-11-01T23:00:00Z'))).toBe('2026-11-02') // Sun 18:00 EST
    expect(expectedCloseFor('2026-11-02')).toBe('2026-10-30')
  })
})

describe('holidays (Cboe U.S. Options schedule 2026, checked against the VIX history file)', () => {
  it('MLK Mon 2026-01-19 — ES trades, SPX/VIX regular hours closed, overnight session to 11:30: the file has a row', () => {
    expect(hasVixRecord('2026-01-19')).toBe(true)
    expect(sessionKind('2026-01-19')).toBe('holiday-gth')
    // trade date Mon 01-19 (the holiday) uses Fri 01-16; Tue 01-20 uses the holiday-session row, labelled as such
    expect(expectedCloseFor('2026-01-19')).toBe('2026-01-16')
    expect(expectedCloseFor('2026-01-20')).toBe('2026-01-19')
    expect(vixReading(ok('01/19/2026'), '2026-01-20')).toMatchObject({ status: 'latest', kind: 'holiday-gth' })
    expect(vixReading(ok('01/16/2026'), '2026-01-20')).toMatchObject({ status: 'not-updated', behind: 1 })
  })
  it('Good Friday 2026-04-03 — no session, no row: Monday 04-06 (and the weekend keys) use Thursday 04-02', () => {
    expect(hasVixRecord('2026-04-03')).toBe(false)
    for (const T of ['2026-04-04', '2026-04-05', '2026-04-06']) expect(expectedCloseFor(T)).toBe('2026-04-02')
    expect(vixReading(ok('04/02/2026'), '2026-04-06').status).toBe('latest')
  })
  it('a row on a day the calendar says has no session -> calendar mismatch, fail closed', () => {
    const r = vixReading(ok('04/03/2026'), '2026-04-06')
    expect(r.status).toBe('mismatch')
    expect(canConfirm(r)).toBe(false)
  })
  it('New Year 2026-01-01: Fri 01-02 uses Wed 2025-12-31', () => {
    expect(expectedCloseFor('2026-01-02')).toBe('2025-12-31')
  })
  it('Thanksgiving 2026: Thu 11-26 is a holiday session (row), Fri 11-27 is an early close (row)', () => {
    expect(sessionKind('2026-11-26')).toBe('holiday-gth')
    expect(sessionKind('2026-11-27')).toBe('early-close')
    expect(expectedCloseFor('2026-11-30')).toBe('2026-11-27')
  })
  it('Christmas Fri 2026-12-25 (no row): Mon 12-28 uses Christmas Eve, an early close', () => {
    expect(expectedCloseFor('2026-12-28')).toBe('2026-12-24')
    expect(vixReading(ok('12/24/2026'), '2026-12-28')).toMatchObject({ status: 'latest', kind: 'early-close' })
  })
  it('beyond the calendar\'s coverage the reference is unknown: never confirmable', () => {
    expect(COVERAGE.to).toBe('2027-12-31')
    expect(expectedCloseFor('2028-01-03')).toBeNull()
    const r = vixReading(ok('12/31/2027'), '2028-01-03')
    expect(r.status).toBe('unverifiable')
    expect(canConfirm(r)).toBe(false)
    expect(expectedCloseFor('2028-01-01')).toBe('2027-12-31') // the walk back stays inside coverage
  })
  it('the calendar matches the Cboe file: weekdays without a row 2025-01-01..2026-10-16 are exactly NO_RECORD', () => {
    // derived from VIX_History.csv fetched 2026-10-19 (rows absent on these weekdays only)
    const absentInFile = ['2025-01-01', '2025-04-18', '2025-12-25', '2026-01-01', '2026-04-03']
    const fromCalendar = []
    for (let d = Date.parse('2025-01-01T00:00:00Z'); d <= Date.parse('2026-10-16T00:00:00Z'); d += 86400000) {
      const iso = new Date(d).toISOString().slice(0, 10)
      const w = new Date(d).getUTCDay()
      if (w !== 0 && w !== 6 && !hasVixRecord(iso)) fromCalendar.push(iso)
    }
    expect(fromCalendar).toEqual(absentInFile)
    expect([...NO_RECORD].filter((d) => d <= '2026-10-16')).toEqual(absentInFile)
    for (const d of HOLIDAY_GTH) expect(hasVixRecord(d)).toBe(true) // holiday sessions have rows
  })
  it('lastVixDayBefore never returns the trade date itself or a later day', () => {
    for (const T of ['2026-01-19', '2026-04-06', '2026-07-06', '2026-10-20']) expect(lastVixDayBefore(T) < T).toBe(true)
  })
})
