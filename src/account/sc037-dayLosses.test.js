// SC-037 (SC-R3): the broker-import economics now fail closed (functions/tradovate-core.js; that path is OFF). SYNTHETIC.
import { describe, it, expect } from 'vitest'
import { lossesToday, resolveDayLosses } from './dayLosses.js'
// The client half: a round trip whose net is not known (SC-037) must never be read as "not a loss" by the loss-limit gate.
describe('SC-037: a day-loss count never treats an unknown net as no loss', () => {
  const MON_10AM = Date.parse('2026-07-13T14:00:00Z')
  const trip = (realizedPnl, grossPnl) => ({ tripKey: 'k' + realizedPnl + grossPnl, exitTs: '2026-07-13T14:30:00Z', realizedPnl, grossPnl, accountId: 11, attribution: 'order-join' })
  it('a gross loss with no known net is a loss (fees only add to it)', () => {
    expect(lossesToday([trip(null, -500)], MON_10AM)).toBe(1)
  })
  it('a gross gain with no known net, or no money at all: the count is not known (null), never 0', () => {
    expect(lossesToday([trip(null, 20)], MON_10AM)).toBeNull()
    expect(lossesToday([trip(null, null), trip(-10, -7.52)], MON_10AM)).toBeNull()
  })
  it('the gate input is then unavailable, with the reason', () => {
    const r = resolveDayLosses({ fills: { version: 2, connected: true, asOf: null, roundTrips: [trip(null, 20)], openPositions: [], unattributedFills: [] }, nowMs: MON_10AM })
    expect(r).toMatchObject({ count: null, status: 'unavailable' })
    expect(r.reason).toMatch(/net P&L not known/)
  })
})
