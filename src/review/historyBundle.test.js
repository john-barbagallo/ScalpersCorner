// @vitest-environment node
// "Download all histories" bundle (historyBundle.js): every history exactly as stored, a manifest, read back and verified
// before it is offered; anything incomplete or damaged is refused. SYNTHETIC data only.
import { describe, it, expect } from 'vitest'
import { emptyState } from './store.js'
import { prepareArchive, parseArchive } from './archive.js'
import { importText, toCsv, BODY, SYNTHETIC_CSV } from '../test/fixtures/review/fixtures.js'
import {
  crc32, buildZip, readZip, buildHistoryBundle, verifyHistoryBundle, prepareHistoryBundle, bundleFilename, orderedHistories,
  MANIFEST_NAME, README_NAME, BUNDLE_KIND,
} from './historyBundle.js'

const ID = (c) => 'th-' + c.repeat(32)
function archive(csv, account, id, revision = 1) {
  const s = importText(emptyState(), csv, { accountLabel: account, fileName: `${account}.csv` }).state
  const { text, error } = prepareArchive(s, { archiveId: id, revision, savedAt: '2026-10-16T21:30:00.000Z', commit: 'test' }, {})
  expect(error).toBeUndefined()
  return text
}
const A = archive(SYNTHETIC_CSV, 'Eval 2', ID('a'), 3)
const B = archive(toCsv(BODY.slice(0, 4)), 'Eval 3', ID('b'))
const REG = {
  revision: 4, activeId: 'h-00000000000000bb',
  histories: [
    { id: 'h-primary', label: 'TPT 50K Eval #2', type: 'tpt-eval', status: 'archived', createdAt: null, archivedAt: '2026-10-17T10:00:00.000Z', broker: null },
    { id: 'h-00000000000000bb', label: 'TPT 50K Eval #3', type: 'tpt-eval', status: 'active', createdAt: '2026-10-17T10:00:00.000Z', archivedAt: null, broker: { accountId: '11', name: 'TPT-EVAL-SIM', linkedAt: '2026-10-17T10:00:00.000Z' } },
    { id: 'h-00000000000000cc', label: 'Spare', type: 'other', status: 'archived', createdAt: '2026-10-18T09:00:00.000Z', archivedAt: '2026-10-18T09:05:00.000Z', broker: null },
  ],
}
const ITEMS = { 'h-primary': { kind: 'ok', text: A }, 'h-00000000000000bb': { kind: 'ok', text: B }, 'h-00000000000000cc': { kind: 'empty' } }
const META = { createdAt: '2026-10-18T19:42:10.000Z', commit: 'abc1234' }
const dec = (b) => new TextDecoder().decode(b)

describe('zip writer and reader', () => {
  it('CRC-32 matches the standard check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
  })
  it('round-trips entries byte for byte; damage, truncation and duplicates are refused', () => {
    const z = buildZip([{ name: 'a.txt', bytes: new TextEncoder().encode('alpha') }, { name: 'dir/b.json', bytes: new TextEncoder().encode('{"b":1}') }])
    const r = readZip(z)
    expect(r.entries.map((e) => [e.name, dec(e.bytes)])).toEqual([['a.txt', 'alpha'], ['dir/b.json', '{"b":1}']])
    const bad = z.slice(); bad[36] ^= 1 // inside the first entry's data (30-byte header + 5-byte name)
    expect(readZip(bad).error).toMatch(/CRC mismatch/)
    expect(readZip(z.slice(0, z.length - 5)).error).toBeTruthy()
    expect(readZip(new Uint8Array(10)).error).toBeTruthy()
    const dup = buildZip([{ name: 'x', bytes: new Uint8Array(1) }, { name: 'x', bytes: new Uint8Array(1) }])
    expect(readZip(dup).error).toMatch(/twice/)
  })
})

