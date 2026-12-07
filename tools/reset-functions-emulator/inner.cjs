// Runs inside `firebase emulators:exec` (run.cjs): guard, synthetic rules copy, then the HTTP vitest suite.
const { spawnSync } = require('child_process')
const path = require('path')
const { guardOrExit } = require('../erase-emulator/guard.cjs')
const project = guardOrExit({ project: process.argv[2] })
const root = path.resolve(__dirname, '..', '..')
const out = path.join(__dirname, '.out')
const mk = spawnSync('node', [path.join(root, 'tools', 'erase-emulator', 'mkrules.cjs'), path.join(root, 'firestore.rules'), out], { encoding: 'utf8' })
if (mk.status !== 0) { console.error('rules copy failed'); process.exit(1) }
const env = { ...process.env, ERASE_RULES_DIR: out, VITE_FEED_BASE_URL: '', COCKPIT_UID: 'synthetic-owner-uid', GCLOUD_PROJECT: project }
const r = spawnSync('npx vitest run --config vitest.functions-emulator.config.js', { cwd: root, env, stdio: 'inherit', shell: true })
process.exit(r.status == null ? 1 : r.status)
