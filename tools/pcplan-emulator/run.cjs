// Runs emulator suites (default: src/session/planInstruments.emulator.js) from inside `firebase emulators:exec`, on ports
// of its own (firestore 8297, auth 9407, hub 4907, logging 5007 — never the ports another session's emulators hold):
//   firebase emulators:exec --config tools/pcplan-emulator/firebase.json --only firestore,auth --project demo-pcplan "node tools/pcplan-emulator/run.cjs demo-pcplan [files...]"
// RULES_FILE=<path> (passed through) loads another rules text — the negative control. Demo project + local emulators only
// (the same guard as tools/erase-emulator). Synthetic accounts and documents.
const { spawnSync } = require('child_process')
const path = require('path')
const { guardOrExit } = require('../erase-emulator/guard.cjs')
const project = guardOrExit({ project: process.argv[2] })
const files = process.argv.slice(3)
const root = path.resolve(__dirname, '..', '..')
const env = { ...process.env, GCLOUD_PROJECT: project, VITE_FEED_BASE_URL: '' }
const list = (files.length ? files : ['src/session/planInstruments.emulator.js']).join(' ')
const r = spawnSync(`npx vitest run --config vitest.emulator.config.js ${list}`, { cwd: root, env, stdio: 'inherit', shell: true })
process.exit(r.status == null ? 1 : r.status)