describe('Download all histories: the bundle', () => {
  it('holds every history file exactly as stored, current first, plus the account list, and verifies', () => {
    const res = prepareHistoryBundle(REG, ITEMS, META)
    expect(res.error).toBeUndefined()
    expect(res.name).toBe('trading-histories-2026-10-18-1942.zip')
    const z = readZip(res.bytes)
    const names = z.entries.map((e) => e.name)
    expect(names[0]).toBe(MANIFEST_NAME)
    expect(names).toContain(README_NAME)
    const files = z.entries.filter((e) => e.name.startsWith('histories/'))
    expect(files.map((e) => e.name)).toEqual([
      'histories/01-current-tpt-50k-eval-3-2026-10-16-2130-r1.json',
      'histories/02-archived-tpt-50k-eval-2-2026-10-16-2130-r3.json',
    ])
    for (const n of names) expect(/^[\x20-\x7e]+$/.test(n)).toBe(true) // ASCII names only
    // compatibility: each inner file IS the stored archive text, and restores with the existing reader
    expect(dec(files[0].bytes)).toBe(B)
    expect(dec(files[1].bytes)).toBe(A)
    for (const f of files) expect(parseArchive(dec(f.bytes)).restored).toBeTruthy()
    const m = JSON.parse(dec(z.entries[0].bytes))
    expect(m.kind).toBe(BUNDLE_KIND)
    expect(m.counts).toEqual({ histories: 3, files: 2, empty: 1 })
    expect(m.accountList.histories.map((h) => [h.id, h.label, h.status])).toEqual([
      ['h-00000000000000bb', 'TPT 50K Eval #3', 'active'], ['h-00000000000000cc', 'Spare', 'archived'], ['h-primary', 'TPT 50K Eval #2', 'archived'],
    ])
    expect(m.accountList.histories[0].broker).toEqual({ accountId: '11', name: 'TPT-EVAL-SIM', linkedAt: '2026-10-17T10:00:00.000Z' })
    const hA = m.histories.find((h) => h.id === 'h-primary')
    expect(hA).toMatchObject({ state: 'saved', archiveId: ID('a'), revision: 3 })
    expect(m.histories.find((h) => h.id === 'h-00000000000000cc')).toEqual({ id: 'h-00000000000000cc', state: 'empty', file: null })
    expect(verifyHistoryBundle(res.bytes).ok).toBe(true)
    expect(dec(z.entries.find((e) => e.name === README_NAME).bytes)).toMatch(/PRIVATE/)
  })

  it('an unnamed original history (no account list written yet) is bundled too', () => {
    const reg = { revision: 0, implicit: true, activeId: 'h-primary', histories: [{ id: 'h-primary', label: null, type: null, status: 'active', createdAt: null, archivedAt: null, broker: null }] }
    const res = prepareHistoryBundle(reg, { 'h-primary': { kind: 'ok', text: A } }, META)
    expect(res.error).toBeUndefined()
    expect(readZip(res.bytes).entries.map((e) => e.name)).toContain('histories/01-current-2026-10-16-2130-r3.json')
    expect(res.manifest.accountList.implicit).toBe(true)
  })

  it('incomplete is never offered: an unreadable, missing, damaged or unlisted history refuses the whole file', () => {
    const unread = prepareHistoryBundle(REG, { ...ITEMS, 'h-primary': { kind: 'unreadable', message: 'checksum mismatch' } }, META)
    expect(unread.bytes).toBeUndefined()
    expect(unread.unreadable).toEqual([{ id: 'h-primary', label: 'TPT 50K Eval #2', message: 'checksum mismatch' }])
    const { 'h-00000000000000cc': _gone, ...missing } = ITEMS
    expect(prepareHistoryBundle(REG, missing, META).unreadable[0].id).toBe('h-00000000000000cc')
    const damaged = prepareHistoryBundle(REG, { ...ITEMS, 'h-primary': { kind: 'ok', text: A.slice(0, -10) } }, META)
    expect(damaged.unreadable[0].message).toMatch(/not complete JSON/)
    expect(prepareHistoryBundle(REG, { ...ITEMS, 'h-ffffffffffffffff': { kind: 'empty' } }, META).error).toMatch(/not in the account list/)
  })

  it('read-back check: a changed file, a removed file, an extra file or an edited manifest fails verification', () => {
    const b = buildHistoryBundle(REG, ITEMS, META)
    const zip = (entries) => buildZip(entries, new Date(META.createdAt))
    expect(verifyHistoryBundle(zip(b.entries), b.manifest).ok).toBe(true)
    // a history file replaced by another valid archive (CRC is recomputed, so only the checksums can catch it)
    const swapped = b.entries.map((e) => (e.name.includes('eval-3') ? { ...e, bytes: new TextEncoder().encode(A) } : e))
    expect(verifyHistoryBundle(zip(swapped), b.manifest).error).toMatch(/size does not match|checksum mismatch/)
    expect(verifyHistoryBundle(zip(b.entries.filter((e) => !e.name.includes('eval-2'))), b.manifest).error).toMatch(/is missing/)
    expect(verifyHistoryBundle(zip([...b.entries, { name: 'histories/extra.json', bytes: new Uint8Array(1) }]), b.manifest).error).toMatch(/not listed/)
    const m2 = JSON.parse(dec(b.entries[0].bytes)); m2.accountList.histories[0].label = 'Renamed'
    const edited = [{ name: MANIFEST_NAME, bytes: new TextEncoder().encode(JSON.stringify(m2)) }, ...b.entries.slice(1)]
    expect(verifyHistoryBundle(zip(edited)).error).toMatch(/manifest.json checksum mismatch/)
    expect(verifyHistoryBundle(zip(b.entries.filter((e) => e.name !== README_NAME)), b.manifest).error).toMatch(/README/)
  })

  it('order and file name helpers', () => {
    expect(orderedHistories(REG).map((h) => h.id)).toEqual(['h-00000000000000bb', 'h-00000000000000cc', 'h-primary'])
    expect(bundleFilename('nonsense')).toBe('trading-histories-undated.zip')
  })
})

