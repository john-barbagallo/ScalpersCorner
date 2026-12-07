// PRODUCTION-ARTIFACT CHECK (review ruling 2026-10-27, Phase D build correction). Run after `npm run build`, before any
// Hosting deploy:   npm run check:dist   (exit 0 = PASS, 1 = FAIL; prints check names and counts, never matched values)
//
// The release is what release.config.js says (SC-R1.6). This check never reads a VITE_* variable:
//   - every feature that file requires is whole, every feature it excludes is absent (sign-up, erase / reset, playbook)
//   - every accepted feature (ACCEPTED_FEATURES) is still there
//   - the holds stand: broker import off, reset not exported and not rewritten, no bare functions deploy script
//   - no private playbook contents (docs/registry/PLAYBOOK.md)
//   - no broker secrets
//   - no localhost / emulator endpoint
//   - the Firebase project of .firebaserc and the commit being built
//   - FRESH: a clean checkout, the entry script stamped with HEAD and newer than it (tools/bundle-freshness.js)
// It reads dist/, docs/registry/PLAYBOOK.md, .firebaserc and `git rev-parse` — never .env.
import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { checkDist } from './bundle-freshness.js'
import { RELEASE, ACCEPTED_FEATURES } from '../release.config.js'

// The erase dialog, the lock screen's erase / reset buttons, the confirm phrases and the reset request.
export const ERASE_MARKERS = Object.freeze([
  'Erase my trading data', 'Erase this device', 'Erase trading data', 'Erase only this device',
  'ERASE ALL MY TRADING DATA', 'ERASE THIS DEVICE', 'Resume the erase', 'Continue the reset',
  'Clear this device’s Lab copies', 'erase-dialog', 'erase-backdrop', 'resetTradingData',
  // the seal button's literal (straight quotes): a receipt row may still NAME it in curly quotes, as text
  '"Finish the reset"',
])

// CLOUD HISTORY P1: the "Cloud copy" panel and its stored keys
export const CLOUD_HISTORY_MARKERS = Object.freeze(['Cloud copy of your trading history', 'tc-cloud-base-', 'tc-cloud-opened-', 'Copy anyway: bring these trades back'])

// CLOUD HISTORY P2: the automatic sync (header chip slot, the sync host's lock name)
export const CLOUD_SYNC_MARKERS = Object.freeze(['ch-chip-slot', 'tc-cloud-sync-'])

// Broker secrets: the Functions' TRADOVATE_* environment names (the one doc filename shown in the UI is allowed),
// private key blocks, and secret-like keys with a literal value.
export const SECRET_PATTERNS = Object.freeze([
  { name: 'TRADOVATE_* name', re: /TRADOVATE_(?!ACCOUNT_SETUP\.md)[A-Z_]+/g },
  { name: 'private key block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  // a value without spaces (a credential), not UI copy such as password:"Enter your password"
  { name: 'secret literal', re: /\b(?:client_?secret|app_?secret|secret|password)\s*:\s*"[^"\s]{6,}"/gi },
  { name: 'broker client id literal', re: /\bcid\s*:\s*"?\d{3,}/g },
])

// The sign-up screen (src/auth/signupCopy.js): present only when release.config.js says signup, an owner rollout
// decision (docs/cockpit2/AUTH_ONBOARDING.md §5). Without it the release has no way to create an account.
export const SIGNUP_MARKERS = Object.freeze(['Create your account', 'New here? Create an account', 'If this address can be used for a new account'])

// Local / emulator destinations. The Firebase Auth library's bare "http://localhost" constant (no port, no path) is
// library code for its own redirect check, not a destination of this app.
export const LOCAL_PATTERNS = Object.freeze([
  { name: 'loopback URL with port or path', re: /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])[:/]/g },
  { name: '127.0.0.1', re: /127\.0\.0\.1/g },
  { name: 'emulator host:port', re: /\b(?:localhost|0\.0\.0\.0):(?:4000|4400|5000|5001|8080|8085|9000|9099|9199)\b/g },
  { name: 'Functions emulator path', re: /:\d{2,5}\/[a-z0-9-]+\/us-central1/g },
  { name: 'emulator env name', re: /FIREBASE_EMULATOR_HUB|FIRESTORE_EMULATOR_HOST|FIREBASE_AUTH_EMULATOR_HOST/g },
  // src/firebase.js's emulator branch, live only when VITE_FIREBASE_EMULATOR_HOST is set (whatever the host's spelling)
  { name: 'emulator wiring', re: /demo- project on a loopback host only/g },
])

// The minifier may escape non-ASCII characters; compare against the decoded text.
const decode = (s) => s.replace(/\\u([0-9a-fA-F]{4})|\\x([0-9a-fA-F]{2})/g, (_, u, x) => String.fromCharCode(parseInt(u || x, 16)))
const count = (text, re) => (text.match(re) || []).length

