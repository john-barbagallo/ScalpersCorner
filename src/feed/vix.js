// F0 client — the VIX auto-feed. Talks to the backend proxy (functions/index.js) and maps
// the latest VIX close to the regime classifier's bucket.
//
// NON-NEGOTIABLES (Brief T-FEED §1): advisory input only (never executes); the value is
// OVERRIDE-ABLE; a feed failure falls back to manual — it must never blank or crash the
// cockpit. Secrets stay server-side; this only calls our own proxy.

import config from '../engine/config.js'
import { apiUrl, apiConfigured } from '../apiBase.js'

// Same-origin in production (/api/vix), emulator base in dev. Off (manual) if neither is set.
export const feedConfigured = apiConfigured

// Map a VIX value to the FROZEN engine bucket cutoffs (single source of truth — config.js,
// not a copy). Default: <15 LOW / 15–22 NORMAL / >22 HIGH.
export function bucketForVix(value) {
  const v = Number(value)
  if (!Number.isFinite(v)) return null
  const { lowBelow, normalUpTo } = config.vixCutoffs
  if (v < lowBelow) return 'LOW'
  if (v <= normalUpTo) return 'NORMAL'
  return 'HIGH'
}

// Fetch the latest VIX close from the proxy. Returns { value, date, asOf, bucket } or throws.
// date = the close's session date as the source gives it; asOf = when the proxy read the source (it caches for an
// hour), never the time of the close. The caller (useVixFeed) turns any throw into a graceful "manual" state;
// freshness is judged by vixStatus.js.
export async function fetchLatestVix() {
  const url = apiUrl('vix')
  if (!url) throw new Error('feed-not-configured')
  const res = await fetch(url, { method: 'GET' })
  if (res.status === 429) throw new Error('vix-rate-limited')
  if (!res.ok) throw new Error(`vix-http-${res.status}`)
  let json
  try { json = await res.json() } catch { throw new Error('vix-bad-payload') }
  const value = Number(json && json.value)
  if (!json || json.value == null || json.value === '' || !Number.isFinite(value)) throw new Error('vix-bad-payload')
  return { value, date: String(json.date || ''), asOf: typeof json.asOf === 'string' ? json.asOf : null, bucket: bucketForVix(value) }
}
