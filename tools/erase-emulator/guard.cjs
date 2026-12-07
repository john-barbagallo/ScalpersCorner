// HARD GUARD for every script in tools/erase-emulator and tools/reset-functions-emulator (review ruling F, 2026-10-23):
// they may only ever touch a LOCAL EMULATOR of a demo- project. Any other project id, or no FIRESTORE_EMULATOR_HOST
// (or a non-local one), is refused before anything runs. Never prints secrets or ids beyond the project id.
const LOCAL = /^(127\.0\.0\.1|localhost|\[::1\]):\d+$/

// -> the project id (string) or throws
function assertEmulatorOnly({ project, env = process.env } = {}) {
  const p = String(project || env.GCLOUD_PROJECT || env.GCP_PROJECT || '')
  if (!p.startsWith('demo-')) throw new Error(`refused: project "${p || '(none)'}" is not a demo- project — these scripts only run against local emulators`)
  const host = env.FIRESTORE_EMULATOR_HOST
  if (!host) throw new Error('refused: FIRESTORE_EMULATOR_HOST is not set — run inside `firebase emulators:exec --project demo-…`')
  if (!LOCAL.test(host)) throw new Error('refused: FIRESTORE_EMULATOR_HOST is not a local emulator')
  for (const k of ['FIREBASE_AUTH_EMULATOR_HOST']) if (env[k] && !LOCAL.test(env[k])) throw new Error(`refused: ${k} is not a local emulator`)
  return p
}
// the CLI entry: exits 2 with the reason instead of throwing
function guardOrExit(opts) {
  try { return assertEmulatorOnly(opts) } catch (e) { console.error(e.message); process.exit(2) }
}
module.exports = { assertEmulatorOnly, guardOrExit }
