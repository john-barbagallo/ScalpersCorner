// CLOUD HISTORY P0 — codec: the cloud shape is a LOSSLESS decomposition of the verified history file, and anything less
// than the complete, unaltered cloud copy is refused (SYNTHETIC histories only).
import { describe, it, expect } from 'vitest'
import { decompose, rebuild, assemble } from './codec.js'
import { CLOUD } from './config.js'
import { rich, big, archiveOf, META } from '../test/fixtures/cloudHistory.js'
import { canonical, buildArchive } from '../review/archive.js'
import { sha256Hex } from '../review/sha256.js'

const ready = (d) => ({ ...d, head: { ...d.head, status: 'ready' } })

describe('lossless round trip', () => {
  it('a rich history (2 accounts, overlap, duplicate, conflict, ideas, notes, fees) rebuilds to the identical payload', () => {
    const a = archiveOf(rich())
    expect(a.payload.conflicts.length).toBeGreaterThan(0)
    expect(a.payload.duplicates.length).toBeGreaterThan(0)
    expect(a.payload.lots.some((l) => l.seenIn.length > 1)).toBe(true)
    const r = rebuild(ready(decompose(a)))
    expect(r.error).toBeUndefined()
    expect(sha256Hex(canonical(r.restored.manifest))).toBe(sha256Hex(canonical((({ identitySha256, ...m }) => m)(a.manifest))))
    expect(r.restored.meta.payloadSha256).toBe(a.manifest.payloadSha256)
    expect(canonical(r.restored.state.decisions)).toBe(canonical(a.payload.decisions))
    expect(canonical(r.restored.state.external)).toBe(canonical(a.payload.external))
  })

  it('a file larger than one Firestore document is split into deterministic chunks and rebuilt exactly', () => {
    // buildArchive, not archiveOf: archiveOf (prepareArchive) also serializes and re-parses the whole file, and rebuild() below
    // runs that same full parseArchive on the reassembled cloud copy. Same archive, byte for byte (SC-024 test-only repair).
    const a = buildArchive(big(6500), META)
    const d = decompose(a)
    const e = d.evidence[0]
    expect(e.bytes).toBeGreaterThan(1_048_576) // over the 1 MiB document limit as one piece
    expect(e.chunkCount).toBeGreaterThan(1)
    expect(e.chunks.every((c) => c.data.length <= CLOUD.CHUNK_CHARS)).toBe(true)
    expect(JSON.stringify(decompose(a))).toBe(JSON.stringify(d)) // deterministic
    expect(rebuild(ready(d)).error).toBeUndefined()
  })
})

describe('anything less than the complete, unaltered cloud copy is refused', () => {
  const d = ready(decompose(archiveOf(rich())))
  it('an unfinished upload (head not ready) is never shown as a history', () => {
    expect(rebuild({ ...d, head: { ...d.head, status: 'uploading' } }).error).toMatch(/not complete yet/)
  })
  it('a missing imported file, a missing chunk or a damaged chunk is refused', () => {
    expect(rebuild({ ...d, evidence: d.evidence.slice(1) }).error).toMatch(/not complete in the cloud copy/)
    const e0 = d.evidence[0]
    expect(rebuild({ ...d, evidence: [{ ...e0, chunks: [] }, ...d.evidence.slice(1)] }).error).toMatch(/missing or damaged/)
    const bad = { ...e0, chunks: e0.chunks.map((c) => ({ ...c, data: c.data.replace('"text"', '"texT"') })) }
    expect(rebuild({ ...d, evidence: [bad, ...d.evidence.slice(1)] }).error).toMatch(/missing or damaged|fingerprint/)
  })
  it('a re-hashed (forged) chunk still fails: the rows are re-parsed and the trades rebuilt', () => {
    const e0 = d.evidence[0]
    const body = JSON.parse(e0.chunks.map((c) => c.data).join(''))
    body.lots[0].text = body.lots[0].text.replace(/,\$[0-9.]+,/, ',$999.00,')
    const text = canonical(body)
    const forged = { ...e0, sha256: sha256Hex(text), chunks: [{ i: 0, data: text, sha256: sha256Hex(text) }], chunkCount: 1 }
    expect(rebuild({ ...d, evidence: [forged, ...d.evidence.slice(1)] }).error).toBeTruthy()
  })
  it('an edited record without a matching checkpoint is refused (no half-applied edit is ever shown)', () => {
    const rs = d.records.map((r) => (r.kind === 'external.dayFeesCents' ? { ...r, json: '999' } : r))
    expect(rebuild({ ...d, records: rs }).error).toMatch(/does not match its last verified checkpoint/)
  })
  it('assemble alone never invents a section: a deleted record (tombstone) is left out', () => {
    const rs = d.records.map((r) => (r.kind === 'decisions.tripNotes' ? { ...r, deleted: true } : r))
    expect(JSON.parse(assemble({ ...d, records: rs }).text).payload.decisions.tripNotes).toEqual({})
  })
})
