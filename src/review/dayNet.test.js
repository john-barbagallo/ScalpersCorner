// 2026-11-13 acceptance HIGH-2: one rule for a day's net, wherever it is shown. Synthetic.
import { describe, it, expect } from 'vitest'
import { dayNetState } from './dayNet.js'

describe('dayNetState', () => {
  it('typed fees: net', () => expect(dayNetState({ netCents: 129180, feesCents: 820 }, null)).toMatchObject({ kind: 'net', netCents: 129180 }))
  it('a fee estimated from the owner rate: estimated net (never shown as Not known)', () => {
    expect(dayNetState({ netCents: null }, { provenance: 'estimated', estimatedNetCents: 129180, feesCents: 820 })).toMatchObject({ kind: 'estimated', netCents: 129180, feesCents: 820 })
  })
  it('a one-day broker summary: that day\'s net, user-supplied', () => {
    expect(dayNetState({ netCents: null }, { provenance: 'actual-period', summaryDayNetCents: 129180, summaryDayFeesCents: 820 })).toMatchObject({ kind: 'summary-day', netCents: 129180 })
  })
  it('a multi-day summary is never split to a day', () => expect(dayNetState({ netCents: null }, { provenance: 'actual-period', summaryDayNetCents: null }).kind).toBe('period'))
  it('no fee source: unknown with its reason (never $0)', () => {
    expect(dayNetState({ netCents: null }, null)).toMatchObject({ kind: 'unknown', netCents: null, why: 'no-fee' })
    expect(dayNetState({ netCents: null, feeWithheld: true }, null).why).toBe('withheld')
    expect(dayNetState({ netCents: null }, { provenance: 'unknown' }, 'broker-summary').why).toBe('summary-range')
  })
})
