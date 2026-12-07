// The confirm queue's fill-overlap hold vs a REVERSAL: one fill that crosses flat sits in two consecutive trips (the last
// fill of one, the first of the next). Confirming either must not hold the other back for good. SYNTHETIC fills.
import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import { pendingRoundTrips, overlappingRoundTrips, holdingTripKeys } from './import.js'

const require = createRequire(import.meta.url)
const core = require('../../functions/tradovate-core.js')
const at = (m) => new Date(Date.parse('2026-10-16T14:00:00Z') + m * 60000).toISOString()
const fill = (id, side, qty, price, m) => ({ id, contractId: 42, instrument: 'MESZ6', side, qty, price, timestamp: at(m) })
const confirmed = (d) => ({ importedTripKey: d.tripKey, importedFillIds: d.fillIds })

describe('reversal fills and the confirm queue', () => {
  // long 1 @5000, sell 2 @5010 (closes the long AND opens a short), buy 1 @5004 (closes the short)
  const { trips } = core.pairRoundTrips([fill(1, 'buy', 1, 5000, 0), fill(2, 'sell', 2, 5010, 1), fill(3, 'buy', 1, 5004, 2)])
  const drafts = trips.map((t) => ({ ...t }))
  it('the server pairing really puts the crossing fill in both trips', () => {
    expect(drafts.map((d) => d.fillIds)).toEqual([[1, 2], [2, 3]])
  })
  it('confirming the first trip still offers the second (and the reverse)', () => {
    expect(pendingRoundTrips(drafts, [confirmed(drafts[0])]).map((d) => d.tripKey)).toEqual([drafts[1].tripKey])
    expect(overlappingRoundTrips(drafts, [confirmed(drafts[0])])).toEqual([])
    expect(pendingRoundTrips(drafts, [confirmed(drafts[1])]).map((d) => d.tripKey)).toEqual([drafts[0].tripKey])
  })
  it('a re-paired trip sharing a NON-boundary fill with a confirmed entry is still held, and names that entry', () => {
    const old = { importedTripKey: '42:1:9', importedFillIds: [1, 2, 9] } // old cross-account pairing: fill 2 in its middle
    expect(pendingRoundTrips(drafts, [old])).toEqual([])
    expect(overlappingRoundTrips(drafts, [old]).map((d) => d.tripKey)).toEqual(drafts.map((d) => d.tripKey))
    expect(holdingTripKeys(drafts[1], [old, confirmed(drafts[0])])).toEqual(['42:1:9'])
  })
  it('a draft whose fills all sit in one confirmed entry is held (first and last are not a boundary)', () => {
    expect(pendingRoundTrips([{ tripKey: '42:5:6', fillIds: [5, 6] }], [{ importedTripKey: '42:4:7', importedFillIds: [4, 5, 6, 7] }])).toEqual([])
    expect(pendingRoundTrips([{ tripKey: '42:5:5', fillIds: [5] }], [{ importedTripKey: '42:5:6', importedFillIds: [5, 6] }])).toEqual([])
  })
  it('the boundary exemption needs the same contract (an old entry that ended on another contract’s fill still holds)', () => {
    const other = { importedTripKey: '43:7:2', importedFillIds: [7, 2] } // older server, mixed contracts, last fill = fill 2
    expect(pendingRoundTrips([drafts[1]], [other])).toEqual([])
    expect(holdingTripKeys(drafts[1], [other])).toEqual(['43:7:2'])
  })
  it('a malformed response (roundTrips / fillIds not arrays) does not throw', () => {
    expect(pendingRoundTrips({ length: 1 }, [])).toEqual([])
    expect(overlappingRoundTrips('x', [])).toEqual([])
    expect(pendingRoundTrips([{ tripKey: 'k', fillIds: 'x' }], [confirmed(drafts[0])]).length).toBe(1)
  })
})
