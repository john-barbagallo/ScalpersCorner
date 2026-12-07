// Trade Review Lab — V1.6 PATTERN groupings (patterns.js). Descriptive groupings only: nothing here can reach goNoGo, the
// gates, sizing or src/engine/config.js. Fixed with SYNTHETIC fixtures (src/test/fixtures/v16Synthetic.js) before any of
// the trader's own outcomes were looked at; changing one is a new registration, not a tweak to make a figure look better.

// Trade number inside one session (1 = the session's first round trip, in entry order). Upper bounds inclusive.
export const TRADE_NUMBER_GROUPS = Object.freeze([
  { key: 'n1to3', label: 'Trades 1–3 of the session', min: 1, max: 3 },
  { key: 'n4to6', label: 'Trades 4–6', min: 4, max: 6 },
  { key: 'n7to10', label: 'Trades 7–10', min: 7, max: 10 },
  { key: 'n11up', label: 'Trade 11 and later', min: 11, max: Infinity },
])

// Round trips per session (how busy a session was). Upper bounds inclusive.
export const SESSION_SIZE_GROUPS = Object.freeze([
  { key: 's1to3', label: '1–3 trades', min: 1, max: 3 },
  { key: 's4to6', label: '4–6 trades', min: 4, max: 6 },
  { key: 's7to10', label: '7–10 trades', min: 7, max: 10 },
  { key: 's11up', label: '11 or more', min: 11, max: Infinity },
])

// "After losses in a row": the round trip entered right after this many losing round trips in a row (same session).
export const LOSS_RUN = 2

// A session group (trades per session, winning vs losing sessions) shows its values only from this many sessions; fewer
// show the count alone (the trade-level groups use PERF_RULES.SHOW_MIN_N).
export const SESSION_SHOW_MIN_N = 5
