// FUNCTIONS + HOSTING + FIRESTORE + AUTH emulator suite for the server reset (review item 2/3). Local emulators of a
// demo- project ONLY (ruling F guard). Synthetic secrets only. Never a real project, never real secrets.
//   node tools/reset-functions-emulator/run.cjs demo-reset
//
// Ruling 6 (2026-10-23): the fault hooks are TEST-ONLY. This script builds a TEMPORARY functions tree in
// tools/reset-functions-emulator/.out/functions (gitignored): REAL copies of functions/*.js (index.js as index.prod.js),
// functions/package.json and functions/node_modules (copied file by file, symlinks dereferenced — never a junction or a
// symlink into the repo), plus test-entry.cjs as its index.js (the wrapper that reads the x-reset-test-fault header).
// The emulator config (firebase.json here) points functions.source at that tree. The synthetic .secret.local / .env.local
// are written INSIDE the temporary tree (verified gitignored first) and the whole tree is deleted afterwards, always.
const { spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')
const root = path.resolve(__dirname, '..', '..')
const project = process.argv[2] || ''
if (!project.startsWith('demo-')) { console.error(`refused: project "${project || '(none)'}" is not a demo- project`); process.exit(2) }
const outDir = path.join(__dirname, '.out')
const fnTmp = path.join(outDir, 'functions')
const srcFns = path.join(root, 'functions')
const secretFile = path.join(fnTmp, '.secret.local')
const envFile = path.join(fnTmp, '.env.local')

// a directory this script created itself, holding no link of any kind (never follow / delete through a link)
function assertNoLinks(dir) {
  const st = fs.lstatSync(dir)
  if (st.isSymbolicLink()) throw new Error(`refused: ${path.relative(root, dir)} is a link`)
  if (!st.isDirectory()) return
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isSymbolicLink()) throw new Error(`refused: ${path.relative(root, p)} is a link`)
    if (e.isDirectory()) assertNoLinks(p)
  }
}
// sec S-LOW3: no component from this script's directory down to the temporary tree may be a link, and the tree's real
// path must lie inside this directory's real path — checked before the build and before any delete
function assertContained() {
  for (const p of [__dirname, outDir, fnTmp]) {
    if (!fs.existsSync(p)) continue
    if (fs.lstatSync(p).isSymbolicLink()) throw new Error(`refused: ${path.relative(root, p) || '.'} is a link`)
  }
  if (fs.existsSync(fnTmp)) {
    const base = fs.realpathSync(__dirname), real = fs.realpathSync(fnTmp)
    const rel = path.relative(base, real)
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('refused: the temporary tree is not inside tools/reset-functions-emulator')
  }
}
function removeTmp() {
  assertContained()
  if (!fs.existsSync(fnTmp)) return
  assertNoLinks(fnTmp)
  fs.rmSync(fnTmp, { recursive: true, force: true })
}
function buildTmp() {
  removeTmp()
  fs.mkdirSync(fnTmp, { recursive: true })
  assertContained()
  containedOk = true
  for (const f of fs.readdirSync(srcFns)) {
    if (!f.endsWith('.js') || f.endsWith('.test.js')) continue
    fs.copyFileSync(path.join(srcFns, f), path.join(fnTmp, f === 'index.js' ? 'index.prod.js' : f))
  }
  fs.copyFileSync(path.join(srcFns, 'package.json'), path.join(fnTmp, 'package.json'))
  fs.copyFileSync(path.join(__dirname, 'test-entry.cjs'), path.join(fnTmp, 'index.js'))
  // real files (dereference: true copies a link's TARGET as a file / directory, never the link)
  fs.cpSync(path.join(srcFns, 'node_modules'), path.join(fnTmp, 'node_modules'), { recursive: true, dereference: true })
  assertNoLinks(fnTmp)
}

