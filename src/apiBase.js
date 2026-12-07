// Same-origin API base. In PRODUCTION (Firebase Hosting) the app calls relative /api/* paths, which
// firebase.json rewrites to the Cloud Functions — same-origin, so NO CORS. In DEV, VITE_FEED_BASE_URL
// (the emulator base) is used with the raw function name. The app never holds secrets; it only ever calls
// these read/proxy endpoints. If neither applies, the URL is '' and the caller treats the feature as off.

// A production build never reads it: the ternary folds at build time, so a .env pointing at the emulator
// (127.0.0.1:5001) cannot put a localhost / emulator address into the production bundle.
const DEV_BASE = import.meta.env?.PROD ? '' : String(import.meta.env?.VITE_FEED_BASE_URL || '').replace(/\/+$/, '')

// Configured whenever we're in a production build (rewrites exist) OR a dev base is set.
export const apiConfigured = Boolean(import.meta.env?.PROD) || Boolean(DEV_BASE)

// Build the URL for a function by name. `query` may be '' or 'k=v' or '?k=v'.
export function apiUrl(fnName, query) {
  const q = query ? (String(query).startsWith('?') ? query : '?' + query) : ''
  if (import.meta.env?.PROD) return '/api/' + fnName + q // same-origin rewrite
  return DEV_BASE ? DEV_BASE + '/' + fnName + q : '' // dev emulator, or '' = off
}
