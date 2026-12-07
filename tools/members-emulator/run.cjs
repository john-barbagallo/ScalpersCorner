// MEMBERS emulator suites (docs/cockpit2/V2_2_MEMBERS.md). Local emulators of a demo- project ONLY; synthetic accounts,
// synthetic addresses, synthetic secrets. Never a real project. Own ports (firebase.json here): firestore 8286, auth 9399,
// functions 5201, hub 4699, logging 4799 — never a port another emulator holds (checked first; the run refuses if busy).
//   node tools/members-emulator/run.cjs rules demo-members   Firestore + Auth: src/auth/members.emulator.js + auth.emulator.js
//   node tools/members-emulator/run.cjs http  demo-members   Functions + Firestore + Auth: the members Function over HTTP
//   MEMBERS_OWNER_UID=<uid> node tools/members-emulator/run.cjs exec demo-members "<command>"
//        the same temporary tree and emulators, the CURRENT firestore.rules with owner() swapped to MEMBERS_OWNER_UID (the
//        Function's owner is the same uid); runs <command> inside emulators:exec (FIRESTORE_EMULATOR_HOST,
//        FIREBASE_AUTH_EMULATOR_HOST, GCLOUD_PROJECT set) — for a browser journey. Function:
//        http://127.0.0.1:5201/<project>/us-central1/members ; reset continue URL (APP_URL) http://127.0.0.1:5291/
//
// The http suite builds a TEMPORARY functions tree in tools/members-emulator/.out/functions (gitignored): REAL copies of
// functions/*.js (index.js as index.prod.js), functions/package.json and functions/node_modules (copied, links dereferenced:
// never a junction or a symlink into the repo), plus test-entry.cjs as its index.js. The synthetic .secret.local /
// .env.local live INSIDE that tree (verified gitignored first) and the whole tree is deleted afterwards, always.
const { spawnSync } = require('child_process')
const fs = require('fs')
const net = require('net')
const path = require('path')
const root = path.resolve(__dirname, '..', '..')
const [mode, project = ''] = process.argv.slice(2)
if (!['rules', 'http', 'exec'].includes(mode)) { console.error('usage: run.cjs rules|http demo-<id> | exec demo-<id> "<command>"'); process.exit(2) }
const execCmd = process.argv[4] || ''
const execOwner = process.env.MEMBERS_OWNER_UID || ''
if (mode === 'exec') {
  if (!execCmd.trim()) { console.error('refused: exec needs a command'); process.exit(2) }
  // the uid goes into a rules literal and an env file: letters, digits, - and _ only
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(execOwner)) { console.error('refused: set MEMBERS_OWNER_UID to the emulator owner account uid (letters, digits, - _)'); process.exit(2) }
}
if (!project.startsWith('demo-')) { console.error(`refused: project "${project || '(none)'}" is not a demo- project`); process.exit(2) }
const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'firebase.json'), 'utf8'))
const PORTS = ['firestore', 'auth', 'functions', 'hub', 'logging'].map((k) => cfg.emulators[k].port)
const outDir = path.join(__dirname, '.out')
const fnTmp = path.join(outDir, 'functions')
const srcFns = path.join(root, 'functions')
const secretFile = path.join(fnTmp, '.secret.local')
const envFile = path.join(fnTmp, '.env.local')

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
// no component from this directory down to the temporary tree may be a link, and its real path must lie inside this one
function assertContained() {
  for (const p of [__dirname, outDir, fnTmp]) {
    if (fs.existsSync(p) && fs.lstatSync(p).isSymbolicLink()) throw new Error(`refused: ${path.relative(root, p) || '.'} is a link`)
  }
  if (fs.existsSync(fnTmp)) {
    const rel = path.relative(fs.realpathSync(__dirname), fs.realpathSync(fnTmp))
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('refused: the temporary tree is not inside tools/members-emulator')
  }
}
function removeTmp() {
  assertContained()
  if (!fs.existsSync(fnTmp)) return
  assertNoLinks(fnTmp)
  fs.rmSync(fnTmp, { recursive: true, force: true })
}
let containedOk = false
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
  fs.cpSync(path.join(srcFns, 'node_modules'), path.join(fnTmp, 'node_modules'), { recursive: true, dereference: true })
  assertNoLinks(fnTmp)
}
const portFree = (port) => new Promise((resolve) => {
  const s = net.createServer()
  s.once('error', () => resolve(false))
  s.once('listening', () => s.close(() => resolve(true)))
  s.listen(port, '127.0.0.1')
})

// SYNTHETIC values only. TRADOVATE_USER empty: nothing ever contacts Tradovate. The sentinel must never appear in output.
const SENTINEL = 'SENTINEL-members-not-a-real-secret-41c9'
const secrets = { COCKPIT_UID: 'synthetic-owner-uid', TRADOVATE_USER: '', TRADOVATE_PASS: '', TRADOVATE_APP_ID: '', TRADOVATE_APP_VERSION: '', TRADOVATE_CID: '', TRADOVATE_SECRET: SENTINEL, TRADOVATE_ENV: 'demo' }
const cleanup = () => {
  if (!containedOk) return
  try { assertContained() } catch { return }
  for (const f of [secretFile, envFile]) { try { fs.unlinkSync(f) } catch { /* gone */ } }
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { cleanup(); process.exit(130) })
process.on('exit', cleanup)

