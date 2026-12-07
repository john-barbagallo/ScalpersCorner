// Runs inside `firebase emulators:exec` (run.cjs): the demo-/local guard, then the vitest suite for the mode.
const { spawnSync } = require('child_process')
const path = require('path')
const { guardOrExit } = require('../erase-emulator/guard.cjs')
const [mode, p] = process.argv.slice(2)
const project = guardOrExit({ project: p })
const root = path.resolve(__dirname, '..', '..')
const env = { ...process.env, GCLOUD_PROJECT: project, VITE_FEED_BASE_URL: '', MEMBERS_RULES_DIR: path.join(__dirname, '.out') }
const cmd = mode === 'exec'
  ? String(process.env.MEMBERS_EXEC_CMD || '') // exec: the caller's command (run.cjs refuses an empty one)
  : mode === 'http'
    ? 'npx vitest run --config tools/members-emulator/vitest.config.mjs'
    : 'npx vitest run --config vitest.emulator.config.js src/auth/members.emulator.js src/auth/auth.emulator.js'
if (!cmd.trim()) { console.error('no command'); process.exit(2) }
const r = spawnSync(cmd, { cwd: root, env, stdio: 'inherit', shell: true })
process.exit(r.status == null ? 1 : r.status)
