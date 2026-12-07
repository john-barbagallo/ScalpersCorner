// BROKER IMPORT POLICY — server-enforced, DEFAULT OFF (the reviewer + owner direction 2026-10-24; doc
// docs/cockpit2/SERVER_RESET_ARCHITECTURE.md §25). PURE: no network, no secrets, no firebase.
//
// Tradovate's standard API access excludes prop-firm / evaluation accounts, and the one authorized live login was
// rejected. While the policy is OFF:
//   * accountSnapshot / accountFills answer IMPORT_OFF_RESPONSE before any credential lookup, Firestore access or
//     Tradovate request (index.js), and bind NO Tradovate secret (acctOptions) — the runtime cannot log in at all;
//   * tradovate.js refuses every login and every read (assertImportAllowed) — an independent second guard;
//   * the reset runs in 'import-off' mode (reset.js): no broker evidence, one run to done, NOT broker-verified.
// The constant is frozen in code: no environment variable, request, document or client can turn import on. Turning it
// on is a deliberate code + deploy change that needs its own ruling (the real-data verdicts, a broker-read enable seal).
const BROKER_IMPORT_ALLOWED = false

const IMPORT_OFF_RESPONSE = Object.freeze({ connected: false, importOff: true, reason: 'import-off' })

const importOff = () => BROKER_IMPORT_ALLOWED !== true

// thrown by the Tradovate client while import is off (never reaches the network)
function assertImportAllowed() {
  if (importOff()) {
    const e = new Error('broker import is off')
    e.code = 503
    e.kind = 'import-off'
    throw e
  }
}

module.exports = Object.freeze({ BROKER_IMPORT_ALLOWED, IMPORT_OFF_RESPONSE, importOff, assertImportAllowed })
