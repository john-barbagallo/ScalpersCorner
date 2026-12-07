import { describe, it, expect } from 'vitest'
import { parseMoneyCents, parseDurationSec, symbolRoot, detectVariant, REPORT_VARIANTS, compareIds } from './performance.js'
import { SYNTHETIC_CSV, HEADER, BODY, toCsv, parse, row } from '../test/fixtures/review/fixtures.js'

describe('parseMoneyCents — Tradovate formats, no silent coercion', () => {
  it.each([
    ['$300.00', 30000], ['$(225.00)', -22500], ['(225.00)', -22500], ['-$225.00', -22500], ['$-225.00', -22500],
    ['$1,575.00', 157500], ['300', 30000], ['-12.5', -1250], ['$0.00', 0], ['$(0.00)', 0], [' $12.34 ', 1234],
  ])('%s -> %i cents', (s, c) => expect(parseMoneyCents(s).value).toBe(c))
  it.each(['', 'abc', '$1,57.00', '$12.345', '--5', '$(-5.00)', '1.2.3', '$', '12,3456'])('rejects %s', (s) => {
    expect(parseMoneyCents(s).error).toBeTruthy()
  })
})

describe('small parsers', () => {
  it('duration', () => {
    expect(parseDurationSec('1h 7min 38sec')).toBe(4058)
    expect(parseDurationSec('16min 26sec')).toBe(986)
    expect(parseDurationSec('45sec')).toBe(45)
    expect(parseDurationSec('1 fortnight')).toBeNull()
  })
  it('symbol root', () => {
    expect(symbolRoot('ESZ6')).toBe('ES')
    expect(symbolRoot('MESH6')).toBe('MES')
    expect(symbolRoot('ES')).toBeNull()
  })
  it('numeric fill-id order (longer = larger)', () => {
    expect(compareIds('99', '100')).toBeLessThan(0)
    expect(compareIds('900000000102', '900000000096')).toBeGreaterThan(0)
  })
})

describe('detectVariant', () => {
  const cols = REPORT_VARIANTS[0].columns
  it('accepts the exact header in any order, warns on extras', () => {
    expect(detectVariant([...cols].reverse()).variant.id).toBe('tradovate-performance-v1')
    expect(detectVariant([...cols, 'account']).extra).toEqual(['account'])
  })
  it('rejects missing and duplicate columns with the column named', () => {
    expect(detectVariant(cols.filter((c) => c !== 'pnl')).error).toMatch(/Missing: pnl/)
    expect(detectVariant([...cols, 'qty']).error).toMatch(/repeats the column "qty"/)
  })
})

describe('parsePerformanceCsv — the synthetic fixture', () => {
  const r = parse(SYNTHETIC_CSV)
  it('reads every row as a matched lot with provenance', () => {
    expect(r.ok).toBe(true)
    expect(r.rowCount).toBe(14)
    expect(r.lots).toHaveLength(14)
    const big = r.lots.find((l) => l.lotKey === '900000000119|900000000118')
    expect(big).toMatchObject({ direction: 'short', qty: 3, grossCents: 150000, reportedPnlCents: 150000, symbol: 'ESH6', root: 'ES' })
    expect(big.source).toMatchObject({ fileName: 'perf.csv', line: 12 })
    expect(big.source.text).toContain('"$1,500.00"')
  })
  it('gross recomputed from prices equals the file pnl on every row', () => {
    for (const l of r.lots) expect(l.grossCents).toBe(l.reportedPnlCents)
  })
  it('MES uses $5/pt, ES $50/pt', () => {
    expect(r.lots.find((l) => l.symbol === 'MESH6').grossCents).toBe(500)
  })
  it('CRLF gives the identical lots (except the source text)', () => {
    const crlf = parse(toCsv(BODY, '\r\n'))
    expect(crlf.ok).toBe(true)
    const strip = (ls) => ls.map(({ source, ...l }) => ({ ...l, line: source.line }))
    expect(strip(crlf.lots)).toEqual(strip(r.lots))
  })
})

