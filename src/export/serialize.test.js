// R5 data export — serializer fidelity + verification tests. The four fidelity rules (IDs preserved,
// timestamps lossless, no field dropping, nulls/nested/arrays intact) and the hard-fail verification.
import { describe, it, expect } from 'vitest'
import {
  encodeValue, decodeValue, serializeDoc, buildExport, verifyExport, deserializeExport, isTimestampLike,
} from './serialize.js'
import { exportFilename } from './download.js'

// A plain Firestore-Timestamp-shaped object (client SDK carries numeric seconds+nanoseconds).
const ts = (seconds, nanoseconds) => ({ seconds, nanoseconds })
// The restore-time reconstructor (Firestore's `Timestamp` in prod; a plain object here).
const makeTimestamp = (s, n) => ({ seconds: s, nanoseconds: n, __reconstructed: true })

describe('timestamp fidelity — lossless seconds + nanoseconds', () => {
  it('detects a timestamp by shape', () => {
    expect(isTimestampLike(ts(1700000000, 123456789))).toBe(true)
    expect(isTimestampLike({ seconds: 1 })).toBe(false) // no nanoseconds
    expect(isTimestampLike([1, 2])).toBe(false)
    expect(isTimestampLike(null)).toBe(false)
  })
  it('encodes to $ts and decodes back to the EXACT same value (no Date coercion)', () => {
    const enc = encodeValue(ts(1751000000, 987654321))
    expect(enc).toEqual({ $ts: { seconds: 1751000000, nanoseconds: 987654321 } })
    const dec = decodeValue(enc, makeTimestamp)
    expect(dec.seconds).toBe(1751000000)
    expect(dec.nanoseconds).toBe(987654321) // nanosecond precision preserved
  })
})

describe('no field dropping / nulls / nested / arrays survive', () => {
  it('round-trips a record with legacy + null + nested + array fields verbatim', () => {
    const data = {
      // legacy record: schemaVersion ABSENT, a leftover newsFlag, plus real fields + timestamps
      newsFlag: true,
      grade: 'none',
      outcome: { resultR: null, pnl: 0, tags: ['imported', 'round-trip'], nested: { deep: [1, null, 'x'] } },
      createdAt: ts(1751111111, 42),
      importedFillIds: [101, 202],
      draft: true,
    }
    const enc = encodeValue(data)
    const dec = decodeValue(enc, makeTimestamp)
    expect(dec.newsFlag).toBe(true) // legacy field carried untouched
    expect(dec.outcome.resultR).toBeNull() // null survives
    expect(dec.outcome.tags).toEqual(['imported', 'round-trip']) // array survives
    expect(dec.outcome.nested.deep).toEqual([1, null, 'x']) // nested + null-in-array survive
    expect(dec.importedFillIds).toEqual([101, 202])
    expect(dec.createdAt.seconds).toBe(1751111111)
    expect(Object.keys(dec).sort()).toEqual(Object.keys(data).sort()) // NO field dropped/added
  })
})

describe('document IDs preserved', () => {
  it('serialize keeps the id; deserialize restores docs at their ids', () => {
    const journal = [{ id: 'aaa', data: { grade: 'A', createdAt: ts(1, 2) } }, { id: 'bbb', data: { draft: true } }]
    const exp = buildExport({ journal, shadow: [] }, { exportedAt: '2026-07-27T00:00:00Z', appCommit: 'test1' })
    expect(exp.collections.journal.docs.map((d) => d.id)).toEqual(['aaa', 'bbb'])
    const back = deserializeExport(exp, makeTimestamp)
    expect(back.journal.map((d) => d.id)).toEqual(['aaa', 'bbb'])
    expect(back.journal[0].data.createdAt.seconds).toBe(1) // timestamp restored under its id
  })
})

describe('envelope', () => {
  it('carries schemaVersion, exportedAt, appCommit, and per-collection counts', () => {
    const exp = buildExport(
      { journal: [{ id: 'a', data: {} }, { id: 'b', data: {} }], shadow: [{ id: 'c', data: {} }] },
      { exportedAt: '2026-07-27T12:00:00Z', appCommit: 'abc123' },
    )
    expect(exp.exportSchemaVersion).toBe(2)
    expect(exp.exportedAt).toBe('2026-07-27T12:00:00Z')
    expect(exp.appCommit).toBe('abc123')
    expect(exp.collections.journal.count).toBe(2)
    expect(exp.collections.shadow.count).toBe(1)
  })

  it('v2 includes the fills collection (E.5) — present even when empty', () => {
    const empty = buildExport({ journal: [], shadow: [] }, {}) // fills omitted
    expect(empty.collections.fills).toBeDefined()
    expect(empty.collections.fills.count).toBe(0)
    expect(empty.collections.fills.path).toBe('users/{uid}/fills')

    const withFills = buildExport(
      { journal: [], shadow: [], fills: [{ id: '77', data: { id: 77, contractId: 42, action: 'Buy', qty: 1, price: 5000, timestamp: '2026-07-29T14:00:00Z' } }] },
      {},
    )
    expect(withFills.collections.fills.count).toBe(1)
    expect(withFills.collections.fills.docs[0].id).toBe('77') // doc id = the Tradovate fill id
  })
})

describe('verification — hard-fails on a count mismatch', () => {
  const exp = buildExport({ journal: [{ id: 'a', data: {} }], shadow: [{ id: 'c', data: {} }] }, {})
  it('passes when counts match the source', () => {
    const v = verifyExport(exp, { journal: 1, shadow: 1 })
    expect(v.ok).toBe(true)
    expect(v.error).toBeNull()
  })
  it('HARD-FAILS (ok:false + error) when the source has more than the export', () => {
    const v = verifyExport(exp, { journal: 2, shadow: 1 }) // Firestore had 2, export has 1 → a doc was lost
    expect(v.ok).toBe(false)
    expect(v.error).toMatch(/MISMATCH/)
    expect(v.comparison.find((c) => c.collection === 'journal').match).toBe(false)
  })
  it('verification covers fills too — a dropped fill hard-fails the backup', () => {
    const e2 = buildExport({ journal: [{ id: 'a', data: {} }], shadow: [], fills: [{ id: '1', data: {} }] }, {})
    expect(verifyExport(e2, { journal: 1, shadow: 0, fills: 1 }).ok).toBe(true)
    const bad = verifyExport(e2, { journal: 1, shadow: 0, fills: 2 }) // Firestore had 2 fills, export has 1
    expect(bad.ok).toBe(false)
    expect(bad.comparison.find((c) => c.collection === 'fills').match).toBe(false)
  })
})

describe('filename', () => {
  it('is timestamped so exports never overwrite', () => {
    expect(exportFilename('2026-07-27T14:30:45.123Z')).toBe('cockpit-export-2026-07-27T143045.json')
  })
})
