// The Admin SDK app, Firestore and Auth, through the modular entry points (firebase-admin 14 removed the namespace API:
// admin.apps, admin.firestore(), admin.auth() - SC-024). One place, so a test can prove a handler never reaches Firestore
// (import-off.test.js spies on db). Callers use the module object: `adminApp.db()`, never a destructured copy.
const { getApps, initializeApp } = require('firebase-admin/app')
const { getFirestore } = require('firebase-admin/firestore')
const { getAuth } = require('firebase-admin/auth')

function init() { if (!getApps().length) initializeApp() }
module.exports = {
  init,
  db: () => { init(); return getFirestore() },
  auth: () => { init(); return getAuth() },
}
