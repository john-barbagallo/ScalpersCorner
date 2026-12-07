import { describe, it, expect } from 'vitest'
import { windowStatus, fmtCountdown } from './windowStatus.js'
import { windowGate } from '../engine/gates.js'

const OPEN = { status: 'open', reason: '' }

describe('windowStatus — one status line, built from the gate result', () => {
  it('the five states', () => {
    expect(windowStatus(windowGate(9 * 60, { market: OPEN }), '2026-10-15')).toEqual({ state: 'before', headline: 'Opens at 10:00 AM ET', detail: 'Open 10:00 AM ET to 3:00 PM ET.', countdown: 'Opens in 1 h 00 min' })
    expect(windowStatus(windowGate(14 * 60 + 48, { market: OPEN }), '2026-10-15')).toEqual({ state: 'open', headline: 'Open now', detail: 'Closes at 3:00 PM ET.', countdown: 'Closes in 12 min' })
    expect(windowStatus(windowGate(15 * 60, { market: OPEN }), '2026-10-15')).toEqual({ state: 'after', headline: 'Closed for today', detail: 'Closed at 3:00 PM ET. Next window: Thu, Oct 15, 10:00 AM–3:00 PM ET.', countdown: null })
    expect(windowStatus(windowGate(11 * 60, { market: { status: 'closed', reason: 'weekend' } }), '2026-10-19')).toMatchObject({ state: 'market-closed', headline: 'Market closed', detail: 'Weekend: no window today. Next window: Mon, Oct 19, 10:00 AM–3:00 PM ET.' })
    expect(windowStatus(windowGate(11 * 60, {}), null)).toMatchObject({ state: 'unavailable', headline: 'Market status unavailable', countdown: null })
  })
  it('the status agrees with the gate at every minute of an open day', () => {
    for (let t = 0; t < 1440; t++) {
      const g = windowGate(t, { market: OPEN })
      expect(windowStatus(g, '2026-10-15').headline === 'Open now').toBe(g.pass)
    }
  })
  it('no gate result -> unavailable', () => {
    expect(windowStatus(null).state).toBe('unavailable')
  })
})

describe('fmtCountdown', () => {
  it('formats whole minutes', () => {
    expect(fmtCountdown(1)).toBe('in 1 min')
    expect(fmtCountdown(59)).toBe('in 59 min')
    expect(fmtCountdown(60)).toBe('in 1 h 00 min')
    expect(fmtCountdown(299)).toBe('in 4 h 59 min')
    expect(fmtCountdown(0)).toBeNull()
    expect(fmtCountdown(null)).toBeNull()
  })
})
