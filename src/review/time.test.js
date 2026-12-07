import { describe, it, expect } from 'vitest'
import { parseWallClock, wallClockToInstant, tradingDayOf, etCalendarDayOf, isValidTimeZone } from './time.js'
import { sha256Hex } from './sha256.js'

const inst = (s, tz = 'America/New_York') => wallClockToInstant(parseWallClock(s), tz)

describe('parseWallClock — strict MM/DD/YYYY HH:MM:SS', () => {
  it('accepts the report format', () => {
    expect(parseWallClock('10/07/2026 18:37:42')).toEqual({ y: 2026, mo: 10, d: 7, h: 18, mi: 37, s: 42 })
  })
  it.each(['', '2026-10-07 18:37:42', '10/07/2026 6:37:42 PM', '02/30/2026 10:00:00', '13/01/2026 10:00:00', '10/07/2026 24:00:00', null])(
    'rejects %s', (s) => expect(parseWallClock(s)).toBeNull())
})

describe('wallClockToInstant — explicit zone, DST-safe, never the computer zone', () => {
  it('EST in winter (-5) and EDT in summer (-4)', () => {
    expect(inst('01/15/2026 10:00:00').ms).toBe(Date.UTC(2026, 0, 15, 15, 0, 0))
    expect(inst('07/15/2026 10:00:00').ms).toBe(Date.UTC(2026, 6, 15, 14, 0, 0))
  })
  it('other zones are honoured (Chicago, UTC)', () => {
    expect(inst('07/15/2026 09:00:00', 'America/Chicago').ms).toBe(Date.UTC(2026, 6, 15, 14, 0, 0))
    expect(inst('07/15/2026 09:00:00', 'UTC').ms).toBe(Date.UTC(2026, 6, 15, 9, 0, 0))
  })
  it('spring-forward gap is NONEXISTENT (2026-03-08 02:30 ET)', () => {
    const r = inst('03/08/2026 02:30:00')
    expect(r.nonexistent).toBe(true)
    expect(r.ms).toBeNull()
  })
  it('fall-back hour is AMBIGUOUS — earlier instant, flagged (2026-11-01 01:30 ET)', () => {
    const r = inst('11/01/2026 01:30:00')
    expect(r.ambiguous).toBe(true)
    expect(r.ms).toBe(Date.UTC(2026, 10, 1, 5, 30, 0)) // EDT reading
  })
  it('validates zone names', () => {
    expect(isValidTimeZone('America/New_York')).toBe(true)
    expect(isValidTimeZone('Mars/Olympus')).toBe(false)
  })
})

describe('trading day vs calendar day (18:00 ET roll, reused from the gates)', () => {
  it('17:59:59 stays, 18:00:00 rolls to the next trade date', () => {
    expect(tradingDayOf(inst('10/07/2026 17:59:59').ms)).toBe('2026-10-07')
    expect(tradingDayOf(inst('10/07/2026 18:00:00').ms)).toBe('2026-10-08')
  })
  it('a Sunday-evening open (just after the March DST change) belongs to Monday', () => {
    const ms = inst('03/08/2026 18:15:00').ms
    expect(tradingDayOf(ms)).toBe('2026-03-09')
    expect(etCalendarDayOf(ms)).toBe('2026-03-08')
  })
  it('a midnight crossing changes the calendar day but not the trading day', () => {
    const a = inst('10/07/2026 23:50:00').ms, b = inst('10/08/2026 00:10:00').ms
    expect(tradingDayOf(a)).toBe(tradingDayOf(b))
    expect(etCalendarDayOf(a)).not.toBe(etCalendarDayOf(b))
  })
})

describe('sha256Hex', () => {
  it('matches the FIPS test vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1')
  })
})
