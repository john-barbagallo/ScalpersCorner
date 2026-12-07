// Runs the CLOUD HISTORY P0 emulator suite (src/cloudHistory/{cloudHistory,integrity}.emulator.js; with newFiles: newFiles.emulator.js) from inside `firebase emulators:exec`,
// on ports of its own (firestore 8287, auth 9398, hub 4897, logging 4997):
//   firebase emulators:exec --config tools/cloud-emulator/firebase.json --only firestore,auth --project demo-ch "node tools/cloud-emulator/run.cjs demo-ch"
// Demo project + local emulators only (the same guard as tools/erase-emulator). Synthetic accounts and histories.
const { spawnSync } = require('child_process')
const path = require('path')
const { guardOrExit } = require('../erase-emulator/guard.cjs')
const project = guardOrExit({ project: process.argv[2] })
const root = path.resolve(__dirname, '..', '..')
const env = { ...process.env, GCLOUD_PROJECT: project, VITE_FEED_BASE_URL: '' }
const r = spawnSync('npx vitest run --config vitest.emulator.config.js ' + (process.argv[3] === 'newFiles' ? ['newFiles'] : ['cloudHistory', 'integrity']).map((n) => 'src/cloudHistory/' + n + '.emulator.js').join(' '), { cwd: root, env, stdio: 'inherit', shell: true })
process.exit(r.status == null ? 1 : r.status)
