// THE release configuration (SC-R1.6): what a production build contains. One committed place, read by vite.config.js
// (production mode) and by tools/check-prod-artifact.js. No shell variable and no .env value changes it: a different
// release is a different commit. The Firebase web configuration itself (VITE_FIREBASE_*) still comes from .env and is
// checked against .firebaserc.
export const RELEASE = Object.freeze({
  cloudHistory: true, // CLOUD HISTORY P1 (released 2026-11-24)
  cloudSync: true, // CLOUD HISTORY P2 (released 2026-11-26)
  signup: false, // owner rollout decision, not taken (docs/cockpit2/AUTH_ONBOARDING.md §5)
  eraseUi: false, // HOLD (review ruling 2026-10-26)
  bundlePlaybook: false, // private
  simulatedBroker: false, // never in a real build
})

// Accepted features a release must still contain, by text or class names of their own screens (never shared names).
export const ACCEPTED_FEATURES = Object.freeze([
  { name: 'NinjaTrader Executions import', markers: ['ninjatrader:'] },
  { name: 'Evaluation workspaces', markers: ['Journal entries per workspace'] },
  { name: 'Execution', markers: ['What each status means'] },
  { name: 'Patterns', markers: ['What these figures can tell you'] },
  { name: 'Commitments', markers: ['Answer for an earlier session'] },
  { name: 'Members', markers: ['Email address to invite'] },
  { name: 'Record recovery', markers: ['tc-set-aside-'] },
])
