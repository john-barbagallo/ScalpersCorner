import { describe, it, expect } from 'vitest'
import { parseCloseDate, expectedCloseFor, vixReading, canConfirm, VIX_PLAUSIBLE } from './vixStatus.js'
import { sessionKeyAt } from '../session/entries.js'

const ok = (value, date, asOf = '2026-10-19T20:02:11.743Z') => ({ status: 'ok', data: { value, date, asOf } })

describe('parseCloseDate', () => {
  it('reads the Cboe MM/DD/YYYY form and ISO dates', () => {
    expect(parseCloseDate('10/16/2026')).toBe('2026-10-16')
    expect(parseCloseDate('2026-10-16')).toBe('2026-10-16')
  })
  it('rejects missing, malformed and impossible dates', () => {
    for (const s of [undefined, null, '', '16/10/2026', '2026-02-30', '13/01/2026', '10/16/26', 'yesterday']) expect(parseCloseDate(s)).toBeNull()
  })
})

describe('expectedCloseFor — the regular session that ended before the trade date began', () => {
  it('Tue needs Mon; Mon needs Fri; a weekend day needs Fri', () => {
    expect(expectedCloseFor('2026-10-20')).toBe('2026-10-19')
    expect(expectedCloseFor('2026-10-19')).toBe('2026-10-16')
    expect(expectedCloseFor('2026-10-17')).toBe('2026-10-16')
    expect(expectedCloseFor('2026-10-18')).toBe('2026-10-16')
  })
})

