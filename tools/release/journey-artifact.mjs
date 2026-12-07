// The artifact the browser and mobile journeys run against, and the receipts they produce (SC-R1 residual, L-SC-R1-02).
//   node tools/release/journey-artifact.mjs build <dir>                                  build the candidate for the local emulators
//   node tools/release/journey-artifact.mjs receipts <dir> <outDir> <run.json>...   write browser-journeys.json and mobile.json
// Same code and same release features as production; the Firebase addresses are the local emulators' (project demo-ch), so this build
// is never a release. verify-release.mjs recomputes the identity from the files.
import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { ARTIFACT_SCHEMA, CHECKLISTS, MANUAL_SCHEMA } from './manual.mjs'
import { RELEASE } from '../../release.config.js'

const sha = (b) => createHash('sha256').update(b).digest('hex')
export const fileSha = (f) => sha(fs.readFileSync(f))
const filesOf = (dir, at = '') => fs.readdirSync(path.join(dir, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesOf(dir, `${at}${e.name}/`) : [`${at}${e.name}`])).sort()

export function artifactRecord(dir, { commit, tree, releaseConfigSha256 }) {
  const files = filesOf(dir), stamp = commit.slice(0, 7)
  const js = files.filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
  if (js.some((t) => t.includes(`${stamp}-dirty`))) throw new Error('the build is stamped dirty')
  if (!js.some((t) => t.includes(stamp))) throw new Error(`the build carries no stamp of ${stamp}`)
  return { schema: ARTIFACT_SCHEMA, commit, tree, releaseConfigSha256, files: files.length, index: fileSha(path.join(dir, 'index.html')), sha256: sha(files.map((f) => `${f} ${fileSha(path.join(dir, f))}`).join('\n')) }
}

export const journeyEnv = (release) => ({
  VITE_CLOUD_HISTORY: release.cloudHistory ? '1' : '', VITE_CLOUD_SYNC: release.cloudSync ? '1' : '', VITE_ENABLE_ERASE: release.eraseUi ? '1' : '',
  VITE_BUNDLE_PLAYBOOK: release.bundlePlaybook ? '1' : '', VITE_SIGNUP_ENABLED: String(Boolean(release.signup)),
  VITE_FIREBASE_API_KEY: 'demo-key', VITE_FIREBASE_AUTH_DOMAIN: 'localhost', VITE_FIREBASE_PROJECT_ID: 'demo-ch', VITE_FIREBASE_APP_ID: 'demo-app',
  VITE_FIREBASE_EMULATOR_HOST: '127.0.0.1', VITE_FIREBASE_EMULATOR_AUTH_PORT: '9398', VITE_FIREBASE_EMULATOR_FIRESTORE_PORT: '8287',
})

// runs: what the two scripts wrote -> { [group]: receipt }. A run without a served page leaves an entry no artifact matches.
export function journeyReceipts(runs, artifact) {
  const served = [...new Set(runs.flatMap((r) => (r.servedIndex && r.servedIndex.length ? r.servedIndex : ['none'])))]
  return Object.fromEntries(Object.keys(CHECKLISTS).map((group) => [group, {
    schema: MANUAL_SCHEMA, group, commit: artifact.commit, tree: artifact.tree, artifact: { sha256: artifact.sha256, servedIndex: served },
    scripts: Object.fromEntries(runs.map((r) => [r.script, r.scriptSha256])),
    checks: runs.flatMap((r) => r.checks).filter((c) => c.group === group).map(({ id, ok, detail }) => ({ id, ok, detail })),
  }]))
}

export function candidateOf(root) {
  const git = (c) => execSync(`git ${c}`, { cwd: root }).toString().trim()
  return { commit: git('rev-parse HEAD'), tree: git('log -1 --format=%T'), dirty: git('status --porcelain').split('\n').filter(Boolean), releaseConfigSha256: fileSha(path.join(root, 'release.config.js')) }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, dir, out, ...runs] = process.argv.slice(2), c = candidateOf(process.cwd())
  if (c.dirty.length) { console.error(`FAIL: uncommitted changes (${c.dirty.length})`); process.exit(1) }
  if (cmd === 'build') execSync(`npx vite build --mode journey --outDir "${path.resolve(dir)}" --emptyOutDir`, { stdio: 'inherit', env: { ...process.env, ...journeyEnv(RELEASE) } })
  const a = artifactRecord(path.resolve(dir), c)
  if (cmd === 'receipts') {
    fs.mkdirSync(out, { recursive: true })
    const r = journeyReceipts(runs.map((f) => JSON.parse(fs.readFileSync(f, 'utf8'))), a)
    for (const [g, x] of Object.entries(r)) fs.writeFileSync(path.join(out, `${g}.json`), JSON.stringify(x, null, 2) + '\n')
  }
  console.log(JSON.stringify(a, null, 2))
}