describe('parsePerformanceCsv — rejection is whole-file and row-numbered', () => {
  const bad = (rows) => parse(toCsv(rows))
  it('requires an account label and a real time zone', () => {
    expect(parse(SYNTHETIC_CSV, { accountLabel: ' ' }).errors[0].message).toMatch(/account label/)
    expect(parse(SYNTHETIC_CSV, { timeZone: '' }).errors[0].message).toMatch(/time zone/)
    expect(parse(SYNTHETIC_CSV, { timeZone: 'Nowhere/City' }).ok).toBe(false)
    expect(parse(SYNTHETIC_CSV, { accountLabel: 'A|B' }).errors[0].message).toMatch(/cannot contain "\|"/)
  })
  it('an unsupported header names what is missing', () => {
    const r = parse('symbol,qty\nES,1\n')
    expect(r.ok).toBe(false)
    expect(r.errors[0].message).toMatch(/Missing: .*buyFillId/)
  })
  it('one bad row rejects the whole file, citing its line; nothing is imported', () => {
    const rows = [...BODY]
    rows[3] = rows[3].replace('5010.00', '50x0.00')
    const r = bad(rows)
    expect(r.ok).toBe(false)
    expect(r.lots).toEqual([])
    expect(r.errors).toEqual([expect.objectContaining({ line: 5, message: expect.stringMatching(/buyPrice: unreadable price/) })])
  })
  it.each([
    ['a field count mismatch', (x) => x + ',extra', /has 14 fields/],
    ['zero quantity', (x) => x.replace(',1,5009.00', ',0,5009.00'), /quantity/],
    ['a bad timestamp', (x) => x.replace('03/03/2026 10:10:00', '2026-03-03 10:10'), /boughtTimestamp: unreadable timestamp/],
    ['an off-tick price', (x) => x.replace('5009.00', '5009.10'), /tick grid/],
    ['an unsupported instrument', (x) => x.replace('ESH6', 'ZBH6'), /unsupported instrument "ZBH6"/],
    ['a blank pnl', (x) => x.replace('$(75.00)', ''), /pnl: blank amount/],
    ['the same fill on both sides', (x) => x.replace('900000000107', '900000000106'), /same fill/],
  ])('%s', (_, mutate, re) => {
    const rows = [...BODY]
    rows[4] = mutate(rows[4]) // the 900000000106 / 107 row
    const r = bad(rows)
    expect(r.ok).toBe(false)
    expect(r.errors[0].line).toBe(6)
    expect(r.errors[0].message).toMatch(re)
  })
  it('a timestamp in the spring-forward gap is rejected, not shifted', () => {
    const r = bad([row({ buy: '1', sell: '2', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: '03/08/2026 02:10:00', st: '03/08/2026 03:20:00' })])
    expect(r.ok).toBe(false)
    expect(r.errors[0].message).toMatch(/does not exist in America\/New_York/)
  })
  it('an ambiguous fall-back timestamp imports with a warning', () => {
    const r = bad([row({ buy: '1', sell: '2', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: '11/01/2026 01:10:00', st: '11/01/2026 01:20:00', dur: '10min 0sec' })])
    expect(r.ok).toBe(true)
    expect(r.warnings.some((w) => /occurs twice/.test(w.message))).toBe(true)
  })
})

describe('parsePerformanceCsv — direction and warnings', () => {
  it('long when bought first, short when sold first', () => {
    const r = parse(SYNTHETIC_CSV)
    expect(r.lots.find((l) => l.lotKey === '900000000104|900000000105').direction).toBe('long')
    expect(r.lots.find((l) => l.lotKey === '900000000115|900000000114').direction).toBe('short')
  })
  it('same-second lot: direction from fill-id order, flagged provisional', () => {
    const r = parse(toCsv([row({ buy: '5', sell: '7', bp: '5000.00', sp: '5000.25', pnl: '$12.50', bt: '03/03/2026 10:00:00', st: '03/03/2026 10:00:00', dur: '0sec' })]))
    expect(r.ok).toBe(true)
    expect(r.lots[0]).toMatchObject({ direction: 'long', directionFromIdOrder: true })
    expect(r.warnings[0].message).toMatch(/same second/)
  })
  it('a pnl that disagrees with prices is NOT an import error — it is a reconciliation failure (shown, not hidden)', () => {
    const rows = [...BODY]
    rows[3] = rows[3].replace('$(100.00)', '$(90.00)')
    const r = parse(toCsv(rows))
    expect(r.ok).toBe(true)
    const l = r.lots.find((x) => x.lotKey === '900000000104|900000000105')
    expect([l.grossCents, l.reportedPnlCents]).toEqual([-10000, -9000])
  })
  it('a duration that disagrees with the timestamps is a warning', () => {
    const r = parse(toCsv([BODY[3].replace('2min 30sec', '9min 0sec')]))
    expect(r.ok).toBe(true)
    expect(r.warnings[0].message).toMatch(/disagrees/)
  })
  it('header only -> zero lots, ok', () => {
    const r = parse(HEADER + '\n')
    expect(r).toMatchObject({ ok: true, rowCount: 0, lots: [] })
  })
  it('empty file is rejected', () => {
    expect(parse('').ok).toBe(false)
  })
})
