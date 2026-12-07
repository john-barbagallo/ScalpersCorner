// FAIL-CLOSED TEST GUARD (the reviewer / owner release direction 2026-10-31). PURE (no network, no storage).
//
// Automated tests must never be able to reach a real Firebase project. A worktree that holds the production web config
// (.env with VITE_FIREBASE_*) once made the jsdom App tests initialise Firebase against production and open Firestore
// streams. This guard refuses to run tests whenever a real-looking Firebase web config is present, wherever it comes
// from (.env files Vite loads for the test mode, or the process environment). There is no override: tests configure
// Firebase only through emulator / demo- projects of their own, never through VITE_FIREBASE_*.
//
// Used twice (defence in depth): vitest globalSetup (tools/test-guard.global.js — aborts the whole run before any test
// file loads) and the per-file setup (src/test/setup.js — fails each file before any app module initialises Firebase).

export const FIREBASE_ENV_KEYS = Object.freeze([
  'VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_AUTH_DOMAIN', 'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET', 'VITE_FIREBASE_MESSAGING_SENDER_ID', 'VITE_FIREBASE_APP_ID',
])

// The feed base (src/apiBase.js) is allowed only blank or on a local emulator host — never a deployed endpoint.
const LOCAL_URL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i

// env: a plain object of variables. -> null when safe, else the reason (key NAMES only — never a value).
export function productionConfigProblem(env) {
  const e = env && typeof env === 'object' ? env : {}
  const set = FIREBASE_ENV_KEYS.filter((k) => typeof e[k] === 'string' ? e[k].trim() !== '' : e[k] != null && e[k] !== false)
  const feed = typeof e.VITE_FEED_BASE_URL === 'string' ? e.VITE_FEED_BASE_URL.trim() : ''
  if (feed && !LOCAL_URL.test(feed)) set.push('VITE_FEED_BASE_URL')
  if (!set.length) return null
  return `a Firebase web configuration is present (${set.join(', ')}). Tests never run with a real Firebase config: `
    + 'remove the .env from this worktree (copy it only for a production build) or unset these variables.'
}

// Throws (fails the run / the file) when the config is present. label: where the check ran.
export function assertNoProductionConfig(env, label = 'test guard') {
  const why = productionConfigProblem(env)
  if (why) throw new Error(`[${label}] REFUSING TO RUN TESTS: ${why}`)
}
