// @vitest-environment node
// PRODUCTION-ARTIFACT REGRESSION (review ruling 2026-10-27, Phase D build correction): a default production build ships no
// erase / reset interface, no reset API call, no playbook, no broker secret, no localhost / emulator endpoint, and carries
// the Firebase project and the commit. Part 1 checks the checker on fixtures; part 2 runs a REAL production build (synthetic
// env: a demo project id and an emulator feed URL that must NOT reach the bundle) and checks its output.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execSync } from 'node:child_process'
import { checkArtifact, releaseChecks, playbookProbes, ERASE_MARKERS, SIGNUP_MARKERS } from '../../tools/check-prod-artifact.js'
import { dirtyFiles } from '../../tools/bundle-freshness.js'

const PLAYBOOK = '# Playbook — synthetic heading for the test\n\n## P1 — a synthetic private rule that must never ship\n- short\n'
const ok = (text) => ({ files: [{ name: 'index.html', text: '<html></html>' }, { name: 'assets/a.js', text }], playbook: PLAYBOOK, project: 'demo-x', commit: 'abc1234' })
const base = 'const p="demo-x",c="abc1234";'
const failed = (r) => r.checks.filter((c) => !c.ok).map((c) => c.name)

describe('production-artifact checker', () => {
  it('a clean artifact passes; the Auth library\'s bare "http://localhost", the setup doc name and pass:"passed" are allowed', () => {
    const r = checkArtifact(ok(base + 'a$="http://localhost";x="docs/TRADOVATE_ACCOUNT_SETUP.md";y={pass:"passed"};z={password:"Enter your password"};w="use “Finish the reset”"'))
    expect(failed(r)).toEqual([])
    expect(r.ok).toBe(true)
  })
  it.each([
    ['erase dialog text', 'Erase my trading data', 'no erase / reset UI or reset API call'],
    ['reset API call', 'fetch("/api/"+"resetTradingData")', 'no erase / reset UI or reset API call'],
    ['typed confirm phrase', 'ERASE ALL MY TRADING DATA', 'no erase / reset UI or reset API call'],
    ['lock resume button', 'Resume the erase…', 'no erase / reset UI or reset API call'],
    ['seal button literal', 'children:"Finish the reset"', 'no erase / reset UI or reset API call'],
    ['\\x-escaped reset call', 'reset\\x54radingData', 'no erase / reset UI or reset API call'],
    ['playbook line', 'P1 — a synthetic private rule that must never ship', 'no private playbook contents'],
    ['broker env name', 'TRADOVATE_SECRET', 'no broker secrets'],
    ['secret literal', 'secret:"s3cr3t-value"', 'no broker secrets'],
    ['private key', '-----BEGIN PRIVATE KEY-----', 'no broker secrets'],
    ['functions emulator', 'Z="http://127.0.0.1:5001/demo-x/us-central1"', 'no localhost / emulator endpoints'],
    ['localhost with port', 'u="http://localhost:8080/v1"', 'no localhost / emulator endpoints'],
    ['auth emulator host', 'h="localhost:9099"', 'no localhost / emulator endpoints'],
    ['emulator wiring with a bare host (auth review LOW-4)', 'h="localhost";throw Error("emulators: demo- project on a loopback host only")', 'no localhost / emulator endpoints'],
  ])('fails on %s', (_, bad, check) => {
    const r = checkArtifact(ok(base + bad))
    expect(r.ok).toBe(false)
    expect(failed(r)).toContain(check)
  })
  it('escaped non-ASCII is decoded before matching', () => {
    expect(failed(checkArtifact(ok(base + '"Clear this device\\u2019s Lab copies"')))).toContain('no erase / reset UI or reset API call')
  })
  it('erase class rules in the stylesheet are not interface; a wrong project, a missing commit or a source map fail', () => {
    const css = { ...ok(base), files: [...ok(base).files, { name: 'assets/a.css', text: '.erase-dialog{color:red}' }] }
    expect(checkArtifact(css).ok).toBe(true)
    expect(failed(checkArtifact({ ...ok(base), project: 'trading-cockpit-other' }))).toEqual(['Firebase project'])
    expect(failed(checkArtifact({ ...ok('const p="demo-x";'), commit: 'abc1234' }))).toEqual(['commit stamp'])
    expect(failed(checkArtifact({ ...ok(base), files: [...ok(base).files, { name: 'assets/a.js.map', text: '' }] }))).toEqual(['no source maps'])
  })
  it('no playbook probes (file missing) is a failure, not a pass', () => {
    expect(failed(checkArtifact({ ...ok(base), playbook: '' }))).toEqual(['no private playbook contents'])
    expect(playbookProbes(PLAYBOOK)).toEqual(['Playbook — synthetic heading for the test', 'P1 — a synthetic private rule that must never ship'])
  })
  it('sign-up: absent unless the build enables it; when enabled, the whole screen is there', async () => {
    const { SIGNUP_COPY } = await import('../auth/signupCopy.js')
    const screen = base + JSON.stringify(SIGNUP_COPY)
    for (const m of SIGNUP_MARKERS) expect(JSON.stringify(SIGNUP_COPY)).toContain(m) // the markers are the screen's own words
    expect(failed(checkArtifact(ok(screen)))).toEqual(['no sign-up screen'])
    expect(checkArtifact({ ...ok(screen), signup: true }).ok).toBe(true)
    expect(failed(checkArtifact({ ...ok(base), signup: true }))).toEqual(['sign-up screen present (release.config.js)'])
  })
  it('the erase markers include the dialog, lock buttons, confirm phrases and the reset function', () => {
    for (const m of ['Erase my trading data', 'ERASE THIS DEVICE', 'Continue the reset', 'resetTradingData']) expect(ERASE_MARKERS).toContain(m)
  })
})

