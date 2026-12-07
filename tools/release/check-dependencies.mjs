// Release gate: REPRODUCIBILITY of the dependencies. Direct dependencies are bounded and locked, locked packages come from the npm
// registry with an integrity hash, and what is installed here is what is locked. Offline: it reads files only.
// It is NOT an advisory assessment (check-advisories.mjs) and says nothing about whether a package is safe.
//   node tools/release/check-dependencies.mjs    exit 0 = PASS, 1 = FAIL
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export function dependencyProblems({ pkg, lock, nvmrc = null, root = true }) {
  const out = []
  const direct = { ...pkg.dependencies, ...pkg.devDependencies }, locked = (lock && lock.packages) || {}
  const top = locked[''] || {}, topDirect = { ...top.dependencies, ...top.devDependencies }
  for (const [n, r] of Object.entries(direct)) {
    if (!/^[~^]?\d+\.\d+\.\d+$/.test(r)) out.push(`${n}: range "${r}" is not bounded`)
    if (!locked[`node_modules/${n}`] || topDirect[n] !== r) out.push(`${n}: not in the lock file as declared`)
  }
  for (const [p, e] of Object.entries(locked)) {
    if (!p || e.link || e.inBundle) continue
    if (!e.integrity || !/^https:\/\/registry\.npmjs\.org\//.test(e.resolved || '')) out.push(`${p}: no integrity hash or not from the npm registry`)
  }
  if (!pkg.engines || !pkg.engines.node) out.push('engines.node is not set')
  if (root && !/^\d+\.\d+\.\d+\s*$/.test(nvmrc || '')) out.push('.nvmrc does not name one Node version')
  return out
}

// hidden: node_modules/.package-lock.json, npm's own record of the installed tree
export function installedProblems(lock, hidden) {
  if (!hidden || !hidden.packages) return ['no install record (run npm ci)']
  const out = [], want = lock.packages, have = hidden.packages
  for (const [p, e] of Object.entries(want)) {
    if (!p || e.link) continue
    const h = have[p]
    if (!h) { if (!e.optional && !e.devOptional) out.push(`${p}: locked but not installed`) }
    else if (h.version !== e.version) out.push(`${p}: ${h.version} installed, ${e.version} locked`)
    else if (e.integrity && h.integrity !== e.integrity) out.push(`${p}: the installed integrity hash is another one`)
  }
  for (const p of Object.keys(have)) if (p && !want[p]) out.push(`${p}: installed but not locked`)
  return out
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const json = (p) => JSON.parse(fs.readFileSync(p, 'utf8'))
  const hidden = (d) => { try { return json(`${d}node_modules/.package-lock.json`) } catch { return null } }
  const problems = [
    ...dependencyProblems({ pkg: json('package.json'), lock: json('package-lock.json'), nvmrc: fs.existsSync('.nvmrc') ? fs.readFileSync('.nvmrc', 'utf8') : '' }),
    ...dependencyProblems({ pkg: json('functions/package.json'), lock: json('functions/package-lock.json'), root: false }).map((x) => `functions: ${x}`),
    ...installedProblems(json('package-lock.json'), hidden('')),
    ...installedProblems(json('functions/package-lock.json'), hidden('functions/')).map((x) => `functions: ${x}`),
  ]
  for (const p of problems) console.log(`FAIL  ${p}`)
  console.log(problems.length ? `REPRODUCIBILITY: FAIL (${problems.length})` : 'REPRODUCIBILITY: PASS (this is not an advisory assessment)')
  process.exit(problems.length ? 1 : 0)
}
