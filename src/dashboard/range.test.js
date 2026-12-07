import { describe, it, expect } from 'vitest'
import { rangeBounds, inRange, customRange, PRESETS, describeRange } from './range.js'

const cov = { firstDay: '2026-03-02', lastDay: '2026-06-09' }

describe('V2.0 dashboard ranges (ES trade dates; the app passes the rolled tradeDate)', () => {
  it('all history = the label\'s covered trade dates', () => {
    expect(rangeBounds({ preset: 'all' }, { tradeDate: '2026-06-09', ...cov })).toEqual({ from: '2026-03-02', to: '2026-06-09' })
  })
  it('this month = the calendar month of TODAY\'S TRADE DATE (after 18:00 ET on Jun 30 the trade date is Jul 1 → July)', () => {
    expect(rangeBounds({ preset: 'month' }, { tradeDate: '2026-06-09', ...cov })).toEqual({ from: '2026-06-01', to: '2026-06-30' })
    expect(rangeBounds({ preset: 'month' }, { tradeDate: '2026-07-01', ...cov })).toEqual({ from: '2026-07-01', to: '2026-07-31' })
    expect(rangeBounds({ preset: 'month' }, { tradeDate: '2028-02-10', ...cov })).toEqual({ from: '2028-02-01', to: '2028-02-29' })
  })
  it('last 30 days = the 30 trade dates ending today\'s trade date (29 before it, inclusive)', () => {
    expect(rangeBounds({ preset: '30d' }, { tradeDate: '2026-06-09', ...cov })).toEqual({ from: '2026-05-11', to: '2026-06-09' })
    expect(rangeBounds({ preset: '30d' }, { tradeDate: '2026-03-01', ...cov })).toEqual({ from: '2026-01-31', to: '2026-03-01' })
  })
  it('custom: typed dates are ordered and clamped to real dates; a missing side falls back to coverage', () => {
    expect(rangeBounds({ preset: 'custom', from: '2026-06-05', to: '2026-06-01' }, { tradeDate: '2026-06-09', ...cov })).toEqual({ from: '2026-06-01', to: '2026-06-05' })
    expect(rangeBounds({ preset: 'custom', from: '', to: '2026-06-05' }, { tradeDate: '2026-06-09', ...cov })).toEqual({ from: '2026-03-02', to: '2026-06-05' })
    expect(rangeBounds({ preset: 'custom', from: 'junk', to: '2026-02-30' }, { tradeDate: '2026-06-09', ...cov })).toEqual({ from: '2026-03-02', to: '2026-06-09' })
  })
  it('no coverage at all (nothing imported): all history is empty, presets still give dates', () => {
    expect(rangeBounds({ preset: 'all' }, { tradeDate: '2026-06-09', firstDay: null, lastDay: null })).toEqual({ from: null, to: null })
    expect(rangeBounds({ preset: 'month' }, { tradeDate: '2026-06-09', firstDay: null, lastDay: null })).toEqual({ from: '2026-06-01', to: '2026-06-30' })
  })
  it('inRange compares trade-date strings inclusively; an empty range holds nothing', () => {
    expect(inRange('2026-06-01', { from: '2026-06-01', to: '2026-06-30' })).toBe(true)
    expect(inRange('2026-06-30', { from: '2026-06-01', to: '2026-06-30' })).toBe(true)
    expect(inRange('2026-07-01', { from: '2026-06-01', to: '2026-06-30' })).toBe(false)
    expect(inRange('2026-06-01', { from: null, to: null })).toBe(false)
  })
  it('customRange builds a custom preset from two inputs; PRESETS are the four the toolbar offers', () => {
    expect(customRange('2026-06-01', '2026-06-05')).toEqual({ preset: 'custom', from: '2026-06-01', to: '2026-06-05' })
    expect(PRESETS.map((p) => p.key)).toEqual(['all', 'month', '30d', 'custom'])
  })
  it('describeRange names the bounds for the context line', () => {
    expect(describeRange({ from: '2026-06-01', to: '2026-06-09' })).toBe('Mon, Jun 1 – Tue, Jun 9, 2026')
    expect(describeRange({ from: '2026-06-09', to: '2026-06-09' })).toBe('Tue, Jun 9, 2026')
    expect(describeRange({ from: null, to: null })).toBe('no dates')
  })
})
