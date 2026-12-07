// RECEIPTS ARE APPEND-ONLY (SC-R1 residual, L-SC-R1-01). A receipt of another commit, or one that cannot be read, is renamed, never
// overwritten; each attempt of a suite has a directory of its own; receipt.json lists every attempt of its commit, failed or not.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const free = (dir, stem) => { for (let n = 1; ; n++) { const p = path.join(dir, `${stem}-${n}.json`); if (!fs.existsSync(p)) return p } }

export function openReceipt(dir, { commit, tree }, node) {
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, 'receipt.json')
  if (fs.existsSync(file)) {
    let r = null
    try { r = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { /* kept below */ }
    if (r && r.commit === commit && r.tree === tree && r.results && Array.isArray(r.attempts)) return r
    fs.renameSync(file, free(dir, r && /^[0-9a-f]{40}$/.test(r.commit || '') ? `receipt-${r.commit.slice(0, 12)}` : 'receipt-unreadable'))
  }
  return { commit, tree, node, results: {}, attempts: [] }
}
export function saveReceipt(dir, receipt) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n')
}
// a new, empty directory for one attempt of one suite
export function attemptDir(dir, id) {
  for (let n = 1; ; n++) {
    const p = path.join(dir, 'attempts', `${id}-${String(n).padStart(2, '0')}`)
    if (!fs.existsSync(p)) { fs.mkdirSync(p, { recursive: true }); return p }
  }
}
// { commit, tree, dirty: [files] } before and after the checks -> problems
export function identityProblems(start, end) {
  const out = []
  if (start.dirty.length) out.push(`candidate: ${start.dirty.length} uncommitted working files at the start`)
  if (end.commit !== start.commit) out.push(`candidate: the commit changed while the checks ran (${String(end.commit).slice(0, 7)})`)
  if (end.tree !== start.tree) out.push('candidate: the tree changed while the checks ran')
  if (end.dirty.length) out.push(`candidate: uncommitted working files at the end (${end.dirty.slice(0, 3).join(', ')})`)
  return out
}

// the environment of a suite: these variables override the worker limit of its command (resolveConfig: VITEST_MAX_WORKERS in
// vitest 5; the FORKS/THREADS pairs in vitest 2.1.9, kept so an older checkout of the runner cannot be raised either)
const WORKER_VARS = ['VITEST_MAX_WORKERS', 'VITEST_MAX_FORKS', 'VITEST_MIN_FORKS', 'VITEST_MAX_THREADS', 'VITEST_MIN_THREADS']
export const suiteEnv = (env, report) => ({ ...Object.fromEntries(Object.entries(env).filter(([k]) => !WORKER_VARS.includes(k.toUpperCase()))), VERIFY_JSON: report })
export const environment = () => ({ platform: `${os.platform()} ${os.release()} ${os.arch()}`, cpu: (os.cpus()[0] || { model: 'unknown' }).model.trim(), logicalCpus: os.cpus().length, memoryGiB: Math.round(os.totalmem() / 2 ** 30), node: process.version })
