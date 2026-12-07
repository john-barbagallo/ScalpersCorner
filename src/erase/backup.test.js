// §25 the REQUIRED verified backup before a destructive reset — integrity and failure paths. SYNTHETIC records only.
import { describe, it, expect } from 'vitest'
import { prepareResetBackup, verifySavedBackup, backupMatchesPreview, sha256Hex, BACKUP_REASON_TEXT } from './backup.js'

const col = (n, k) => ({ docs: Array.from({ length: n }, (_, i) => ({ id: `${k}${i}`, data: { synthetic: true, i } })), count: n })
const world = (j = 3, s = 2, f = 4) => async () => ({ journal: col(j, 'j'), shadow: col(s, 's'), fills: col(f, 'f') })
const fileOf = (text) => new File([text], 'cockpit-export-x.json', { type: 'application/json' })
const now = () => new Date('2026-10-24T15:00:00Z')

describe('prepareResetBackup', () => {
  it('builds the lossless export, verifies its counts, and hashes the EXACT bytes that will be saved', async () => {
    const b = await prepareResetBackup({ readAll: world(), now, commit: 'abc' })
    expect(b).toMatchObject({ ok: true, counts: { journal: 3, shadow: 2, fills: 4 }, exportedAt: '2026-10-24T15:00:00.000Z' })
    expect(b.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(b.sha256).toBe(await sha256Hex(new TextEncoder().encode(b.text)))
    const parsed = JSON.parse(b.text)
    expect(parsed.collections.journal.docs).toHaveLength(3)
    expect(parsed.collections.shadow.docs).toHaveLength(2)
    expect(parsed.collections.fills.docs).toHaveLength(4)
  })
  it('a read that lost documents (count != docs) is NOT a backup', async () => {
    const lossy = async () => ({ journal: { docs: col(2, 'j').docs, count: 3 }, shadow: col(0, 's'), fills: col(0, 'f') })
    expect(await prepareResetBackup({ readAll: lossy, now })).toEqual({ ok: false, reason: 'count-mismatch' })
  })
  it('a failed or incomplete read is NOT a backup', async () => {
    expect(await prepareResetBackup({ readAll: async () => { throw new Error('offline') }, now })).toEqual({ ok: false, reason: 'read-failed' })
    expect(await prepareResetBackup({ readAll: async () => ({ journal: col(1, 'j'), shadow: col(0, 's') }), now })).toEqual({ ok: false, reason: 'read-failed' })
  })
  it('no hashing available -> refused (never an unhashed backup)', async () => {
    expect(await prepareResetBackup({ readAll: world(), now, subtle: {} })).toEqual({ ok: false, reason: 'hash-unavailable' })
  })
})

describe('verifySavedBackup (the file the owner saved and picked)', () => {
  it('the exact saved file verifies', async () => {
    const b = await prepareResetBackup({ readAll: world(), now })
    expect(await verifySavedBackup(fileOf(b.text), b)).toEqual({ ok: true })
  })
  it('a different, tampered, truncated or older file is refused', async () => {
    const b = await prepareResetBackup({ readAll: world(), now })
    const older = await prepareResetBackup({ readAll: world(2), now })
    expect(await verifySavedBackup(fileOf(older.text), b)).toEqual({ ok: false, reason: 'hash-mismatch' })
    expect(await verifySavedBackup(fileOf(b.text.replace('"i": 0', '"i": 9')), b)).toEqual({ ok: false, reason: 'hash-mismatch' })
    expect(await verifySavedBackup(fileOf(b.text.slice(0, -20)), b)).toEqual({ ok: false, reason: 'hash-mismatch' })
    expect(await verifySavedBackup(fileOf(b.text + '\n'), b)).toEqual({ ok: false, reason: 'hash-mismatch' })
  })
  it('a file whose hash matches but whose content is not a backup with those counts is refused', async () => {
    const text = '{"not":"a backup"}'
    const expected = { sha256: await sha256Hex(new TextEncoder().encode(text)), counts: { journal: 1, shadow: 0, fills: 0 } }
    expect(await verifySavedBackup(fileOf(text), expected)).toEqual({ ok: false, reason: 'count-mismatch' })
    const junk = 'not json'
    expect(await verifySavedBackup(fileOf(junk), { sha256: await sha256Hex(new TextEncoder().encode(junk)), counts: { journal: 0, shadow: 0, fills: 0 } })).toEqual({ ok: false, reason: 'not-a-backup' })
  })
  it('no file / no expectation -> refused', async () => {
    expect(await verifySavedBackup(null, { sha256: 'a', counts: {} })).toEqual({ ok: false, reason: 'no-file' })
    expect(await verifySavedBackup(fileOf('{}'), null)).toEqual({ ok: false, reason: 'not-a-backup' })
  })
  it('every refusal has words that say nothing was erased or what to do', () => {
    for (const k of ['read-failed', 'count-mismatch', 'serialize-failed', 'hash-unavailable', 'hash-mismatch', 'not-a-backup', 'preview-mismatch']) expect(BACKUP_REASON_TEXT[k]).toMatch(/Nothing was erased|Choose the file/)
  })
})

describe('backupMatchesPreview', () => {
  it('every cloud store must equal the reset summary', () => {
    const p = { journal: 3, shadow: 2, fills: 4 }
    expect(backupMatchesPreview({ journal: 3, shadow: 2, fills: 4 }, p)).toBe(true)
    expect(backupMatchesPreview({ journal: 3, shadow: 2, fills: 3 }, p)).toBe(false)
    expect(backupMatchesPreview({ journal: 3, shadow: 1, fills: 4 }, p)).toBe(false)
    expect(backupMatchesPreview({ journal: 3, shadow: 2, fills: 4 }, { journal: 3, shadow: null, fills: 4 })).toBe(false) // an uncounted store never matches
    expect(backupMatchesPreview(null, p)).toBe(false)
  })
})