// SYNTHETIC values. TRADOVATE_USER is empty, so tradovate.configured() is false: nothing ever contacts Tradovate.
// TRADOVATE_SECRET carries a sentinel the suite checks never appears in a response or a log.
const SENTINEL = 'SENTINEL-not-a-real-secret-7f3a'
const secrets = { COCKPIT_UID: 'synthetic-owner-uid', TRADOVATE_USER: '', TRADOVATE_PASS: '', TRADOVATE_APP_ID: '', TRADOVATE_APP_VERSION: '', TRADOVATE_CID: '', TRADOVATE_SECRET: SENTINEL, TRADOVATE_ENV: 'demo' }
fs.mkdirSync(outDir, { recursive: true })
let status = 1
// sec info: the synthetic secret files are removed on Ctrl+C / termination too, not only on a normal exit
// sec INFO (04bb334 review): the exit-time unlinks run only once the containment check has passed (never through a link)
let containedOk = false
const cleanup = () => {
  if (!containedOk) return
  try { assertContained() } catch { return }
  for (const f of [secretFile, envFile]) { try { fs.unlinkSync(f) } catch { /* gone */ } }
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { cleanup(); process.exit(130) })
process.on('exit', cleanup)
try {
  buildTmp()
  for (const f of [secretFile, envFile]) {
    const ig = spawnSync('git', ['check-ignore', '-q', path.relative(root, f)], { cwd: root })
    if (ig.status !== 0) throw new Error(`refused: ${path.relative(root, f)} is not gitignored`)
  }
  fs.writeFileSync(secretFile, Object.entries(secrets).map(([k, v]) => `${k}=${v}`).join('\n') + '\n')
  // V2.2: the members function's plain params must be supplied, or the CLI prompts for them on a stdin nobody answers
  fs.writeFileSync(envFile, 'RESET_TEST_FAULTS=1\nWEB_API_KEY=demo-key\nAPP_URL=http://127.0.0.1:5100/\n') // read only by the test-only entry, inside the emulator, demo- project
  // a dedicated config (own ports: never the repo's firebase.json, never a port another emulator holds); the synthetic
  // rules copy must exist before the Firestore emulator starts
  const mk = spawnSync('node', [path.join(root, 'tools', 'erase-emulator', 'mkrules.cjs'), path.join(root, 'firestore.rules'), outDir], { encoding: 'utf8' })
  if (mk.status !== 0) throw new Error('rules copy failed')
  const r = spawnSync('firebase', ['emulators:exec', '--config', 'tools/reset-functions-emulator/firebase.json', '--only', 'functions,firestore,auth,hosting', '--project', project, `"node tools/reset-functions-emulator/inner.cjs ${project}"`], { cwd: root, shell: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, RESET_HTTP_SENTINEL: SENTINEL, RESET_FN_PORT: '5101', RESET_HOSTING_PORT: '5100' }, maxBuffer: 64 * 1024 * 1024 })
  const log = (r.stdout || '') + '\n' + (r.stderr || '')
  fs.writeFileSync(path.join(outDir, 'run.log'), log)
  status = r.status == null ? 1 : r.status
  // secret handling: the sentinel must not appear anywhere in the emulator / function output
  const leaked = log.includes(SENTINEL)
  console.log(log.split('\n').filter((l) => /Tests |Test Files|✓|×|→|FAIL|SECRET-CHECK|TIMING|NOTE/.test(l)).join('\n'))
  console.log(`SECRET-CHECK: sentinel in emulator/function output: ${leaked ? 'FOUND (FAIL)' : 'not found'}`)
  if (leaked) status = 1
} catch (e) {
  console.error(String(e && e.message))
  status = 1
} finally {
  cleanup()
  try { removeTmp() } catch (e) { console.error(String(e && e.message)) }
  console.log(`cleanup: temporary functions tree ${fs.existsSync(fnTmp) ? 'STILL PRESENT' : 'deleted'} (secrets ${[secretFile, envFile].some((f) => fs.existsSync(f)) ? 'STILL PRESENT' : 'deleted'})`)
}
process.exit(status)
