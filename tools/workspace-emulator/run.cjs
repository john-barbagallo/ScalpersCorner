// Runs src/workspace/workspace.emulator.js from inside `firebase emulators:exec`, on ports of its own (firestore 8286,
// auth 9399, hub 4899, logging 4999 — never the ports another session's emulators hold):
//   firebase emulators:exec --config tools/workspace-emulator/firebase.json --only firestore,auth --project demo-ws "node tools/workspace-emulator/run.cjs demo-ws"
// Demo project + local emulators only (the same guard as tools/erase-emulator). Synthetic accounts and records.
const { spawnSync } = require('child_process')
const path = require('path')
const { guardOrExit } = require('../erase-emulator/guard.cjs')
const project = guardOrExit({ project: process.argv[2] })
const root = path.resolve(__dirname, '..', '..')
const env = { ...process.env, GCLOUD_PROJECT: project, VITE_FEED_BASE_URL: '' }
const r = spawnSync('npx vitest run --config vitest.emulator.config.js src/workspace/workspace.emulator.js', { cwd: root, env, stdio: 'inherit', shell: true })
process.exit(r.status == null ? 1 : r.status)
