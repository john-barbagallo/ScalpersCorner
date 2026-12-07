// The server-reset client bound to the app: the signed-in user's ID token, the same-origin /api rewrite (apiBase.js),
// Firebase Auth re-authentication, and the owner-readable users/{uid}/meta/reset. The uid is the SIGNED-IN one only.
import { doc, getDoc } from 'firebase/firestore'
import { EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth'
import { db, auth } from '../firebase.js'
import { apiUrl, apiConfigured } from '../apiBase.js'
import { createResetClient } from './resetClient.js'
import { createResetMetaReader } from './resetMeta.js'
import { fetchAccountFills, fetchAccountSnapshot } from '../account/api.js'
import { readAllForResetBackup } from '../export/firestore.js'

const readMetaDocFor = (uid) => async () => {
  const s = await getDoc(doc(db, 'users', uid, 'meta', 'reset'))
  return s.exists() ? s.data() : null
}

// The erase watch's reader, shipped in EVERY build: reads users/{uid}/meta/reset only — no reset request, no
// re-authentication, no broker poll, no backup read (those stay in appResetClient, used only by erase-enabled builds).
export function appResetWatch(uid) {
  if (!db || !uid) return null
  return createResetMetaReader(readMetaDocFor(uid))
}

// The full reset client — only App code behind ERASE_UI (vite.config.js __ERASE_UI__) uses it, so a default
// production build leaves it (and its /api/resetTradingData request) out of the bundle.
export function appResetClient(uid) {
  if (!db || !uid) return null
  const user = () => (auth && auth.currentUser && auth.currentUser.uid === uid ? auth.currentUser : null)
  return createResetClient({
    async call(body) {
      const u = user()
      if (!u || !apiConfigured) throw new Error('not available')
      // force-refresh: the token must carry the auth_time of a just-made re-authentication
      const token = await u.getIdToken(body && body.action === 'reset')
      const res = await fetch(apiUrl('resetTradingData'), { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      let json = null
      try { json = await res.json() } catch { json = null }
      return { status: res.status, body: json }
    },
    async reauthenticate(password) {
      const u = user()
      if (!u || !u.email) throw new Error('not signed in')
      await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, password))
    },
    // the already-credentialed account functions: the poll seals a sealing reset; the snapshot refreshes the position
    // state the reset relies on (ruling I — the reset function itself holds no broker credentials)
    pollBroker: () => fetchAccountFills(),
    refreshBroker: () => fetchAccountSnapshot(),
    // §25: the required backup reads every cloud store through the same read-only path as "Export all data"
    readAllForExport: () => readAllForResetBackup(uid), // server reads only (fin LOW)
    readMetaDoc: readMetaDocFor(uid),
  })
}
