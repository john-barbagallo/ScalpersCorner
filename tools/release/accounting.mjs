// COMPLETE TEST ACCOUNTING (SC-R1 residual, L-SC-R1-01). PURE. A suite's exit code says that what ran did not fail; this says
// that what should have run, ran: every file the suite owns was collected, every declared test of it is there under its own
// name (test-inventory.json), and nothing was left out except a recorded exclusion (test-exclusions.json).
import { createHash } from 'node:crypto'

const EXECUTED = ['passed', 'failed']

// vitest's JSON report -> { total, files: { [path]: [{ name, status }] } } | null
export function readReport(json, root) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.testResults)) return null
  const base = String(root).replace(/\\/g, '/').replace(/\/?$/, '/').toLowerCase()
  const files = {}
  for (const r of json.testResults) {
    const full = String(r.name).replace(/\\/g, '/')
    const f = full.toLowerCase().startsWith(base) ? full.slice(base.length) : full
    if (files[f]) return null // one file twice: two runs in one report
    files[f] = (r.assertionResults || []).map((a) => ({ name: String(a.fullName), status: String(a.status) }))
  }
  return { total: json.numTotalTests, files }
}

const digest = (tests) => createHash('sha256').update(tests.map((x) => x.name).sort().join('\n')).digest('hex').slice(0, 16)
// the declared inventory of one suite: { [path]: { tests, names } }
export function inventoryOf(report) {
  return Object.fromEntries(Object.entries(report.files).sort().map(([f, l]) => [f, { tests: l.length, names: digest(l) }]))
}

// suite: { id, alsoRuns? }; owned: the files of reconcile(); exclusions: the whole list -> problems ([] = every test accounted for)
export function accountProblems({ suite, owned, report, inventory, exclusions }) {
  if (!report) return ['no readable test report: nothing is accounted for']
  if (!inventory || typeof inventory !== 'object') return ['no declared inventory for this suite']
  const out = [], mine = (exclusions || []).filter((e) => e.suite === suite.id)
  const want = [...owned, ...(suite.alsoRuns || [])]
  for (const e of mine) for (const k of ['reason', 'evidence', 'recorded']) if (!String(e[k] || '').trim()) out.push(`exclusion ${e.file} › ${e.test} has no ${k}`)
  for (const f of want) {
    const l = report.files[f]
    if (!l) { out.push(`${f}: not collected`); continue }
    if (!l.length) { out.push(`${f}: no test was collected`); continue }
    const d = inventory[f]
    if (!d) out.push(`${f}: not in the declared inventory`)
    else if (d.tests !== l.length) out.push(`${f}: ${l.length} tests collected, ${d.tests} declared`)
    else if (d.names !== digest(l)) out.push(`${f}: test names differ from the declared ones`)
  }
  for (const f of Object.keys(inventory)) if (!want.includes(f)) out.push(`${f}: declared, but this suite does not own it`)
  const all = Object.entries(report.files)
  for (const [f] of all) if (!want.includes(f)) out.push(`${f}: collected but not declared`)
  for (const [f, l] of all) for (const x of l) {
    if (EXECUTED.includes(x.status)) continue
    if (!mine.some((e) => e.file === f && e.test === x.name)) out.push(`${f} › ${x.name}: not executed (${x.status})`)
  }
  for (const e of mine) {
    const x = (report.files[e.file] || []).find((y) => y.name === e.test)
    if (!x || EXECUTED.includes(x.status)) out.push(`exclusion ${e.file} › ${e.test} is stale (${x ? 'the test runs now' : 'no such test'})`)
  }
  const listed = all.reduce((n, [, l]) => n + l.length, 0)
  if (report.total !== listed) out.push(`${report.total} tests in the total, ${listed} listed`)
  return out
}
