// @vitest-environment node
// SC-R1.6 (audit SC-006, SC-008): what a release contains is committed (release.config.js). The shell cannot add or remove a
// feature from a production build, and the check does not read the shell either.
import { describe, it, expect, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { RELEASE, ACCEPTED_FEATURES } from '../../release.config.js'
import { releaseChecks, holdChecks, artifactReceipt } from '../../tools/check-prod-artifact.js'

const SHELL = ['VITE_ENABLE_ERASE', 'VITE_BUNDLE_PLAYBOOK', 'VITE_CLOUD_HISTORY', 'VITE_CLOUD_SYNC', 'VITE_SIGNUP_ENABLED']
const saved = Object.fromEntries(SHELL.map((k) => [k, process.env[k]]))
afterEach(() => { for (const k of SHELL) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] } })
const shell = (v) => { for (const k of SHELL) { if (v === undefined) delete process.env[k]; else process.env[k] = v } }
const define = async (mode) => (await import('../../vite.config.js?t=' + Math.random())).default({ command: 'build', mode }).define
const NAMES = { __CLOUD_HISTORY__: 'cloudHistory', __CLOUD_SYNC__: 'cloudSync', __ERASE_UI__: 'eraseUi', __BUNDLE_PLAYBOOK__: 'bundlePlaybook' }

describe('the committed release', () => {
  it('is what production runs: cloud history and sync in; sign-up, erase, playbook and simulated broker out', () => {
    expect(RELEASE).toEqual({ cloudHistory: true, cloudSync: true, signup: false, eraseUi: false, bundlePlaybook: false, simulatedBroker: false })
    expect(Object.isFrozen(RELEASE)).toBe(true)
  })
  it.each([['nothing set', undefined], ['everything on', '1'], ['everything off', '0'], ['true', 'true']])('a production build is the same whatever the shell says: %s', async (_, v) => {
    shell(v)
    const d = await define('production')
    for (const [c, k] of Object.entries(NAMES)) expect(d[c], c).toBe(String(RELEASE[k]))
    expect(d['import.meta.env.VITE_SIGNUP_ENABLED']).toBe(JSON.stringify(String(RELEASE.signup)))
    expect(d.__SIMULATED_BROKER__).toBe('false')
  })
  it('any other build mode keeps the local switches (emulator journeys)', async () => {
    shell('1')
    expect((await define('emulator')).__CLOUD_HISTORY__).toBe('true')
    expect((await define('emulator')).__ERASE_UI__).toBe('true')
    shell(undefined)
    expect((await define('emulator')).__CLOUD_HISTORY__).toBe('false')
  })
})

describe('the check', () => {
  const js = (t) => ({ files: [{ name: 'index.html', text: '' }, { name: 'assets/a.js', text: t }], playbook: '## P1 — a synthetic private rule that must never ship', project: 'demo-x', commit: 'abc1234' })
  const whole = ACCEPTED_FEATURES.flatMap((f) => f.markers).join('|')
  const base = `"demo-x""abc1234"Cloud copy of your trading history|tc-cloud-base-|tc-cloud-opened-|Copy anyway: bring these trades back|ch-chip-slot|tc-cloud-sync-|${whole}`
  const failed = (t) => releaseChecks(js(t)).checks.filter((c) => !c.ok).map((c) => c.name)
  it('never reads the shell: the same artifact, the same verdict', () => {
    for (const v of [undefined, '1', 'true', '0']) { shell(v); expect(failed(base), String(v)).toEqual([]) }
  })
  it('a missing required feature blocks', () => {
    shell('1')
    expect(failed(base.replace('ch-chip-slot', ''))).toEqual(['cloud sync present (release.config.js)'])
    expect(failed(base.replace('tc-cloud-base-', ''))).toEqual(['cloud-history panel present (release.config.js)'])
    for (const f of ACCEPTED_FEATURES) expect(failed(base.split(f.markers[0]).join('')), f.name).toContain(`accepted feature present: ${f.name}`)
  })
  it('an unintended feature blocks even when the shell asks for it', () => {
    shell('true')
    expect(failed(base + 'Create your account')).toEqual(['no sign-up screen'])
    expect(failed(base + 'Erase my trading data')).toEqual(['no erase / reset UI or reset API call'])
    expect(failed(base + 'P1 — a synthetic private rule that must never ship')).toEqual(['no private playbook contents'])
  })
})

describe('holds', () => {
  it('this checkout: broker import off, reset held and not rewritten, no bare functions deploy script', () => {
    expect(holdChecks(process.cwd()).filter((c) => !c.ok)).toEqual([])
    expect(createRequire(import.meta.url)('../../functions/package.json').scripts.deploy).toBeUndefined()
  })
  it('each hold is really checked', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'holds-'))
    try {
      fs.mkdirSync(path.join(dir, 'functions'))
      fs.writeFileSync(path.join(dir, 'functions/import-policy.js'), 'const BROKER_IMPORT_ALLOWED = true\n')
      fs.writeFileSync(path.join(dir, 'functions/release-holds.js'), 'const RESET_HELD = false\n')
      fs.writeFileSync(path.join(dir, 'functions/index.js'), 'exports.resetTradingData = x\n')
      fs.writeFileSync(path.join(dir, 'functions/package.json'), '{"scripts":{"deploy":"firebase deploy --only functions"}}')
      fs.writeFileSync(path.join(dir, 'firebase.json'), '{"hosting":{"rewrites":[{"source":"/api/x","function":"resetTradingData"}]}}')
      expect(holdChecks(dir).filter((c) => c.ok)).toEqual([])
      fs.rmSync(path.join(dir, 'functions'), { recursive: true })
      fs.rmSync(path.join(dir, 'firebase.json'))
      expect(holdChecks(dir).filter((c) => c.ok)).toEqual([]) // unreadable is never a pass
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  })
  it('a browser always re-reads index.html, so a new release is picked up at the next load', () => {
    const fb = JSON.parse(fs.readFileSync(path.resolve('firebase.json'), 'utf8'))
    // '/' is the address the app is opened at (Hosting matches the requested path, not the file it serves)
    for (const s of ['/', '/index.html']) {
      const h = fb.hosting.headers.find((x) => x.source === s)
      expect(h && h.headers, s).toEqual([{ key: 'Cache-Control', value: 'no-cache' }])
    }
  })
})

describe('receipt', () => {
  it('names the exact candidate: full commit, tree, configuration and every file by hash', () => {
    const r = artifactReceipt({ files: [{ name: 'b.js', bytes: Buffer.from('b') }, { name: 'a.js', bytes: Buffer.from('a') }], root: process.cwd() })
    expect(r.commit).toMatch(/^[0-9a-f]{40}$/)
    expect(r.tree).toMatch(/^[0-9a-f]{40}$/)
    expect(r.configSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(r.files.map((f) => f.name)).toEqual(['a.js', 'b.js'])
    expect(r.files[0].sha256).toBe('ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb')
    expect(r.artifactSha256).toMatch(/^[0-9a-f]{64}$/)
  })
})