// Distinctive playbook lines: each non-blank line without its markdown markup, at least 24 characters.
export function playbookProbes(md) {
  return [...new Set(String(md || '').split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:#+|[-*>]|\d+\.)\s*/, '').replace(/[*_`|]/g, '').trim())
    .filter((l) => l.length >= 24))]
}

// files: [{ name, text }] (text files of dist/). -> { ok, checks: [{ name, ok, detail }] }
export function checkArtifact({ files, playbook, project, commit, signup = false, cloudHistory = false, cloudSync = false }) {
  const checks = []
  const add = (name, ok, detail) => checks.push({ name, ok, detail })
  const names = files.map((f) => f.name)
  const all = decode(files.map((f) => f.text).join('\n'))

  // the interface lives in the scripts and the page; the stylesheet keeps the (inert) erase class rules
  const ui = decode(files.filter((f) => !/\.css$/i.test(f.name)).map((f) => f.text).join('\n'))
  const erase = ERASE_MARKERS.map((m) => [m, ui.split(m).length - 1]).filter(([, n]) => n > 0)
  add('no erase / reset UI or reset API call', erase.length === 0, erase.length ? erase.map(([m, n]) => `${m} x${n}`).join(', ') : `${ERASE_MARKERS.length} markers absent`)

  const ch = CLOUD_HISTORY_MARKERS.filter((m) => ui.includes(m))
  // required: the whole panel, not a part of it
  add(cloudHistory ? 'cloud-history panel present (release.config.js)' : 'no cloud-history panel',
    cloudHistory ? ch.length === CLOUD_HISTORY_MARKERS.length : ch.length === 0,
    `${ch.length} of ${CLOUD_HISTORY_MARKERS.length} cloud-history markers present`)

  const cs = CLOUD_SYNC_MARKERS.filter((m) => ui.includes(m))
  add(cloudSync ? 'cloud sync present (release.config.js)' : 'no cloud sync', cloudSync ? cs.length === CLOUD_SYNC_MARKERS.length : cs.length === 0,
    `${cs.length} of ${CLOUD_SYNC_MARKERS.length} cloud-sync markers present`)

  const probes = playbookProbes(playbook)
  const leaked = probes.filter((p) => all.includes(p))
  add('no private playbook contents', probes.length > 0 && leaked.length === 0 && !names.some((n) => /\.md$/i.test(n)),
    probes.length === 0 ? 'no playbook probes (PLAYBOOK.md missing?)' : leaked.length ? `${leaked.length} of ${probes.length} playbook lines found` : `${probes.length} playbook lines absent`)

  const secrets = SECRET_PATTERNS.map((p) => [p.name, count(all, p.re)]).filter(([, n]) => n > 0)
  add('no broker secrets', secrets.length === 0, secrets.length ? secrets.map(([m, n]) => `${m} x${n}`).join(', ') : 'none')

  const local = LOCAL_PATTERNS.map((p) => [p.name, count(all, p.re)]).filter(([, n]) => n > 0)
  add('no localhost / emulator endpoints', local.length === 0, local.length ? local.map(([m, n]) => `${m} x${n}`).join(', ') : 'none')

  const su = SIGNUP_MARKERS.filter((m) => ui.includes(m))
  add(signup ? 'sign-up screen present (release.config.js)' : 'no sign-up screen', signup ? su.length === SIGNUP_MARKERS.length : su.length === 0,
    `${su.length} of ${SIGNUP_MARKERS.length} sign-up markers present`)

  add('no source maps', !names.some((n) => /\.map$/i.test(n)), names.filter((n) => /\.map$/i.test(n)).join(', ') || 'none')

  const hasProject = Boolean(project) && all.includes(`"${project}"`)
  add('Firebase project', hasProject, project ? `${project} ${hasProject ? 'present' : 'MISSING'}` : 'no project given')

  const hasCommit = Boolean(commit) && all.includes(`"${commit}"`)
  add('commit stamp', hasCommit, commit ? `${commit} ${hasCommit ? 'present' : 'MISSING'}` : 'no commit given')

  return { ok: checks.every((c) => c.ok), checks }
}

// the whole verdict on an artifact, from the committed release configuration only
export function releaseChecks(artifact) {
  const r = checkArtifact({ ...artifact, signup: RELEASE.signup, cloudHistory: RELEASE.cloudHistory, cloudSync: RELEASE.cloudSync })
  const ui = decode(artifact.files.filter((f) => !/\.css$/i.test(f.name)).map((f) => f.text).join('\n'))
  const accepted = ACCEPTED_FEATURES.map((f) => {
    const missing = f.markers.filter((m) => !ui.includes(m))
    return { name: `accepted feature present: ${f.name}`, ok: missing.length === 0, detail: missing.length ? `${missing.length} of ${f.markers.length} markers missing` : 'present' }
  })
  const checks = [...r.checks, ...accepted]
  return { ok: checks.every((c) => c.ok), checks }
}

