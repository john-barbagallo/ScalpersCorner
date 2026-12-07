// CLOUD HISTORY P0 — regression tests for the independent security review (each reproduces the reviewer's probe).
// SYNTHETIC histories only; in-memory store (the rules-side halves are in cloudHistory.emulator.js).
import { describe, it, expect } from 'vitest'
import { memoryStore } from './memoryStore.js'
import { upload, pull, commit } from './sync.js'
import { decompose, rebuild, recordId } from './codec.js'
import { rich, ARCHIVE_ID, archiveOf } from '../test/fixtures/cloudHistory.js'
import { setFeeRates, addImport } from '../review/store.js'
import { buildManualRate } from '../review/feeRates.js'
import { parsePerformanceCsv } from '../review/performance.js'
import { sha256Hex } from '../review/sha256.js'
import { toCsv, row } from '../test/fixtures/review/fixtures.js'

const UID = 'u-synthetic-owner'
let t = Date.parse('2026-11-24T12:00:00Z')
const now = () => new Date((t += 1000)).toISOString()
const ROOTS = { 'fr-000000000001': 'ES', 'fr-000000000002': 'MES', 'fr-000000000005': 'NQ', 'fr-000000000003': 'MNQ', 'fr-000000000009': 'RTY' }
const rate = (n, id) => buildManualRate({ account: 'Eval A', root: ROOTS[id], rate: { num: n, den: 1 }, id, approvedAt: '2026-03-01T12:00:00.000Z' })
const ready = (d) => ({ ...d, head: { ...d.head, status: 'ready' } })

describe('B1 — moving a list item never bricks the cloud copy', () => {
  it('remove + append, and prepend: every commit stays readable, and the order is the device’s', async () => {
    const store = memoryStore()
    const base = setFeeRates(rich(), [rate(100, 'fr-000000000001'), rate(110, 'fr-000000000002'), rate(120, 'fr-000000000005')])
    expect((await upload(store, { uid: UID, historyId: ARCHIVE_ID, state: base, device: 'pc', now })).ok).toBe(true)
    let p = await pull(store, UID, ARCHIVE_ID)
    const ids = (s) => s.feeRates.map((r) => r.id)
    // remove the second, append a new one
    let s = setFeeRates(p.state, [p.state.feeRates[0], p.state.feeRates[2], rate(130, 'fr-000000000003')])
    expect((await commit(store, UID, ARCHIVE_ID, { base: p.base, state: s }, { device: 'pc', now })).ok).toBe(true)
    p = await pull(store, UID, ARCHIVE_ID)
    expect(p.ok).toBe(true)
    expect(ids(p.state)).toEqual(['fr-000000000001', 'fr-000000000005', 'fr-000000000003'])
    // prepend
    s = setFeeRates(p.state, [rate(90, 'fr-000000000009'), ...p.state.feeRates])
    expect((await commit(store, UID, ARCHIVE_ID, { base: p.base, state: s }, { device: 'pc', now })).ok).toBe(true)
    p = await pull(store, UID, ARCHIVE_ID)
    expect(p.ok).toBe(true)
    expect(ids(p.state)).toEqual(['fr-000000000009', 'fr-000000000001', 'fr-000000000005', 'fr-000000000003'])
  })
})

describe('H1 — an aborted commit never poisons a file', () => {
  const extra = (a, b) => toCsv([row({ sym: 'ESH6', buy: a, sell: b, bp: '5200.00', sp: '5201.00', pnl: '$50.00', bt: '03/13/2026 10:00:00', st: '03/13/2026 10:05:00' })])
  const meta = (text, name) => ({ importId: sha256Hex(text), fileName: name, accountLabel: 'Eval A', timeZone: 'America/New_York' })
  it('phone’s commit dies after its evidence; the PC commits an overlapping file; the phone’s retry still succeeds', async () => {
    const store = memoryStore()
    expect((await upload(store, { uid: UID, historyId: ARCHIVE_ID, state: rich(), device: 'pc', now })).ok).toBe(true)
    const ph0 = await pull(store, UID, ARCHIVE_ID), pc0 = await pull(store, UID, ARCHIVE_ID)
    const X = extra('900000000601', '900000000602') + row({ sym: 'ESH6', buy: '900000000603', sell: '900000000604', bp: '5210.00', sp: '5211.00', pnl: '$50.00', bt: '03/13/2026 11:00:00', st: '03/13/2026 11:05:00' }) + '\n'
    const Y = extra('900000000601', '900000000602') // overlaps X's first row
    const mx = meta(X, 'x.csv'), my = meta(Y, 'y.csv')
    const phState = addImport(ph0.state, parsePerformanceCsv(X, mx), mx).state
    store.failNextCommit()
    await expect(commit(store, UID, ARCHIVE_ID, { base: ph0.base, state: phState, pendingImports: [{ text: X, meta: mx }] }, { device: 'phone', now })).rejects.toThrow()
    const pcState = addImport(pc0.state, parsePerformanceCsv(Y, my), my).state
    expect((await commit(store, UID, ARCHIVE_ID, { base: pc0.base, state: pcState, pendingImports: [{ text: Y, meta: my }] }, { device: 'pc', now })).ok).toBe(true)
    const r = await commit(store, UID, ARCHIVE_ID, { base: ph0.base, state: phState, pendingImports: [{ text: X, meta: mx }] }, { device: 'phone', now })
    expect(r.ok).toBe(true)
    const s = (await pull(store, UID, ARCHIVE_ID)).state
    expect(s.imports.map((i) => i.importId)).toEqual(expect.arrayContaining([mx.importId, my.importId]))
  })
})