describe('vixReading — what the Session Check may do with the feed', () => {
  it('fresh: the close for this trade date is "latest" and confirmable', () => {
    const r = vixReading(ok(19.99, '10/16/2026'), '2026-10-19')
    expect(r).toMatchObject({ status: 'latest', value: 19.99, closeDate: '2026-10-16', expected: '2026-10-16' })
    expect(r.fetchedAtMs).toBe(Date.parse('2026-10-19T20:02:11.743Z'))
    expect(canConfirm(r)).toBe(true)
  })
  it('delayed publication: after the 18:00 ET roll Cboe has not yet published today\'s close -> not-updated, never confirmable', () => {
    // Mon 2026-10-19 19:30 EDT: trade date is already Tue 10-20, the file still ends at Fri 10-16
    const td = sessionKeyAt(Date.parse('2026-10-19T23:30:00Z'))
    expect(td).toBe('2026-10-20')
    const r = vixReading(ok(19.99, '10/16/2026'), td)
    expect(r).toMatchObject({ status: 'not-updated', expected: '2026-10-19', behind: 1 })
    expect(canConfirm(r)).toBe(false)
  })
  it('stale: a source that stopped updating days ago stays not-updated, with the gap counted in weekdays', () => {
    const r = vixReading(ok(16.46, '10/15/2026'), '2026-10-22')
    expect(r).toMatchObject({ status: 'not-updated', expected: '2026-10-21', behind: 4 })
    expect(canConfirm(r)).toBe(false)
  })
  it('missing source date or fetch time: no date -> invalid; no asOf -> still judged by the close date, fetch time unknown', () => {
    expect(vixReading(ok(19.99, ''), '2026-10-19')).toMatchObject({ status: 'invalid', reason: 'date' })
    expect(vixReading({ status: 'ok', data: { value: 19.99 } }, '2026-10-19')).toMatchObject({ status: 'invalid', reason: 'date' })
    const r = vixReading({ status: 'ok', data: { value: 19.99, date: '10/16/2026' } }, '2026-10-19')
    expect(r).toMatchObject({ status: 'latest', fetchedAtMs: null })
  })
  it('invalid values are never shown as a market condition', () => {
    for (const v of [NaN, Infinity, -3, 0, VIX_PLAUSIBLE.min - 0.01, VIX_PLAUSIBLE.max + 1, 'abc', null]) {
      const r = vixReading(ok(v, '10/16/2026'), '2026-10-19')
      expect(r.status).toBe('invalid')
      expect(canConfirm(r)).toBe(false)
    }
    expect(vixReading(ok(82.69, '10/16/2026'), '2026-10-19').status).toBe('latest') // a real 2020 extreme is plausible
  })
  it('this trade date’s own close (published before the 18:00 roll) is "early" — for the next trade date, never confirmable', () => {
    const r = vixReading(ok(19.99, '10/19/2026'), '2026-10-19')
    expect(r).toMatchObject({ status: 'early', expected: '2026-10-16' })
    expect(canConfirm(r)).toBe(false)
  })
  it('a close dated after the trade date (wrong clock or source) is invalid', () => {
    expect(vixReading(ok(19.99, '10/20/2026'), '2026-10-19')).toMatchObject({ status: 'invalid', reason: 'future' })
  })
  it('network failure, rate limiting, source errors and bad payloads are unavailable — no value is carried', () => {
    expect(vixReading({ status: 'error', error: 'Failed to fetch' }, '2026-10-19')).toEqual({ status: 'unavailable', reason: 'network' })
    expect(vixReading({ status: 'error', error: 'vix-rate-limited' }, '2026-10-19')).toEqual({ status: 'unavailable', reason: 'rate-limited' })
    expect(vixReading({ status: 'error', error: 'vix-http-502' }, '2026-10-19')).toEqual({ status: 'unavailable', reason: 'source-error' })
    expect(vixReading({ status: 'error', error: 'vix-bad-payload' }, '2026-10-19')).toEqual({ status: 'unavailable', reason: 'bad-response' })
    expect(vixReading({ status: 'loading' }, '2026-10-19')).toEqual({ status: 'checking' })
    expect(vixReading({ status: 'off' }, '2026-10-19')).toEqual({ status: 'off' })
  })
  it('weekend: Saturday and Sunday daytime trade dates need Friday\'s close; Sunday 18:00 ET rolls to Monday, still Friday', () => {
    const sat = sessionKeyAt(Date.parse('2026-10-17T15:00:00Z'))
    const sunEve = sessionKeyAt(Date.parse('2026-10-18T22:30:00Z')) // Sun 18:30 EDT
    expect(sunEve).toBe('2026-10-19')
    for (const td of [sat, sunEve]) expect(vixReading(ok(19.99, '10/16/2026'), td).status).toBe('latest')
  })
  it('DST: the 18:00 ET roll decides the trade date on both sides of the November change', () => {
    // Fri 2026-10-30 17:59 EDT (21:59Z) vs 18:00 EDT (22:00Z); Mon 2026-11-02 17:59 EST (22:59Z) vs 18:00 EST (23:00Z)
    expect(sessionKeyAt(Date.parse('2026-10-30T21:59:00Z'))).toBe('2026-10-30')
    expect(sessionKeyAt(Date.parse('2026-10-30T22:00:00Z'))).toBe('2026-10-31')
    expect(sessionKeyAt(Date.parse('2026-11-02T22:59:00Z'))).toBe('2026-11-02')
    expect(sessionKeyAt(Date.parse('2026-11-02T23:00:00Z'))).toBe('2026-11-03')
    expect(vixReading(ok(18, '10/30/2026'), sessionKeyAt(Date.parse('2026-11-02T22:59:00Z'))).status).toBe('latest')
    expect(vixReading(ok(18, '10/30/2026'), sessionKeyAt(Date.parse('2026-11-02T23:00:00Z'))).status).toBe('not-updated')
  })
  it('a holiday is not known here: the day after one reads not-updated (fail closed — the trader sets the bucket)', () => {
    // Thanksgiving Thu 2026-11-26: trade date Fri 11-27 expects Thu's close, the file ends Wed 11-25
    expect(vixReading(ok(17, '11/25/2026'), '2026-11-27')).toMatchObject({ status: 'not-updated', behind: 1 })
  })
})
