// F2 — journal-import dedupe tests (app side).
import { describe, it, expect } from 'vitest'
import { pendingFills, importedFillIds, pendingRoundTrips, importedTripKeys } from './import.js'

describe('journal fill import — dedupe', () => {
  const fills = [{ fillId: 1, instrument: 'MES' }, { fillId: 2 }, { fillId: 3 }]

  it('hides fills already imported into the journal (by importedFillId)', () => {
    const journal = [{ importedFillId: 2 }, { grade: 'A' /* a normal non-import entry */ }]
    expect(pendingFills(fills, journal).map((f) => f.fillId)).toEqual([1, 3])
  })

  it('collapses intra-batch duplicate fill ids and drops null ids', () => {
    const dup = [{ fillId: 5 }, { fillId: 5 }, { fillId: null }, { fillId: 6 }]
    expect(pendingFills(dup, []).map((f) => f.fillId)).toEqual([5, 6])
  })

  it('importedFillIds extracts only the import markers', () => {
    expect(importedFillIds([{ importedFillId: 7 }, { grade: 'B' }, { importedFillId: 9 }])).toEqual([7, 9])
  })

  it('nothing to import when all fills are already in the journal', () => {
    expect(pendingFills(fills, [{ importedFillId: 1 }, { importedFillId: 2 }, { importedFillId: 3 }])).toEqual([])
  })
})

describe('round-trip import — dedupe (E.3: a confirmed trip must never reappear in the queue)', () => {
  const drafts = [{ tripKey: '42:a:b' }, { tripKey: '42:c:d' }, { tripKey: '42:e:f' }]

  it('excludes a draft whose tripKey is already journaled — even though it is still re-derived in the window', () => {
    // the critical safety check: a wider fills window re-derives older trips; a confirmed one (carrying its
    // importedTripKey in the journal) must NOT render in the confirm queue, or the owner could double-enter it.
    const journal = [{ importedTripKey: '42:a:b' }, { grade: 'none' /* a normal entry, no trip key */ }]
    expect(pendingRoundTrips(drafts, journal).map((d) => d.tripKey)).toEqual(['42:c:d', '42:e:f'])
  })

  it('nothing pending when every derived trip is already confirmed', () => {
    const journal = drafts.map((d) => ({ importedTripKey: d.tripKey }))
    expect(pendingRoundTrips(drafts, journal)).toEqual([])
  })

  it('collapses intra-batch duplicate trip keys and drops null keys', () => {
    const dup = [{ tripKey: 'x' }, { tripKey: 'x' }, { tripKey: null }, { tripKey: 'y' }]
    expect(pendingRoundTrips(dup, []).map((d) => d.tripKey)).toEqual(['x', 'y'])
  })

  it('importedTripKeys extracts only the round-trip import markers', () => {
    expect(importedTripKeys([{ importedTripKey: '42:a:b' }, { importedFillId: 9 }, { importedTripKey: '42:c:d' }])).toEqual(['42:a:b', '42:c:d'])
  })
})
