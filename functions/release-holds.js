// RELEASE HOLDS — frozen in code, like import-policy.js (SC-R1.6, audit SC-008). PURE.
// The server reset is on HOLD: while RESET_HELD is true index.js does not export it, so no functions deploy can publish it.
// Lifting it is a deliberate code change that needs its own ruling and the owner's authorization. The emulator suites use
// the handler directly (index._handleReset), not this export.
const RESET_HELD = true

module.exports = Object.freeze({ RESET_HELD })
