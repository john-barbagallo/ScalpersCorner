// THE readiness verdict for one candidate commit (SC-R1.7, SC-R1 residual). It deploys nothing and needs no credentials.
//   node tools/release/verify-release.mjs --list                              suites, files, nothing run
//   node tools/release/verify-release.mjs --run all|<id>[,<id>] --out <dir>   run suites; every attempt keeps its own log and report
//   ... --journey-artifact <dir> --receipt-for <id>=<file>                    evidence of a manual suite (manual.mjs, journey-artifact.mjs)
//   node tools/release/verify-release.mjs --write-inventory --out <dir>       declare the tests of the latest reports (then review, commit, run again)
// A suite passes only when it did not fail AND every declared test of it is accounted for (accounting.mjs). Results accumulate in
// receipt.json for the SAME commit and tree only; earlier receipts and attempts are kept (receipts.mjs). Exit 0 only when READY.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { SUITES, testFiles, reconcile, verdict } from './suites.mjs'
import { readReport, inventoryOf, accountProblems } from './accounting.mjs'
import { openReceipt, saveReceipt, attemptDir, identityProblems, suiteEnv, environment } from './receipts.mjs'
import { CHECKLISTS, manualProblems } from './manual.mjs'
import { artifactRecord, candidateOf, fileSha } from './journey-artifact.mjs'

const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null }
const root = process.cwd()
const json = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return null } }
const INVENTORY = path.join(root, 'tools/release/test-inventory.json')
const start = candidateOf(root), { commit, tree } = start
const rec = reconcile(testFiles(root))
console.log(`candidate ${commit} tree ${tree}`)
console.log(`test files ${rec.files}; in no suite ${rec.unowned.length}; in two ${rec.shared.length}`)
for (const s of SUITES) console.log(`  ${s.id.padEnd(26)} ${String(rec.bySuite[s.id].length).padStart(4)} file(s)  ${s.kind}${s.known ? `  known failing: ${s.known}` : ''}`)
if (rec.unowned.length || rec.shared.length) { console.error('FAIL: test files outside the suites', rec.unowned, rec.shared); process.exit(1) }
if (process.argv.includes('--list')) process.exit(0)

const out = path.resolve(arg('--out') || 'verify-out')
if (process.argv.includes('--write-inventory')) {
  const inv = json(INVENTORY) || {}
  for (const s of SUITES.filter((x) => rec.bySuite[x.id].length)) {
    const last = fs.readdirSync(path.join(out, 'attempts')).filter((d) => d.replace(/-\d+$/, '') === s.id).sort().pop()
    const r = last && readReport(json(path.join(out, 'attempts', last, 'report.json')), root)
    if (r) inv[s.id] = inventoryOf(r)
  }
  fs.writeFileSync(INVENTORY, JSON.stringify(inv, null, 1) + '\n')
  console.log(`declared: ${Object.entries(inv).map(([k, v]) => `${k} ${Object.values(v).reduce((n, x) => n + x.tests, 0)}`).join(', ')}`)
  process.exit(0)
}
if (start.dirty.length) { console.error(`FAIL: uncommitted changes (${start.dirty.length}); a verdict names an exact commit`); process.exit(1) }

const receipt = openReceipt(out, start, process.version)
const inventory = json(INVENTORY) || {}, exclusions = (json(path.join(root, 'tools/release/test-exclusions.json')) || {}).exclusions
const record = (id, dir, result) => {
  const at = { suite: id, at: new Date().toISOString(), dir: path.relative(out, dir).replace(/\\/g, '/'), ...result }
  receipt.attempts.push(at)
  receipt.results[id] = at
  saveReceipt(out, receipt)
}
const want = (arg('--run') || '').split(',').filter(Boolean)
const problems = []
for (const s of SUITES.filter((x) => x.kind !== 'manual' && (want.includes('all') || want.includes(x.id)))) {
  const dir = attemptDir(out, s.id), at = Date.now(), report = path.join(dir, 'report.json')
  console.log(`RUN  ${s.id}`)
  const r = spawnSync(s.command, { cwd: root, shell: true, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: suiteEnv(process.env, report) })
  const text = `$ ${s.command}\n${r.stdout || ''}${r.stderr || ''}`
  fs.writeFileSync(path.join(dir, 'run.log'), text)
  const totals = (text.replace(/\u001b\[[0-9;]*m/g, '').match(/^\s*(?:Test Files|Tests)\s+.*$/gm) || []).map((x) => x.trim())
  const owned = rec.bySuite[s.id]
  const accounting = owned.length ? accountProblems({ suite: s, owned, report: readReport(json(report), root), inventory: inventory[s.id], exclusions }) : []
  const moved = identityProblems(start, candidateOf(root))
  problems.push(...moved)
  record(s.id, dir, { status: r.status === 0 && !accounting.length && !moved.length ? 'pass' : 'fail', commit, command: s.command, environment: environment(), exit: r.status, seconds: Math.round((Date.now() - at) / 1000), totals, accounting, ...(moved.length ? { identity: moved } : {}), logSha256: createHash('sha256').update(text).digest('hex'), ...(fs.existsSync(report) ? { reportSha256: fileSha(report) } : {}) })
  console.log(`${receipt.results[s.id].status.toUpperCase()}  ${s.id}  ${totals.join(' | ')}`)
  for (const p of accounting.slice(0, 10)) console.log(`      ${p}`)
}
process.argv.forEach((a, i) => {
  if (a !== '--receipt-for') return
  const [id, f] = String(process.argv[i + 1] || '').split(/=(.*)/s)
  if (!CHECKLISTS[id]) { console.error(`--receipt-for: ${id} is not a manual suite`); process.exit(1) }
  let artifact = null
  try { artifact = artifactRecord(path.resolve(arg('--journey-artifact')), start) } catch (e) { console.log(`journey artifact: ${e.message}`) }
  const scripts = Object.fromEntries(CHECKLISTS[id].scripts.map((x) => [x, fileSha(path.join(root, x))]))
  const bad = manualProblems({ group: id, receipt: json(f), candidate: start, artifact, scripts })
  const dir = attemptDir(out, id)
  if (fs.existsSync(f)) fs.copyFileSync(f, path.join(dir, 'receipt.json'))
  record(id, dir, { status: bad.length ? 'fail' : 'pass', commit, checks: CHECKLISTS[id].checks.length, accounting: bad, artifact: artifact && artifact.sha256 })
  console.log(`${bad.length ? 'FAIL' : 'PASS'}  ${id}  ${CHECKLISTS[id].checks.length} required checks`)
  for (const p of bad.slice(0, 10)) console.log(`      ${p}`)
})
problems.push(...identityProblems(start, candidateOf(root)))
const v = verdict(receipt.results, commit, SUITES, [...new Set(problems)])
Object.assign(receipt, v, { reconciliation: { files: rec.files, perSuite: Object.fromEntries(Object.entries(rec.bySuite).map(([k, l]) => [k, l.length])) } })
saveReceipt(out, receipt)
console.log(`READINESS: ${v.verdict}`)
for (const r of v.reasons) console.log(`  - ${r}`)
process.exit(v.verdict === 'READY' ? 0 : 1)