async function main() {
  let status = 1
  try {
    for (const p of PORTS) if (!(await portFree(p))) throw new Error(`refused: port ${p} is in use (another emulator?) — nothing was started or stopped`)
    fs.mkdirSync(outDir, { recursive: true })
    const mk = spawnSync('node', [path.join(root, 'tools', 'erase-emulator', 'mkrules.cjs'), path.join(root, 'firestore.rules'), outDir], { encoding: 'utf8' })
    if (mk.status !== 0) throw new Error('rules copy failed')
    if (mode === 'exec') {
      // the same synthetic copy, owner() set to the emulator owner account instead of the synthetic uid
      const p = path.join(outDir, 'current.rules')
      const lit = "function owner() { return 'synthetic-owner-uid'; }"
      const t = fs.readFileSync(p, 'utf8')
      if (!t.includes(lit)) throw new Error('rules copy has no owner literal')
      fs.writeFileSync(p, t.replace(lit, `function owner() { return '${execOwner}'; }`))
    }
    let only = 'firestore,auth'
    if (mode === 'http' || mode === 'exec') {
      only = 'functions,firestore,auth'
      buildTmp()
      for (const f of [secretFile, envFile]) {
        const ig = spawnSync('git', ['check-ignore', '-q', path.relative(root, f)], { cwd: root })
        if (ig.status !== 0) throw new Error(`refused: ${path.relative(root, f)} is not gitignored`)
      }
      const s = mode === 'exec' ? { ...secrets, COCKPIT_UID: execOwner } : secrets
      fs.writeFileSync(secretFile, Object.entries(s).map(([k, v]) => `${k}=${v}`).join('\n') + '\n')
      // WEB_API_KEY: any value works against the Auth emulator (sendOobCode goes to it); APP_URL: a local continue URL
      fs.writeFileSync(envFile, mode === 'exec'
        ? `MEMBERS_TEST_HOOKS=1\nMEMBERS_TEST_OWNER_UID=${execOwner}\nWEB_API_KEY=demo-key\nAPP_URL=http://127.0.0.1:5291/\n`
        : 'MEMBERS_TEST_HOOKS=1\nWEB_API_KEY=demo-key\nAPP_URL=http://127.0.0.1:5200/\n')
    }
    const args = ['emulators:exec', '--config', 'tools/members-emulator/firebase.json', '--only', only, '--project', project, `"node tools/members-emulator/inner.cjs ${mode} ${project}"`]
    if (mode === 'exec') {
      // the caller's command reaches inner.cjs through the environment (never re-quoted here); output streams live
      const r = spawnSync('firebase', args, { cwd: root, shell: true, stdio: 'inherit', env: { ...process.env, MEMBERS_EXEC_CMD: execCmd } })
      status = r.status == null ? 1 : r.status
      process.exitCode = status // main returns here; finally below still deletes the tree
      return
    }
    const r = spawnSync('firebase', args, { cwd: root, shell: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, MEMBERS_EXEC_CMD: '' } })
    const log = (r.stdout || '') + '\n' + (r.stderr || '')
    fs.writeFileSync(path.join(outDir, `run-${mode}.log`), log)
    status = r.status == null ? 1 : r.status
    const leaked = log.includes(SENTINEL)
    // the members Function's own log lines: action + code only, never an address
    const fnLines = log.split('\n').filter((l) => /"message":"members/.test(l) || /members (failed|audit)/.test(l))
    const addrInLog = fnLines.some((l) => /@/.test(l) || /Bearer|eyJ/.test(l))
    console.log(log.split('\n').filter((l) => /Tests |Test Files|✓|×|FAIL|NOTE|PROOF/.test(l)).join('\n'))
    console.log(`SECRET-CHECK: sentinel in emulator/function output: ${leaked ? 'FOUND (FAIL)' : 'not found'}`)
    if (mode !== 'rules') console.log(`LOG-CHECK: ${fnLines.length} members log line(s); address / token in them: ${addrInLog ? 'FOUND (FAIL)' : 'none'}`)
    if (leaked || addrInLog) status = 1
  } catch (e) {
    console.error(String(e && e.message))
    status = 1
  } finally {
    cleanup()
    try { removeTmp() } catch (e) { console.error(String(e && e.message)) }
    if (mode !== 'rules') console.log(`cleanup: temporary functions tree ${fs.existsSync(fnTmp) ? 'STILL PRESENT' : 'deleted'} (secrets ${[secretFile, envFile].some((f) => fs.existsSync(f)) ? 'STILL PRESENT' : 'deleted'})`)
  }
  process.exit(status)
}
main()
