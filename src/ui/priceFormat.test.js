import { describe, it, expect } from 'vitest'
import { fmtFillPrice, fmtAvgPrice, fmtAvgPair, tickDecimals, rootForPrice } from './priceFormat.js'
import { ROOTS, INSTRUMENTS } from '../instruments/registry.js'

describe('price display formatter (presentation only)', () => {
  it('resolves the root from a contract, a root or a Journal instrument; never guesses', () => {
    expect(rootForPrice('MESZ26')).toBe('MES')
    expect(rootForPrice('ESM6')).toBe('ES')
    expect(rootForPrice('MES 12-26')).toBe('MES')
    expect(rootForPrice('SILZ6')).toBe('SIL')
    expect(rootForPrice('nq')).toBe('NQ')
    expect(rootForPrice('XYZ9')).toBe(null)
    expect(rootForPrice(null)).toBe(null)
  })

  it('every one of the 16 supported contracts: a fill shows its tick precision, an average at most 2 more decimals', () => {
    expect(ROOTS.length).toBe(16)
    for (const r of ROOTS) {
      const t = INSTRUMENTS[r].tick
      const d = tickDecimals(r)
      const fill = 1234 + 7 * t
      const shown = fmtFillPrice(r, fill)
      expect((shown.split('.')[1] || '').length).toBe(d)
      expect(Number(shown.replace(/,/g, ''))).toBeCloseTo(fill, 9)
      const avg = 1234 + t / 3
      const a = fmtAvgPrice(r, avg)
      const dec = (a.split('.')[1] || '').length
      expect(dec).toBeGreaterThanOrEqual(d)
      expect(dec).toBeLessThanOrEqual(Math.min(6, d + 2))
    }
  })

  it('ES / MES: the scale-in average no longer prints 6000.666666666667', () => {
    expect(fmtAvgPrice('MESZ26', (6000 + 2 * 6001) / 3)).toBe('6,000.6667')
    expect(fmtAvgPrice('ESM6', 6000.5)).toBe('6,000.50') // an average ON the grid keeps the tick precision
    expect(fmtAvgPrice('ES', 6000)).toBe('6,000.00')
    expect(fmtFillPrice('MESZ26', 6001.25)).toBe('6,001.25')
    expect(fmtFillPrice('ESM6', 6000.2499999999)).toBe('6,000.25') // a float artefact never shows (and never rounds down a tick)
    expect(fmtAvgPair('MES', 6000.6666666667, 6004.6666666667)).toBe('6,000.6667 → 6,004.6667')
  })

  it('NQ / MNQ', () => {
    expect(fmtFillPrice('NQZ6', 21450.75)).toBe('21,450.75')
    expect(fmtAvgPrice('MNQZ6', (21450.75 + 21451) / 2)).toBe('21,450.875')
    expect(fmtAvgPrice('MNQ', 21450.75 + 0.25 / 3)).toBe('21,450.8333')
  })

  it('gold, silver, oil, natural gas (3- and 2-decimal ticks, and 0.1)', () => {
    expect(fmtFillPrice('GCZ6', 2650.1)).toBe('2,650.1')
    expect(fmtAvgPrice('MGCZ6', 2650.1 + 0.1 / 3)).toBe('2,650.133')
    expect(fmtFillPrice('SIZ6', 31.255)).toBe('31.255')
    expect(fmtAvgPrice('SILZ6', (31.255 + 31.26 + 31.26) / 3)).toBe('31.25833')
    expect(fmtFillPrice('CLZ6', 68.6)).toBe('68.60')
    expect(fmtAvgPrice('MCLZ6', (68.6 + 68.61 + 68.61) / 3)).toBe('68.6067')
    expect(fmtFillPrice('NGZ6', 3.125)).toBe('3.125')
    expect(fmtAvgPrice('MNGZ6', (3.125 + 3.126 + 3.126) / 3)).toBe('3.12567')
  })

  it('negative prices keep a true minus; -0 reads 0', () => {
    expect(fmtFillPrice('CLK0', -37.63)).toBe('−37.63')
    expect(fmtAvgPrice('CL', -37.635)).toBe('−37.635')
    expect(fmtFillPrice('CL', -0)).toBe('0.00')
    expect(fmtAvgPrice('ES', -0.00001)).toBe('0.00')
  })

  it('missing or unreadable values read —; an unknown symbol gets 2 to 4 decimals, nothing guessed', () => {
    for (const v of [null, undefined, '', NaN, Infinity, 'abc']) { expect(fmtFillPrice('ES', v)).toBe('—'); expect(fmtAvgPrice('ES', v)).toBe('—') }
    expect(fmtFillPrice('XYZ9', 12.5)).toBe('12.50')
    expect(fmtAvgPrice(null, 12.123456)).toBe('12.1235')
    expect(fmtFillPrice('ES', '6000.25')).toBe('6,000.25') // a numeric string as stored by older Journal records
  })

  it('floating-point edges round once, at the shown precision', () => {
    expect(fmtFillPrice('ES', 0.1 + 0.2)).toBe('0.30')
    expect(fmtAvgPrice('ES', 1.005)).toBe('1.005')
    expect(fmtAvgPrice('ES', 6000.99999)).toBe('6,001.00')
    expect(fmtFillPrice('YM', 44012)).toBe('44,012')
    expect(fmtAvgPrice('YM', 44012 + 1 / 3)).toBe('44,012.33')
  })
})
