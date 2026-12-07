// SC-037 (SC-R3): the broker-import economics fail closed. The import path stays OFF (import-policy.js; import-off.test.js);
// this is the dormant code it would use. Before: every contract that was not ES got MES economics ($5 a point, $1.24 a
// side) — MNQ, CL and GC included — ES carried a placeholder commission, and the proposed R divided NET dollars by the
// risk while the app's R is the trade's signed points over its stop distance (gross, before fees). SYNTHETIC fills.
import { describe, it, expect } from 'vitest'
import core from './tradovate-core.js'
import policy from './import-policy.js'

const { pairRoundTrips, buildRoundTripDrafts, economicsFor } = core
const f = (id, instrument, side, qty, price, minute) => ({ id, contractId: 7, instrument, side, qty, price, timestamp: `2026-07-26T14:${String(minute).padStart(2, '0')}:00Z` })

describe('SC-037: contract economics fail closed', () => {
  it('MES keeps its stated economics; ES has its point value and an UNKNOWN commission; anything else has none', () => {
    expect(economicsFor('MESU6')).toEqual({ pointValue: 5, commissionPerSide: 1.24 })
    expect(economicsFor('ESU6')).toEqual({ pointValue: 50, commissionPerSide: null })
    for (const s of ['MNQU6', 'NQU6', 'CLQ6', 'GCQ6', 'M2KU6', '', null]) expect(economicsFor(s)).toBeNull()
  })
  it('an MNQ round trip has no dollar figures (was $5 a point and one MES commission)', () => {
    const { trips } = pairRoundTrips([f('a', 'MNQU6', 'buy', 1, 20000, 0), f('b', 'MNQU6', 'sell', 1, 20010, 5)])
    expect(trips[0]).toMatchObject({ grossPnl: null, commission: null, realizedPnl: null, economics: 'unsupported' })
  })
  it('an ES round trip keeps its gross ($50 a point) but no invented commission or net', () => {
    const { trips } = pairRoundTrips([f('a', 'ESU6', 'buy', 1, 5000, 0), f('b', 'ESU6', 'sell', 1, 5010, 5)])
    expect(trips[0]).toMatchObject({ grossPnl: 500, commission: null, realizedPnl: null, economics: 'gross-only' })
  })
})

describe('SC-037: the proposed R is the app’s R — signed points over the stop distance', () => {
  const stopOrder = { contractId: 7, action: 'Sell', orderType: 'Stop', status: 'Filled', stopPrice: 4995, timestamp: '2026-07-26T14:01:00Z' }
  it('MES +10 points with a 5-point stop is 2R (was (50 - 2.48) / 25 = 1.9R)', () => {
    const { drafts } = buildRoundTripDrafts([f('a', 'MESU6', 'buy', 1, 5000, 0), f('b', 'MESU6', 'sell', 1, 5010, 20)], [stopOrder])
    expect(drafts[0].proposedR).toBeCloseTo(2, 10)
  })
  it('the R needs no dollar economics: an MNQ trip with a stop still gets its R, and no money', () => {
    const { drafts } = buildRoundTripDrafts([f('a', 'MNQU6', 'buy', 1, 5000, 0), f('b', 'MNQU6', 'sell', 1, 4990, 20)], [stopOrder])
    expect(drafts[0]).toMatchObject({ grossPnl: null, realizedPnl: null })
    expect(drafts[0].proposedR).toBeCloseTo(-2, 10)
  })
})

describe('SC-037: the import path is still OFF', () => {
  it('import-policy refuses broker import (unchanged by SC-037)', () => {
    expect(policy.BROKER_IMPORT_ALLOWED).toBe(false)
    expect(policy.importOff()).toBe(true)
    expect(() => policy.assertImportAllowed()).toThrow(/broker import is off/)
  })
})

