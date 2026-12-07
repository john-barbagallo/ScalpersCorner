// F2 — Account-read client (app side). Calls the server-side Cloud Functions with the signed-in user's
// Firebase ID token in the Authorization header. The app NEVER holds Tradovate credentials or tokens — it
// only ever sees the account SNAPSHOT / FILLS the read-only server returns. Same-origin in production
// (/api/* via firebase.json rewrites), emulator base in dev (see apiBase.js).

import { auth } from '../firebase.js'
import { apiUrl, apiConfigured } from '../apiBase.js'

async function authedGet(fnName, query) {
  if (!apiConfigured) return { connected: false, reason: 'no-base' } // no rewrites/base -> not connected
  const user = auth && auth.currentUser
  if (!user) return { connected: false, reason: 'signed-out' }
  let token
  try { token = await user.getIdToken() } catch { return { connected: false, reason: 'token' } }
  let res
  try { res = await fetch(apiUrl(fnName, query), { headers: { Authorization: 'Bearer ' + token } }) }
  catch { return { connected: false, reason: 'network' } }
  let json = null
  try { json = await res.json() } catch { json = null }
  if (!res.ok) return { connected: false, reason: 'http-' + res.status, error: json && json.error }
  return json || { connected: false, reason: 'empty' }
}

export function fetchAccountSnapshot() {
  return authedGet('accountSnapshot')
}
export function fetchAccountFills(sinceIso) {
  return authedGet('accountFills', sinceIso ? 'since=' + encodeURIComponent(sinceIso) : '')
}
