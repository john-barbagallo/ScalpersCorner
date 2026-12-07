// MEMBER MANAGEMENT — guards around the members Function: the owner literal is the rules' owner(), the Hosting rewrite
// reaches it, and no test hook lives in production code (test seams are function arguments; the clock / no-key hooks are
// read only by tools/members-emulator/test-entry.cjs, copied into a temporary tree). In-process, no network.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const req = createRequire(import.meta.url)
const root = process.cwd()
const read = (...p) => fs.readFileSync(path.resolve(root, ...p), 'utf8')

describe('members policy', () => {
  it('OWNER_UID is exactly the firestore.rules owner() literal', () => {
    const m = /function owner\(\) \{ return '([^']+)'; \}/.exec(read('firestore.rules'))
    expect(m).not.toBeNull()
    expect(req('./members-policy.js').OWNER_UID).toBe(m[1])
  })
  it('is frozen', () => {
    const p = req('./members-policy.js')
    expect(Object.isFrozen(p)).toBe(true)
  })
  it('firebase.json rewrites /api/members to the members function BEFORE the catch-all', () => {
    const rw = JSON.parse(read('firebase.json')).hosting.rewrites
    const i = rw.findIndex((r) => r.source === '/api/members')
    const all = rw.findIndex((r) => r.source === '**')
    expect(i).toBeGreaterThanOrEqual(0)
    expect(rw[i].function).toBe('members')
    expect(i).toBeLessThan(all)
  })
  it('index.js exports the members function', () => {
    process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-members-unit'
    const index = req('./index.js')
    expect(typeof index.members).toBe('function')
    expect(typeof index._handleMembers).toBe('function')
    expect(index._membersOptions()).toMatchObject({ region: 'us-central1' })
    expect(index._membersOptions().secrets).toBeUndefined() // no secret is bound to the members function
  })
  for (const f of ['members.js', 'members-core.js', 'members-policy.js']) {
    it(`${f}: no test hook (clock / key header, emulator switch) and nothing that logs an address, uid or token`, () => {
      const text = read('functions', f)
      expect(text).not.toMatch(/x-members-test/i)
      expect(text).not.toMatch(/MEMBERS_TEST_HOOKS/)
      expect(text).not.toMatch(/process\.env\.FUNCTIONS_EMULATOR/)
      expect(text).not.toMatch(/process\.exit\(/)
      // every log call passes action / result / code only
      for (const m of text.matchAll(/log\.(info|warn|error)\(([^)]*)\)/g)) expect(m[2]).not.toMatch(/email|uid|token|link|password/i)
    })
  }
  it('the test-only entry lives outside functions/ and its emulator config points at the temporary tree', () => {
    const entry = read('tools', 'members-emulator', 'test-entry.cjs')
    expect(entry).toMatch(/x-members-test-now/)
    const cfg = JSON.parse(read('tools', 'members-emulator', 'firebase.json'))
    expect(cfg.functions[0].source).toBe('.out/functions')
    for (const k of ['firestore', 'auth', 'functions', 'hub', 'logging']) expect([8080, 9099, 5001, 4400, 4173, 8186, 9199, 5101, 4499, 4599]).not.toContain(cfg.emulators[k].port)
  })
})
