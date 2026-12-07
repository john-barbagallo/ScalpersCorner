// §25 broker import off: missing broker data is NEVER zero trades or zero losses — counts are unavailable, with the reason.
import { describe, it, expect } from 'vitest'
import { resolveTradeCount, IMPORT_OFF_REASON } from './tradeCount.js'
import { resolveDayLosses } from './dayLosses.js'
import { brokerStatus } from './brokerStatus.js'

const OFF = { connected: false, importOff: true, reason: 'import-off' }
const nowMs = Date.parse('2026-10-28T15:00:00Z')

describe('import-off counts', () => {
  it('trade count and day losses are unavailable (never 0) with the import-off reason', () => {
    for (const t of [nowMs, Date.parse('2026-10-28T22:30:00Z') /* after the 18:00 ET roll */, Date.parse('2026-11-02T15:00:00Z') /* after DST */]) {
      const tc = resolveTradeCount({ fills: OFF, nowMs: t })
      const dl = resolveDayLosses({ fills: OFF, nowMs: t })
      expect(tc).toMatchObject({ count: null, status: 'unavailable', source: null })
      expect(dl).toMatchObject({ count: null, status: 'unavailable', source: null })
      expect(tc.reason).toBe('trade count unavailable — ' + IMPORT_OFF_REASON)
      expect(dl.reason).toBe('day losses unavailable — ' + IMPORT_OFF_REASON)
    }
  })
  it('only the trader’s own marked entry gives a number', () => {
    expect(resolveTradeCount({ fills: OFF, override: 2, nowMs })).toMatchObject({ count: 2, source: 'override' })
    expect(resolveDayLosses({ fills: OFF, override: 0, nowMs })).toMatchObject({ count: 0, source: 'override' })
  })
  it('a response that claims data but says import-off is still never read as counts', () => {
    expect(resolveTradeCount({ fills: { ...OFF, roundTrips: [] }, nowMs })).toMatchObject({ count: null, status: 'unavailable' })
  })
})

describe('import-off broker status (header chip / Today)', () => {
  it('says "Broker import off" with the same disconnected state; a real outage keeps its own words', () => {
    expect(brokerStatus(OFF, nowMs)).toMatchObject({ state: 'disconnected', importOff: true, label: 'Broker import off' })
    expect(brokerStatus(OFF, nowMs).detail).toMatch(/does not read your Tradovate account/)
    expect(brokerStatus({ connected: false, reason: 'http-500' }, nowMs)).toMatchObject({ state: 'disconnected', label: 'Broker: not connected' })
  })
})