// the holds, read from the checkout's source. A file that cannot be read is a FAIL.
export function holdChecks(root) {
  const read = (p) => { try { return fs.readFileSync(path.join(root, p), 'utf8') } catch { return null } }
  const json = (p) => { try { return JSON.parse(read(p)) } catch { return null } }
  const index = read('functions/index.js'), policy = read('functions/import-policy.js'), holds = read('functions/release-holds.js')
  const pkg = json('functions/package.json'), fb = json('firebase.json')
  const rewrites = fb && fb.hosting && Array.isArray(fb.hosting.rewrites) ? fb.hosting.rewrites : null
  const row = (name, ok) => ({ name, ok: Boolean(ok), detail: ok ? 'held' : 'NOT held (or unreadable)' })
  return [
    row('hold: broker import off', policy && /^const BROKER_IMPORT_ALLOWED = false$/m.test(policy)),
    row('hold: reset held in code', holds && /^const RESET_HELD = true$/m.test(holds)),
    row('hold: reset export behind the hold', index && /^if \(holds\.RESET_HELD !== true\) exports\.resetTradingData = /m.test(index) && (index.match(/exports\.resetTradingData/g) || []).length === 1),
    row('hold: no Hosting rewrite to the reset', rewrites && !JSON.stringify(fb.hosting).includes('resetTradingData')),
    row('hold: no bare functions deploy script', pkg && pkg.scripts && !Object.values(pkg.scripts).some((v) => /firebase deploy/.test(v))),
  ]
}

const sha = (b) => createHash('sha256').update(b).digest('hex')
// files: [{ name, bytes }] -> the exact candidate this artifact belongs to
export function artifactReceipt({ files, root }) {
  const git = (cmd) => execSync(cmd, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
  const list = files.map((f) => ({ name: f.name, bytes: f.bytes.length, sha256: sha(f.bytes) })).sort((a, b) => (a.name < b.name ? -1 : 1))
  return {
    commit: git('git rev-parse HEAD'), tree: git('git log -1 --format=%T'),
    configSha256: sha(fs.readFileSync(path.join(root, 'release.config.js'))),
    artifactSha256: sha(list.map((f) => `${f.sha256}  ${f.name}\n`).join('')), files: list,
  }
}

function readDist(dir) {
  const out = []
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else {
        const bytes = fs.readFileSync(p)
        out.push({ name: path.relative(dir, p).replace(/\\/g, '/'), bytes, text: /\.(?:js|mjs|css|html|json|txt|map|md|webmanifest|svg)$/i.test(e.name) ? bytes.toString('utf8') : '' })
      }
    }
  }
  walk(dir)
  return out
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.cwd()
  const dist = path.join(root, 'dist')
  if (!fs.existsSync(dist)) { console.error('FAIL: no dist/ (run npm run build first)'); process.exit(1) }
  let project = null
  try { project = JSON.parse(fs.readFileSync(path.join(root, '.firebaserc'), 'utf8')).projects.default } catch { /* reported below */ }
  let commit = null
  try { commit = execSync('git rev-parse --short HEAD', { cwd: root }).toString().trim() } catch { /* reported below */ }
  let playbook = ''
  try { playbook = fs.readFileSync(path.join(root, 'docs/registry/PLAYBOOK.md'), 'utf8') } catch { /* reported below */ }
  const files = readDist(dist)
  const r = releaseChecks({ files, playbook, project, commit })
  const holds = holdChecks(root)
  // V1.4 gate: the artifact must also be FRESH — a clean checkout, its entry script stamped with HEAD and built after it
  const fresh = checkDist(dist, root)
  const checks = [...r.checks, ...holds, ...fresh.checks.map((c) => ({ ...c, name: `fresh: ${c.name}` }))]
  for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}: ${c.detail}`)
  const ok = checks.every((c) => c.ok)
  const at = process.argv.indexOf('--receipt') // the checks and the exact candidate, as a file
  if (at > 0 && process.argv[at + 1]) fs.writeFileSync(process.argv[at + 1], JSON.stringify({ verdict: ok ? 'PASS' : 'FAIL', ...artifactReceipt({ files, root }), checks }, null, 2) + '\n')
  console.log(ok ? 'PRODUCTION ARTIFACT: PASS' : 'PRODUCTION ARTIFACT: FAIL')
  process.exit(ok ? 0 : 1)
}