// V1.6 (the reviewer, 2026-11-02): the README heading is display text only. It now names Scalpers Corner; the format identifiers,
// the file names and what a bundle needs to verify are unchanged, so a bundle written before the change still verifies.
describe('README heading: Scalpers Corner, with the backup format unchanged', () => {
  it('the README starts with Scalpers Corner and keeps the PRIVATE warning; identifiers and file name are the legacy ones', async () => {
    const res = prepareHistoryBundle(REG, ITEMS, META)
    const readme = dec(readZip(res.bytes).entries.find((e) => e.name === README_NAME).bytes)
    expect(readme.split('\r\n')[0]).toBe('Scalpers Corner - all account histories')
    expect(readme).toMatch(/PRIVATE/)
    expect(readme).not.toMatch(/Trading Cockpit/)
    expect(BUNDLE_KIND).toBe('trading-cockpit/history-bundle')
    const { ARCHIVE_KIND } = await import('./archive.js')
    expect(ARCHIVE_KIND).toBe('trading-cockpit/trading-history-archive')
    expect(res.name).toBe('trading-histories-2026-10-18-1942.zip')
    expect(res.manifest.kind).toBe('trading-cockpit/history-bundle')
  })
  it('a bundle written with the old heading (Trading Cockpit) still verifies — the README text is never checked', () => {
    const res = prepareHistoryBundle(REG, ITEMS, META)
    const old = readZip(res.bytes).entries.map((e) => (e.name === README_NAME
      ? { name: e.name, bytes: new TextEncoder().encode(dec(e.bytes).replace('Scalpers Corner - all account histories', 'Trading Cockpit - all account histories')) }
      : e))
    const legacy = buildZip(old, new Date(META.createdAt))
    expect(dec(readZip(legacy).entries.find((e) => e.name === README_NAME).bytes)).toMatch(/^Trading Cockpit - all account histories/)
    expect(verifyHistoryBundle(legacy).ok).toBe(true)
    expect(verifyHistoryBundle(legacy, res.manifest).ok).toBe(true)
  })
})