describe('a real default production build passes the check', () => {
  it('erase off, playbook off, emulator feed URL excluded, project + commit present', async () => {
    const { build } = await import('vite')
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-artifact-'))
    const saved = { ...process.env }
    try {
      // SC-R1.6: a hostile shell — none of it may reach a production build, and none of it is read by the check
      for (const k of ['VITE_ENABLE_ERASE', 'VITE_BUNDLE_PLAYBOOK', 'VITE_CLOUD_HISTORY', 'VITE_CLOUD_SYNC']) process.env[k] = k.includes('CLOUD') ? '0' : '1'
      process.env.VITE_SIGNUP_ENABLED = 'true'
      process.env.NODE_ENV = 'production'
      process.env.VITE_FIREBASE_PROJECT_ID = 'demo-artifact-check' // synthetic; shell env wins over any .env
      process.env.VITE_FEED_BASE_URL = 'http://127.0.0.1:5001/demo-artifact-check/us-central1' // must not reach the bundle
      await build({ configFile: path.resolve('vite.config.js'), mode: 'production', logLevel: 'silent', build: { outDir: out, emptyOutDir: true } })
      const files = []
      const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.push({ name: path.relative(out, p).replace(/\\/g, '/'), text: /\.(js|css|html)$/.test(e.name) ? fs.readFileSync(p, 'utf8') : '' }) } }
      walk(out)
      // the stamp names HEAD, plus '-dirty' when built from uncommitted code (vite.config.js; release builds are clean)
      const commit = execSync('git rev-parse --short HEAD').toString().trim() + (dirtyFiles(process.cwd()).length ? '-dirty' : '')
      const r = releaseChecks({ files, playbook: fs.readFileSync(path.resolve('docs/registry/PLAYBOOK.md'), 'utf8'), project: 'demo-artifact-check', commit })
      expect(r.checks.filter((c) => !c.ok)).toEqual([])
      // the erase watch (protection) still ships: it reads the reset generation
      const js = files.map((f) => f.text).join('\n')
      expect(js).toContain('"meta","reset"')
      // the lock still ships, with the default build's text (no erase / reset step offered)
      expect(js).toContain('This version of the cockpit cannot continue it')
      expect(js).not.toContain('Resume it here')
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]
      Object.assign(process.env, saved)
      fs.rmSync(out, { recursive: true, force: true })
    }
  }, 180000)
})
