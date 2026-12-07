// Trade Review Lab — V1.1 Performance analytics constants. Kept apart from ./config.js, which is frozen at the accepted
// base (src/review/acceptance-equivalence.test.js). Nothing here can reach goNoGo, the gates or sizing.

// REGISTERED definitions (docs/cockpit2/V1_1_PERFORMANCE_ANALYTICS_DESIGN.md and
// docs/cockpit2/V1_1_METRIC_REGISTRY.md). Frozen with synthetic fixtures BEFORE any of the trader's outcomes were
// inspected; changing one needs a new registration. Descriptive only: nothing here reaches goNoGo, gates or sizing.
export const PERF_RULES = Object.freeze({
  SHOW_MIN_N: 10, // a group with fewer trades shows "n = 7 · too few" and NO values
  RANK_MIN_N: 20, // a group may be ranked (best/worst cards) with at least this many settled trades ...
  RANK_MIN_DAYS: 5, // ... spread over at least this many distinct trading days
  CARDS_MIN_ELIGIBLE: 2, // best/worst cards appear only when at least two groups in the view are rankable
  CONSISTENCY_MIN_DAYS: 10, // "most consistent" ranks only groups traded on at least this many trading days
  R_MIN_STOPS: 20, // average R is shown only when at least this many trades in the group have a typed stop
  CI_MIN_CLUSTERS: 5, // the ±range around an average needs at least this many independent clusters (days / ideas)
})

// Holding time (entry of the first contract -> exit of the last), minutes. Upper bounds are exclusive.
export const DURATION_BUCKETS = Object.freeze([
  { key: 'lt1', label: '< 1 min', max: 1 },
  { key: '1to2', label: '1–2 min', max: 2 },
  { key: '2to5', label: '2–5 min', max: 5 },
  { key: '5to15', label: '5–15 min', max: 15 },
  { key: '15to30', label: '15–30 min', max: 30 },
  { key: '30to60', label: '30–60 min', max: 60 },
  { key: 'ge60', label: '≥ 60 min', max: Infinity },
])

// Realized points per contract (see performanceAnalytics.js `pointsPerContract`). A trade lands in the bin whose
// range holds it: losses (lo, hi], a genuine 0 in its own bin, gains [lo, hi). Symmetric; counts only.
export const POINT_BINS = Object.freeze([
  { key: 'l10', label: '−10 or worse', lo: -Infinity, hi: -10 },
  { key: 'l5', label: '−10 to −5', lo: -10, hi: -5 },
  { key: 'l3', label: '−5 to −3', lo: -5, hi: -3 },
  { key: 'l2', label: '−3 to −2', lo: -3, hi: -2 },
  { key: 'l1', label: '−2 to −1', lo: -2, hi: -1 },
  { key: 'l0', label: '−1 to 0', lo: -1, hi: 0 },
  { key: 'z', label: '0 (flat)', lo: 0, hi: 0 },
  { key: 'g0', label: '0 to 1', lo: 0, hi: 1 },
  { key: 'g1', label: '1 to 2', lo: 1, hi: 2 },
  { key: 'g2', label: '2 to 3', lo: 2, hi: 3 },
  { key: 'g3', label: '3 to 5', lo: 3, hi: 5 },
  { key: 'g5', label: '5 to 10', lo: 5, hi: 10 },
  { key: 'g10', label: '10 or more', lo: 10, hi: Infinity },
])

// Progress comparisons: the most recent N settled trades vs the N before them, and the most recent D trading days
// vs the D before them. A window is compared only when both halves are complete.
export const PROGRESS_TRADE_WINDOWS = Object.freeze([20, 50])
export const PROGRESS_DAY_WINDOW = 10
// Weekly review: the comparison baseline is the average of up to this many earlier weeks with trades.
export const WEEKLY_BASELINE_WEEKS = 4
