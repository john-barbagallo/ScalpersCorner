// STALE-BUNDLE GUARD (review ruling 2026-11-01, V1.4 final release gate, requirement 2). A browser test or a release check
// may only report on a bundle BUILT FROM the commit it names. Before the V1.4 gate, a harness rebuild step silently built
// nothing and the scenarios passed on an older bundle. This check makes that a FAIL:
//   - the checkout must be clean (dirtyFiles): otherwise the commit stamp would not describe the code in the bundle;
//   - the bundle's entry script (the one index.html loads) must carry the build stamp "<short HEAD>" (__APP_COMMIT__)
//     exactly: vite.config.js stamps "<short HEAD>-dirty" when it builds from a dirty tree, which never matches — so a
//     tree cleaned AFTER a dirty build still fails;
//   - the entry script must be newer than the HEAD commit (a bundle older than the commit cannot contain it). A cheap
//     extra only: copying a dist refreshes mtimes, and a commit dated in the future (clock skew) fails it — the stamp is
//     the binding.
// A harness then checks in the browser that the page really loaded that entry script (entryOf + the served src).
//   node tools/bundle-freshness.js <dist dir> [<repo root>]     exit 0 = PASS, 1 = FAIL
// Reads only the dist directory and `git`; never .env.
import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// index.html -> the module entry script path, relative to the dist root (base path and leading slash removed)
export function entryOf(indexHtml, base = '/') {
  const m = String(indexHtml || '').match(/<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/i)
  if (!m) return null
  let src = m[1].split('?')[0]
  if (base !== '/' && src.startsWith(base)) src = src.slice(base.length)
  return src.replace(/^\.?\//, '')
}

// porcelain status lines -> the ones that make a build differ from HEAD: every tracked change, and untracked (not
// ignored) files where Vite reads its input (src/, public/, index.html, vite.config.js). Ignored files (.env) never count.
const VITE_INPUT = /^\?\? (?:"?)(?:src\/|public\/|index\.html$|vite\.config\.js$)/
export const buildRelevant = (lines) => lines.filter((l) => l.trim() && (!l.startsWith('?? ') || VITE_INPUT.test(l)))
export function dirtyFiles(root) {
  const out = execSync('git status --porcelain --untracked-files=all', { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] }).toString()
  return buildRelevant(out.split(/\r?\n/))
}

// -> { commit, commitMs } of a CLEAN checkout; throws when a build now would contain code that is in no commit
export function expectedBuild(root) {
  const run = (cmd) => execSync(cmd, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
  const dirty = dirtyFiles(root)
  if (dirty.length) throw new Error(`uncommitted changes in ${dirty.length} file(s) the build reads: a bundle built now would not match its commit stamp`)
  return { commit: run('git rev-parse --short HEAD'), commitMs: Number(run('git log -1 --format=%ct')) * 1000 }
}

// { indexHtml, entryText, entryMs, commit, commitMs, base } -> { ok, checks: [{ name, ok, detail }], entry }
export function checkFresh({ indexHtml, entryText, entryMs, commit, commitMs, base = '/' }) {
  const checks = []
  const add = (name, ok, detail) => checks.push({ name, ok, detail })
  const entry = entryOf(indexHtml, base)
  add('entry script', Boolean(entry) && typeof entryText === 'string', entry ? `${entry}${typeof entryText === 'string' ? '' : ' (missing)'}` : 'no module script in index.html')
  const stamped = Boolean(commit) && typeof entryText === 'string' && entryText.includes(`"${commit}"`)
  add('commit stamp', stamped, commit ? `${commit} ${stamped ? 'present' : 'MISSING (stale or foreign bundle)'}` : 'no commit given')
  const newer = Number.isFinite(entryMs) && Number.isFinite(commitMs) && entryMs >= commitMs
  add('built after the commit', newer, Number.isFinite(entryMs) && Number.isFinite(commitMs) ? `${new Date(entryMs).toISOString()} vs commit ${new Date(commitMs).toISOString()}` : 'times unknown')
  return { ok: checks.every((c) => c.ok), checks, entry }
}

// dist dir + repo root -> checkFresh result (expectedBuild failures are a FAIL, not an exception)
export function checkDist(dist, root, base = '/') {
  let exp
  try { exp = expectedBuild(root) } catch (e) { return { ok: false, checks: [{ name: 'clean checkout', ok: false, detail: e.message }], entry: null } }
  let indexHtml = ''
  try { indexHtml = fs.readFileSync(path.join(dist, 'index.html'), 'utf8') } catch { /* reported as no entry */ }
  const entry = entryOf(indexHtml, base)
  let entryText, entryMs
  if (entry) {
    try { entryText = fs.readFileSync(path.join(dist, entry), 'utf8'); entryMs = fs.statSync(path.join(dist, entry)).mtimeMs } catch { /* reported */ }
  }
  const r = checkFresh({ indexHtml, entryText, entryMs, ...exp, base })
  return { ...r, commit: exp.commit, checks: [{ name: 'clean checkout', ok: true, detail: exp.commit }, ...r.checks] }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dist, root = process.cwd(), base = '/'] = process.argv.slice(2)
  if (!dist) { console.error('usage: node tools/bundle-freshness.js <dist dir> [<repo root>] [<base path>]'); process.exit(1) }
  const r = checkDist(path.resolve(dist), path.resolve(root), base)
  for (const c of r.checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}: ${c.detail}`)
  console.log(r.ok ? 'FRESH BUNDLE: PASS' : 'FRESH BUNDLE: FAIL')
  process.exit(r.ok ? 0 : 1)
}
