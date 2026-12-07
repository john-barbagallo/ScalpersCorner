// THE list of verification suites (SC-R1.7). Every test file of the repository belongs to exactly one suite (reconcile()
// fails otherwise), so no file can be written and never run. tools/release/verify-release.mjs runs them and gives the verdict.
// `required` suites must PASS on the exact candidate commit, or readiness is BLOCKED. A suite that was not run is not a pass.
import fs from 'node:fs'
import path from 'node:path'

const EMU = (cfg, project, run) => `firebase emulators:exec --config ${cfg} --only firestore,auth --project ${project} "${run}"`
export const SUITES = Object.freeze([
  { id: 'unit', title: 'Unit, component, App and functions tests (npm test)', required: true, kind: 'local',
    owns: (f) => /\.test\.(?:jsx?|mjs)$/.test(f), command: 'npx vitest run --no-color --maxWorkers=2' },
  { id: 'production-config', title: 'App and hook tests with the production switches', required: true, kind: 'local',
    owns: (f) => /\.prodtest\.jsx$/.test(f), command: 'npx vitest run --config vitest.production.config.js --no-color' },
  { id: 'emulator-cloud', title: 'Cloud history against the rules', required: true, kind: 'emulator',
    owns: (f) => /^src\/cloudHistory\/(cloudHistory|integrity)\.emulator\.js$/.test(f), command: EMU('tools/cloud-emulator/firebase.json', 'demo-ch', 'node tools/cloud-emulator/run.cjs demo-ch') },
  { id: 'emulator-cloud-new-files', title: 'Cloud history: any number of new files', required: true, kind: 'emulator',
    owns: (f) => f === 'src/cloudHistory/newFiles.emulator.js', command: EMU('tools/cloud-emulator/firebase.json', 'demo-ch', 'node tools/cloud-emulator/run.cjs demo-ch newFiles') },
  { id: 'emulator-workspace', title: 'Evaluation workspaces against the rules', required: true, kind: 'emulator',
    owns: (f) => f === 'src/workspace/workspace.emulator.js', command: EMU('tools/workspace-emulator/firebase.json', 'demo-ws', 'node tools/workspace-emulator/run.cjs demo-ws') },
  { id: 'emulator-journal', title: 'Journal sources against the rules', required: true, kind: 'emulator',
    owns: (f) => /^src\/journal\/.*\.emulator\.js$/.test(f), command: EMU('tools/workspace-emulator/firebase.json', 'demo-js', 'node tools/journal-emulator/run.cjs demo-js') },
  { id: 'emulator-plan', title: 'Session plans against the rules', required: true, kind: 'emulator',
    owns: (f) => /^src\/session\/.*\.emulator\.js$/.test(f), command: EMU('tools/pcplan-emulator/firebase.json', 'demo-pcplan', 'node tools/pcplan-emulator/run.cjs demo-pcplan') },
  { id: 'emulator-auth', title: 'Sign-in and isolation against the rules', required: true, kind: 'emulator',
    owns: (f) => f === 'src/auth/auth.emulator.js', command: EMU('tools/auth-emulator/firebase.json', 'demo-auth', 'node tools/auth-emulator/run.cjs demo-auth') },
  { id: 'emulator-members-rules', title: 'Members against the rules', required: true, kind: 'emulator',
    owns: (f) => f === 'src/auth/members.emulator.js', alsoRuns: ['src/auth/auth.emulator.js'], command: 'node tools/members-emulator/run.cjs rules demo-members' },
  { id: 'emulator-members-http', title: 'Members function over HTTP', required: true, kind: 'emulator',
    owns: (f) => /\.members-http\.js$/.test(f), command: 'node tools/members-emulator/run.cjs http demo-members' },
  { id: 'emulator-erase', title: 'Erase / reset data layer (HELD feature: must stay correct while held)', required: true, kind: 'emulator',
    owns: (f) => /^src\/erase\/.*\.emulator\.js$/.test(f), command: 'node tools/erase-emulator/mkrules.cjs firestore.rules tools/erase-emulator/.out && ' + EMU('tools/erase-emulator/firebase.json', 'demo-reset', 'node tools/erase-emulator/run-tests.cjs demo-reset src/erase') },
  { id: 'emulator-reset-functions', title: 'Reset function over HTTP (HELD feature)', required: true, kind: 'emulator',
    owns: (f) => /\.functions-http\.js$/.test(f), command: 'node tools/reset-functions-emulator/run.cjs demo-reset' },
  { id: 'artifact', title: 'Production artifact, holds and freshness', required: true, kind: 'local', owns: () => false,
    command: 'npm run build && npm run check:dist' },
  { id: 'calendar', title: 'Market calendar covers at least 60 more days', required: true, kind: 'local', owns: () => false,
    command: 'node tools/release/check-calendar.mjs' },
  { id: 'toolchain', title: 'The running tools are the pinned ones', required: true, kind: 'local', owns: () => false,
    command: 'node tools/release/check-toolchain.mjs' },
  { id: 'dependency-reproducibility', title: 'Dependencies bounded, locked and installed as locked (not an advisory assessment)', required: true, kind: 'local', owns: () => false,
    command: 'node tools/release/check-dependencies.mjs' },
  { id: 'dependency-advisories', title: 'Current advisory assessment; only a named, unexpired approval covers an advisory', required: true, kind: 'local', owns: () => false,
    command: 'node tools/release/check-advisories.mjs' },
  { id: 'browser-journeys', title: 'Signed-in browser journeys (Chromium, synthetic, emulators)', required: true, kind: 'manual', owns: () => false,
    command: 'tools/cloud-emulator/journey/README.md', evidence: 'receipt file given with --receipt-for browser-journeys=<file>' },
  { id: 'mobile', title: 'Critical mobile journeys at 320 px and 390 px', required: true, kind: 'manual', owns: () => false,
    command: 'tools/cloud-emulator/journey/README.md', evidence: 'receipt file given with --receipt-for mobile=<file>' },
])

