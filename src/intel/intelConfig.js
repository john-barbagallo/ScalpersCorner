// V2.4 TRADING INTELLIGENCE LAB — analysis rules. DESCRIPTIVE ONLY: nothing here reaches goNoGo, the gates, the grade or
// sizing (engine/config.js stays frozen; it is only READ, for the existing definitions every group below reuses).
//
// REGISTERED before any of the owner's own outcomes were inspected (2026-11-16, synthetic fixtures only). Changing a
// number here changes what the Lab may say, so it needs a new registration (docs/cockpit2/V2_4_INTELLIGENCE_LAB.md §4).
//
// Every group is an EXISTING definition — the Session Check's readiness floors and stress ceiling, the engine's ATR
// buckets, the VIX cutoffs, the SW-3 session window and the daily trade limit — never a split chosen after seeing results.

import { config } from '../engine/config.js'

export const INTEL_RULES = Object.freeze({
  // a comparison needs at least this many COMPLETE, linked sessions in EACH group it compares ...
  MIN_GROUP_SESSIONS: 5,
  // ... and at least this many in all (the brief's "tiny samples" safeguard; below it the Lab says "not enough evidence")
  MIN_LINKED_SESSIONS: 10,
  // a trade-level comparison (long vs short, holding time) needs this many counted round trips per group, spread over
  // at least MIN_TRADE_DAYS distinct trading days (the Performance registry's SHOW_MIN_N / RANK_MIN_DAYS)
  MIN_GROUP_TRADES: 10,
  MIN_TRADE_DAYS: 5,
  // a readiness or market observation is PRE-TRADE only when it was made strictly before the session's first entry
  // (one-second CSV resolution: equal instants are NOT "before")
  PRE_TRADE_STRICT: true,
  // device observation log retention (the Session Check record itself is deleted at each 18:00 ET roll)
  LOG_KEEP_DAYS: 400,
  LOG_MAX: 6000,
})

// ok = the side the Session Check passes, flag = the side it fails (the comparison reads "flag vs ok").
// Readiness groups use the Session Check's own worst-of definitions (engine/config.js gates.readiness).
const R = config.gates.readiness
export const READINESS_SPLITS = Object.freeze([
  { key: 'stress', field: 'stress', title: 'Stress', lo: { key: 'below', label: `Stress below ${R.stressCeiling}` }, hi: { key: 'at-or-above', label: `Stress ${R.stressCeiling} or higher` }, groupOf: (v) => (v >= R.stressCeiling ? 'at-or-above' : 'below'), ok: 'below', flag: 'at-or-above', rule: `the Session Check's stress ceiling (${R.stressCeiling})` },
  { key: 'focus', field: 'focus', title: 'Focus', lo: { key: 'at-or-below', label: `Focus ${R.factorFloor} or lower` }, hi: { key: 'above', label: `Focus above ${R.factorFloor}` }, groupOf: (v) => (v <= R.factorFloor ? 'at-or-below' : 'above'), ok: 'above', flag: 'at-or-below', rule: `the Session Check's focus floor (${R.factorFloor})` },
  { key: 'sleep', field: 'sleep', title: 'Sleep', lo: { key: 'at-or-below', label: `Sleep ${R.factorFloor} or lower` }, hi: { key: 'above', label: `Sleep above ${R.factorFloor}` }, groupOf: (v) => (v <= R.factorFloor ? 'at-or-below' : 'above'), ok: 'above', flag: 'at-or-below', rule: `the Session Check's sleep floor (${R.factorFloor})` },
])

export const ATR_ORDER = Object.freeze(['LOW', 'NORMAL', 'HIGH', 'EXTREME'])
export const VIX_ORDER = Object.freeze(['LOW', 'NORMAL', 'HIGH'])
export const SESSION_WINDOW = Object.freeze({ open: config.gates.window.open, close: config.gates.window.close, policy: config.gates.window.policy })
export const TRADE_LIMIT = config.gates.lossLimit.maxTrades
export const ATR_EDGES = Object.freeze({ ...config.atrBuckets })
export const VIX_EDGES = Object.freeze({ ...config.vixCutoffs })