describe('H2 / M2 — stray parts and forged records cannot brick a history', () => {
  const d = ready(decompose(archiveOf(rich())))
  it('an extra chunk beyond chunkCount is ignored by readers', () => {
    const e0 = d.evidence[0]
    const stray = { ...e0, chunks: [...e0.chunks, { i: e0.chunkCount, data: 'junk', sha256: sha256Hex('junk') }] }
    expect(rebuild({ ...d, evidence: [stray, ...d.evidence.slice(1)] }).ok).toBe(true)
  })
  it('a record stored under a different id than its (kind, key) is ignored, never a duplicate', () => {
    const real = d.records.find((r) => r.kind === 'decisions.tripNotes')
    const forged = { ...real, rid: `${recordId(real)}x`, json: '{"note":"forged"}' }
    expect(rebuild({ ...d, records: [...d.records, forged] }).ok).toBe(true)
  })
  it('record ids are never truncated: a key too long is refused before anything is written', () => {
    expect(() => recordId({ kind: 'decisions.tripNotes', key: 'k'.repeat(2000) })).toThrow(/too long/)
  })
})

describe('focused re-check — NEW-2 and NEW-3', () => {
  const extra = toCsv([row({ sym: 'ESH6', buy: '900000000701', sell: '900000000702', bp: '5300.00', sp: '5301.00', pnl: '$50.00', bt: '03/16/2026 10:00:00', st: '03/16/2026 10:05:00' })])
  const meta = { importId: sha256Hex(extra), fileName: 'mon16.csv', accountLabel: 'Eval A', timeZone: 'America/New_York' }
  it('NEW-2: evidence planted with a bad part is caught before the head lists it; the history stays readable', async () => {
    const store = memoryStore()
    expect((await upload(store, { uid: UID, historyId: ARCHIVE_ID, state: rich(), device: 'pc', now })).ok).toBe(true)
    const p = await pull(store, UID, ARCHIVE_ID)
    const s = addImport(p.state, parsePerformanceCsv(extra, meta), meta).state
    // someone plants the correct evidence document for that file with a garbage part 0
    const { decompose: dec } = await import('./codec.js')
    const { prepareArchive } = await import('../review/archive.js')
    const e = dec(prepareArchive(s, { archiveId: ARCHIVE_ID, revision: p.revision + 1, savedAt: now() }, {}).archive).evidence.find((x) => x.importId === meta.importId)
    await store.createEvidence(UID, ARCHIVE_ID, { id: e.id, importId: e.importId, accountLabel: e.accountLabel, bytes: e.bytes, sha256: e.sha256, chunkCount: e.chunkCount, device: 'x' })
    await store.createChunk(UID, ARCHIVE_ID, e.id, { i: 0, data: 'garbage', sha256: sha256Hex('garbage') })
    const r = await commit(store, UID, ARCHIVE_ID, { base: p.base, state: s, pendingImports: [{ text: extra, meta }] }, { device: 'phone', now })
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/could not be verified before writing/)
    expect((await pull(store, UID, ARCHIVE_ID)).ok).toBe(true)
  })
  it('NEW-3: removing an imported file on a device is refused explicitly, never silently dropped', async () => {
    const store = memoryStore()
    expect((await upload(store, { uid: UID, historyId: ARCHIVE_ID, state: rich(), device: 'pc', now })).ok).toBe(true)
    const p = await pull(store, UID, ARCHIVE_ID)
    // what a removal / replacement leaves (identityOps.removeImport, for NinjaTrader Executions): the file is gone from imports
    const gone = p.state.imports[p.state.imports.length - 1].importId
    const s = { ...p.state, imports: p.state.imports.slice(0, -1) }
    const r = await commit(store, UID, ARCHIVE_ID, { base: p.base, state: s }, { device: 'pc', now })
    expect(r).toMatchObject({ ok: false, removedImports: [gone] })
  })
})