const TEST_LIKE = /\.(?:test|spec)\.[cm]?[jt]sx?$|\.prodtest\.jsx$|\.emulator\.js$|-http\.js$/
export function testFiles(root) {
  const out = []
  const walk = (d) => {
    for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === 'dist' || e.name === '.out' || e.name === '.git') continue
      const p = d ? `${d}/${e.name}` : e.name
      if (e.isDirectory()) walk(p)
      else if (TEST_LIKE.test(e.name)) out.push(p)
    }
  }
  walk('')
  return out.sort()
}
// -> { files, bySuite, unowned, shared }
export function reconcile(files, suites = SUITES) {
  const bySuite = Object.fromEntries(suites.map((s) => [s.id, []])), unowned = [], shared = []
  for (const f of files) {
    const own = suites.filter((s) => s.owns(f))
    if (own.length === 0) unowned.push(f)
    if (own.length > 1) shared.push(f)
    for (const s of own) bySuite[s.id].push(f)
  }
  return { files: files.length, bySuite, unowned, shared }
}

// results: { [id]: { status: 'pass' | 'fail' | 'not-run', commit } } for ONE candidate commit. READY only when every required suite
// passed on that commit; everything else is BLOCKED with its reasons.
// problems: what was found about the candidate itself (receipts.mjs identityProblems) — any of them blocks.
export function verdict(results, commit, suites = SUITES, problems = []) {
  const reasons = [...problems]
  for (const s of suites.filter((x) => x.required)) {
    const r = results[s.id]
    if (!r || r.status === 'not-run') reasons.push(`${s.id}: not run`)
    else if (r.commit !== commit) reasons.push(`${s.id}: run on another commit (${String(r.commit).slice(0, 7)})`)
    else if (r.status !== 'pass') reasons.push(`${s.id}: failed${r.accounting && r.accounting.length ? ` (${r.accounting.length} accounting problems)` : ''}${s.known ? ` — known: ${s.known}` : ''}`)
  }
  return { verdict: reasons.length ? 'BLOCKED' : 'READY', reasons }
}
