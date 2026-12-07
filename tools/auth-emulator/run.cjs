// Runs src/auth/auth.emulator.js from inside `firebase emulators:exec --only firestore,auth --project demo-auth`.
// Demo project + local emulators only (the same guard as tools/erase-emulator). Synthetic addresses; no email is sent.
const { spawnSync } = require('child_process')
const path = require('path')
const { guardOrExit } = require('../erase-emulator/guard.cjs')
const project = guardOrExit({ project: process.argv[2] })
const root = path.resolve(__dirname, '..', '..')
const env = { ...process.env, GCLOUD_PROJECT: project, VITE_FEED_BASE_URL: '' }
const r = spawnSync('npx vitest run --config vitest.emulator.config.js src/auth/auth.emulator.js', { cwd: root, env, stdio: 'inherit', shell: true })
process.exit(r.status == null ? 1 : r.status)
