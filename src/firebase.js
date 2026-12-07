// Firebase init for the cockpit (T4). Use a DEDICATED Firebase project —
// trading data is sensitive (P&L + psychology notes), different access patterns.
//
// Config comes from a gitignored .env (VITE_FIREBASE_*) — see .env.example. The web
// config keys are not secrets (they ship to the client); security is enforced by
// Firebase Auth + Firestore rules. If the env isn't set, the app shows a setup
// notice instead of crashing (so the build/dev work before the project exists).
//
// T4.1 = Auth. T4.2 adds Firestore (the journal store).

import { initializeApp } from 'firebase/app'
import { initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence, connectAuthEmulator } from 'firebase/auth'
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore'

const cfg = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}

// Configured = the minimum needed to init Auth.
export const firebaseConfigured = Boolean(cfg.apiKey && cfg.authDomain && cfg.projectId)

export const firebaseProjectId = cfg.projectId || null

let app = null
let auth = null
let db = null
if (firebaseConfigured) {
  app = initializeApp(cfg)
  // getAuth()'s defaults minus the popup / redirect resolver: the same persistence (an existing sign-in carries over), but
  // no Google iframe script is loaded (the app signs in with email and password only, never a popup or redirect)
  auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence] })
  db = getFirestore(app)
  // TEST BUILDS ONLY (the sign-up journeys, docs/cockpit2/AUTH_ONBOARDING.md §7): VITE_FIREBASE_EMULATOR_HOST points Auth and
  // Firestore at local emulators, and only for a demo- project on a loopback host. A production build never sets it, so the
  // branch is dropped from the bundle (the artifact check refuses any loopback address).
  const emu = import.meta.env.VITE_FIREBASE_EMULATOR_HOST
  if (emu) {
    if (!String(cfg.projectId).startsWith('demo-') || !/^(127\.0\.0\.1|localhost)$/.test(emu)) throw new Error('emulators: demo- project on a loopback host only')
    // V2.2: the test build may name its own emulator ports (another local emulator stack can hold the defaults)
    const authPort = Number(import.meta.env.VITE_FIREBASE_EMULATOR_AUTH_PORT) || 9099
    const fsPort = Number(import.meta.env.VITE_FIREBASE_EMULATOR_FIRESTORE_PORT) || 8085
    connectAuthEmulator(auth, `http://${emu}:${authPort}`, { disableWarnings: true })
    connectFirestoreEmulator(db, emu, fsPort)
  }
}

export { app, auth, db }
