// §25 BROKER IMPORT OFF — server-enforced, default off, independent guards. In-process, no network: a global fetch stub
// FAILS the test on any request, and every handler is called with credentials present in the environment.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const req = createRequire(import.meta.url)
const TV = { TRADOVATE_USER: 'synthetic', TRADOVATE_PASS: 'synthetic', TRADOVATE_APP_ID: 'synthetic', TRADOVATE_APP_VERSION: '1', TRADOVATE_CID: '1', TRADOVATE_SECRET: 'synthetic', TRADOVATE_ENV: 'demo', BROKER_IMPORT_ALLOWED: 'true', BROKER_IMPORT: 'on' }
let calls = 0
const realFetch = globalThis.fetch
let policy, tradovate, index
beforeAll(() => {
  process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-importoff'
  Object.assign(process.env, TV) // credentials AND would-be override switches present: nothing may change the policy
  globalThis.fetch = async () => { calls++; throw new Error('no network request may be made') }
  policy = req('./import-policy.js')
  tradovate = req('./tradovate.js')
  index = req('./index.js')
})
afterAll(() => { globalThis.fetch = realFetch; for (const k of Object.keys(TV)) delete process.env[k] })
beforeEach(() => { calls = 0 })
const res = () => ({ code: 200, body: null, status(c) { this.code = c; return this }, json(b) { this.body = b; return this } })
// a Firestore that fails the test if touched
const noDb = new Proxy({}, { get() { throw new Error('Firestore must not be touched while import is off') } })

describe('the policy', () => {
  it('is OFF, frozen, and not changeable by environment, mutation or reload', () => {
    expect(policy.BROKER_IMPORT_ALLOWED).toBe(false)
    expect(policy.importOff()).toBe(true)
    expect(Object.isFrozen(policy)).toBe(true)
    expect(() => { 'use strict'; policy.BROKER_IMPORT_ALLOWED = true }).toThrow()
    expect(() => { policy.importOff = () => false }).toThrow()
    expect(policy.importOff()).toBe(true)
    expect(Object.isFrozen(policy.IMPORT_OFF_RESPONSE)).toBe(true)
    expect(() => policy.assertImportAllowed()).toThrow(expect.objectContaining({ kind: 'import-off' }))
  })
  it('the source reads no environment variable, request or document (a constant only)', () => {
    const src = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'import-policy.js'), 'utf8')
    const code = src.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')
    expect(code).toMatch(/const BROKER_IMPORT_ALLOWED = false\n/)
    expect(code).not.toMatch(/process\.env|require\(|fetch|firestore/i)
  })
})

describe('the account endpoints', () => {
  for (const name of ['accountSnapshotHandler', 'accountFillsHandler']) {
    it(`${name}: import-off answer before ANY credential, token check, Firestore access or broker request`, async () => {
      for (const headers of [{}, { authorization: 'Bearer not-a-token' }]) {
        const r = res()
        await index._accountHandlers[name]({ method: 'GET', headers, query: { since: '2026-10-01T00:00:00Z' } }, r)
        expect(r.code).toBe(200)
        expect(r.body).toEqual({ connected: false, importOff: true, reason: 'import-off' })
      }
      expect(calls).toBe(0)
    })
  }
  it('no Tradovate secret is bound to the account functions; the reset function binds only COCKPIT_UID', () => {
    expect(index._accountOptions().secrets).toEqual([])
    expect(Object.isFrozen(index._accountOptions())).toBe(true)
    expect(index._resetOptions().secrets).toEqual(['COCKPIT_UID'])
  })
  it('static: every exported function options object in index.js binds no TRADOVATE_ secret while off', () => {
    const src = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'index.js'), 'utf8')
    // the only place the TRADOVATE_ list is bound is acctOpts, gated by the policy
    expect(src).toMatch(/secrets: policy\.importOff\(\) \? \[\] : TRADOVATE_SECRETS/)
    expect(src.match(/secrets: TRADOVATE_SECRETS/g)).toBeNull()
  })
})

describe('the Tradovate client refuses on its own (independent guard)', () => {
  it('configured() is false and cfg() throws — even with every credential set', () => {
    expect(tradovate.configured()).toBe(false)
    expect(() => tradovate.cfg()).toThrow(expect.objectContaining({ kind: 'import-off' }))
  })
  it('authenticate, readGet, snapshot and fills reject without a network request', async () => {
    for (const p of [tradovate.authenticate(), tradovate.readGet('/fill/list'), tradovate.readGet('/position/list'), tradovate.snapshot(), tradovate.fills('synthetic-owner', null)]) {
      await expect(p).rejects.toMatchObject({ kind: 'import-off' })
    }
    expect(calls).toBe(0)
  })
  it('the token cache can never hold a token (no login ever succeeds)', async () => {
    await expect(tradovate._tokens.get()).rejects.toMatchObject({ kind: 'import-off' })
    expect(tradovate._tokens.peek().accessToken).toBe(null)
  })
})

