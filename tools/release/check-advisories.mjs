// Release gate: the CURRENT advisory assessment of every locked package (SC-R1 residual, L-SC-R1-03). It asks the npm registry's
// bulk advisory endpoint about package names and versions, nothing else (no project name, no account). Fail closed: an unreachable
// registry, an unreadable answer or an advisory no approval covers is not clearance.
//   node tools/release/check-advisories.mjs [--out <file.json>]     exit 0 = clear (or every advisory covered by a named approval)
// docs/cockpit2/ADVISORY_ACCEPTANCES.json holds the owner's approvals: one advisory, exact versions, one scope, 90 days at most.
// The registry may name an advisory whose range does not include the locked version; it still counts (the stricter reading).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const MAX_DAYS = 90
const ENDPOINT = 'https://registry.npmjs.org/-/npm/v1/security/advisories/bulk'
export const ACCEPTANCES = 'docs/cockpit2/ADVISORY_ACCEPTANCES.json'
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))
const ghsa = (a) => (String(a.url || '').match(/GHSA(?:-[a-z0-9]{4}){3}/) || [])[0] || `npm-${a.id}`

// { name: [versions] } of a lock file: exactly what is sent
export function versionsOf(lock) {
  const m = {}
  for (const [p, e] of Object.entries((lock && lock.packages) || {})) {
    const i = p.lastIndexOf('node_modules/')
    if (i < 0 || !e.version || e.link) continue
    const n = p.slice(i + 13)
    ;(m[n] ??= new Set()).add(e.version)
  }
  return Object.fromEntries(Object.entries(m).map(([n, s]) => [n, [...s].sort()]))
}

export function acceptanceProblems(list, today) {
  if (!Array.isArray(list)) return ['the acceptance list cannot be read']
  return list.flatMap((a, i) => {
    const bad = []
    for (const k of ['advisory', 'package', 'scope', 'reason', 'approvedBy']) if (typeof a[k] !== 'string' || !a[k].trim()) bad.push(`no ${k}`)
    if (!Array.isArray(a.versions) || !a.versions.length || !a.versions.every((v) => /^\d+\.\d+\.\d+[\w.+-]*$/.test(v))) bad.push('exact versions are needed')
    if (!isDay(a.approvedOn) || a.approvedOn > today) bad.push('approvedOn is not a past date')
    if (!isDay(a.expires) || (Date.parse(a.expires) - Date.parse(a.approvedOn)) / 864e5 > MAX_DAYS) bad.push(`expires is not within ${MAX_DAYS} days`)
    return bad.length ? [`acceptance ${i + 1}: ${bad.join('; ')}`] : []
  })
}

// found: { root, functions: { [package]: advisory[] } } | null
export function advisoryVerdict({ found, versions, acceptances, today }) {
  const problems = acceptanceProblems(acceptances, today), open = [], accepted = []
  const scopes = ['root', 'functions']
  if (!found || scopes.some((s) => !found[s] || typeof found[s] !== 'object')) problems.push('no current assessment (the registry could not be asked, or its answer could not be read)')
  else for (const s of scopes) for (const [n, l] of Object.entries(found[s])) for (const a of Array.isArray(l) ? l : [{ title: 'unreadable entry' }]) {
    const at = (versions[s] || {})[n] || [], id = ghsa(a), line = `${s}: ${n} ${at.join(', ')} — ${id} ${a.severity} — ${a.title}`
    const ok = problems.length === 0 && acceptances.find((x) => x.advisory === id && x.package === n && x.scope === s && x.expires >= today && at.length > 0 && at.every((v) => x.versions.includes(v)))
    if (ok) accepted.push(`${line} (accepted by ${ok.approvedBy} until ${ok.expires})`)
    else open.push(line)
  }
  return { ok: problems.length === 0 && open.length === 0, open, accepted, problems }
}

async function ask(body) {
  const r = await fetch(ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  const j = await r.json()
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('not an answer')
  return j
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const json = (p) => JSON.parse(fs.readFileSync(p, 'utf8'))
  const versions = { root: versionsOf(json('package-lock.json')), functions: versionsOf(json('functions/package-lock.json')) }
  let found = null
  try { found = { root: await ask(versions.root), functions: await ask(versions.functions) } } catch (e) { console.log(`the registry could not be asked: ${e.message}`) }
  let acceptances = null
  try { acceptances = json(ACCEPTANCES).acceptances } catch { /* refused below */ }
  const now = new Date(), v = advisoryVerdict({ found, versions, acceptances, today: now.toISOString().slice(0, 10) })
  const count = (o) => Object.values(o).flat().length
  console.log(`asked ${now.toISOString()} about ${count(versions.root)} root and ${count(versions.functions)} functions package versions`)
  for (const x of v.problems) console.log(`FAIL  ${x}`)
  for (const x of v.open) console.log(`OPEN  ${x}`)
  for (const x of v.accepted) console.log(`ACCEPTED  ${x}`)
  console.log(`ADVISORIES: ${v.ok ? (v.accepted.length ? 'CLEAR EXCEPT FOR NAMED ACCEPTANCES' : 'CLEAR') : 'NOT CLEAR'} (${v.open.length} open, ${v.accepted.length} accepted)`)
  const i = process.argv.indexOf('--out')
  if (i > 0) fs.writeFileSync(process.argv[i + 1], JSON.stringify({ askedAt: now.toISOString(), endpoint: ENDPOINT, ...v, found }, null, 2) + '\n')
  process.exitCode = v.ok ? 0 : 1
}
