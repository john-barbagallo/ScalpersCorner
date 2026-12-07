// Runs src/journal/journalSources.emulator.js from inside `firebase emulators:exec`, on ports of its own (firestore 8286,
// auth 9399, hub 4899, logging 4999 — never the ports another session's emulators hold):
//   firebase emulators:exec --config tools/workspace-emulator/firebase.json --only firestore,auth --project demo-js "node tools/journal-emulator/run.cjs demo-js"
// (both Journal suites: the rules shapes, journalSources.emulator.js, and the real NinjaTrader write path, ntJournal.emulator.js)
// Demo project + local emulators only (the same guard as tools/erase-emulator). Synthetic accounts and records.
const { spawnSync } = require('child_process')
const path = require('path')
const { guardOrExit } = require('../erase-emulator/guard.cjs')
const project = guardOrExit({ project: process.argv[2] })
const root = path.resolve(__dirname, '..', '..')
const env = { ...process.env, GCLOUD_PROJECT: project, VITE_FEED_BASE_URL: '' }
// optional 3rd argument: which emulator files (default: both Journal suites); only src/journal/*.emulator.js is accepted
const files = (process.argv[3] || 'src/journal/journalSources.emulator.js src/journal/ntJournal.emulator.js').split(/\s+/).filter(Boolean)
if (!files.every((f) => /^src\/journal\/[A-Za-z0-9]+\.emulator\.js$/.test(f))) { console.error('unexpected test file'); process.exit(2) }
const r = spawnSync('npx vitest run --config vitest.emulator.config.js ' + files.join(' '), { cwd: root, env, stdio: 'inherit', shell: true })
process.exit(r.status == null ? 1 : r.status)