describe('the reset with import off (pure parts)', () => {
  const core = req('./reset-core.js')
  it('every cloud store must be in the backup; counts must match exactly', () => {
    const b = core.validBackup({ sha256: 'a'.repeat(64), fingerprint: 'e'.repeat(64), counts: { fills: 1, journal: 2, shadow: 3 }, verified: true })
    expect(b).toEqual({ sha256: 'a'.repeat(64), fingerprint: 'e'.repeat(64), counts: { fills: 1, journal: 2, shadow: 3 } })
    expect(core.backupMismatches(b, { fills: 1, journal: 2, shadow: 3 })).toEqual([])
    expect(core.backupMismatches(b, { fills: 1, journal: 3, shadow: 3 })).toEqual(['journal'])
    expect(core.backupMismatches(b, { fills: 0, journal: 2, shadow: 2 })).toEqual(['fills', 'shadow'])
    for (const bad of [null, 'x', [], { sha256: 'A'.repeat(64), counts: { fills: 1, journal: 2, shadow: 3 }, verified: true }, { sha256: 'a'.repeat(63), counts: { fills: 1, journal: 2, shadow: 3 }, verified: true },
      { sha256: 'a'.repeat(64), counts: { fills: 1, journal: 2 }, verified: true }, { sha256: 'a'.repeat(64), counts: { fills: -1, journal: 2, shadow: 3 }, verified: true },
      { sha256: 'a'.repeat(64), counts: { fills: 1.5, journal: 2, shadow: 3 }, verified: true }, { sha256: 'a'.repeat(64), counts: { fills: 1, journal: 2, shadow: 3 } }]) expect(core.validBackup(bad)).toBe(null)
  })
  it('validateRequest: a malformed backup is refused (bad-backup); a missing one is passed on (the run refuses it before claiming)', () => {
    const body = (backup) => ({ action: 'reset', phrase: core.RESET_PHRASE, requestId: 'erase-0123456789abcdef', expected: { generation: 0, counts: { fills: 0, journal: 0 } }, ...(backup === undefined ? {} : { backup }) })
    expect(core.validateRequest(body({ sha256: 'z', counts: {}, verified: true }))).toEqual({ ok: false, error: 'bad-backup' })
    expect(core.validateRequest(body(undefined))).toMatchObject({ ok: true, value: { backup: null } })
  })
  // the explicit future import boundary: the first 18:00 ET after completion — across DST and weekends
  it.each([
    ['a weekday afternoon (EDT)', '2026-10-28T19:00:00Z', '2026-10-28T22:00:00.000Z'],
    ['just after the 18:00 ET roll -> the NEXT day 18:00', '2026-10-28T22:00:01Z', '2026-10-29T22:00:00.000Z'],
    ['Friday afternoon -> Friday 18:00 ET (no session until Sunday; nothing can fall in between)', '2026-10-30T19:00:00Z', '2026-10-30T22:00:00.000Z'],
    ['Sunday 2026-11-01 morning, after the DST change -> Sunday 18:00 EST', '2026-11-01T14:00:00Z', '2026-11-01T23:00:00.000Z'],
    ['Saturday night before the DST change -> Sunday 18:00 EST', '2026-11-01T03:00:00Z', '2026-11-01T23:00:00.000Z'],
    ['spring forward 2027-03-14 -> 18:00 EDT', '2027-03-14T12:00:00Z', '2027-03-14T22:00:00.000Z'],
  ])('importFromAt: %s', (_n, doneAt, expected) => {
    expect(new Date(core.nextSessionOpenMs(Date.parse(doneAt))).toISOString()).toBe(expected)
    expect(core.sealSessionFor({ sealAtMs: Date.parse(doneAt) }).nextOpenAt).toBe(expected)
  })
})

describe('no Firestore access while import is off', () => {
  // firebase-admin 14 has no namespace API (SC-024): every Function reaches Firestore through admin-app.js `db()`, spied here
  it('the handlers never touch Firestore (admin-app db())', async () => {
    const adminApp = req('./admin-app.js')
    const spy = vi.spyOn(adminApp, 'db').mockReturnValue(noDb)
    try {
      for (const h of Object.values(index._accountHandlers)) { const r = res(); await h({ method: 'GET', headers: {}, query: {} }, r); expect(r.body.importOff).toBe(true) }
      // and the client's own entry points refuse before their Firestore notes
      await expect(tradovate.fills('synthetic-owner', null)).rejects.toMatchObject({ kind: 'import-off' })
      expect(spy).not.toHaveBeenCalled()
    } finally { spy.mockRestore() }
  })
  it('no Function file reaches Firestore or Auth except through admin-app.js (so the spy above sees every access)', () => {
    const fs = req('node:fs'), path = req('node:path')
    const dir = path.dirname(req.resolve('./admin-app.js'))
    const files = fs.readdirSync(dir).filter((f) => /\.js$/.test(f) && !/\.test\.js$/.test(f) && f !== 'admin-app.js')
    expect(files).toContain('index.js')
    for (const f of files) expect(fs.readFileSync(path.join(dir, f), 'utf8'), f).not.toMatch(/getFirestore|getAuth|initializeApp|require\('firebase-admin'\)|admin\.firestore\(|admin\.auth\(/)
  })
})
