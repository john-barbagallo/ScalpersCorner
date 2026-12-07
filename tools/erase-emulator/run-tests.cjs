// Runs the EMULATOR tests (src/**/*.emulator.js) from inside `firebase emulators:exec --only firestore,auth`. Rule copy
// comes from mkrules.cjs (.out/). Demo project only — the tests refuse anything else. COCKPIT_UID is the SYNTHETIC owner.
const { spawnSync } = require('child_process')
const { guardOrExit } = require('./guard.cjs')
// ruling F: demo- project + local emulator host, or nothing runs
const project = guardOrExit({ project: process.argv[2] })
const path = require('path')
const root = path.resolve(__dirname, '..', '..')
const env = { ...process.env, ERASE_RULES_DIR: path.join(__dirname, '.out'), VITE_FEED_BASE_URL: '', COCKPIT_UID: 'synthetic-owner-uid', GCLOUD_PROJECT: project }
const r = spawnSync('npx vitest run --config vitest.emulator.config.js' + (process.argv[3] === 'src/erase' ? ' src/erase' : ''), { cwd: root, env, stdio: 'inherit', shell: true })
process.exit(r.status == null ? 1 : r.status)
