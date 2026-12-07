// Trade Review Lab — V1.2 session-pattern constants (sessionIntel.js). Descriptive thresholds only: nothing here can
// reach goNoGo, the gates or sizing. Kept beside config.js (which stays byte-identical to the accepted base — see
// acceptance-equivalence.test.js) rather than inside it.

import { REENTRY_GAP_BUCKETS } from './config.js'

// A RAPID re-entry: the next round trip entered less than this many minutes after the previous one exited (the
// first re-entry gap bucket of config.js).
export const RAPID_REENTRY_MIN = REENTRY_GAP_BUCKETS[0].max
// A session "gave back most of its best point" when it closed at least this share below its realized peak.
export const GIVEBACK_SHARE = 0.5
// A loss streak worth naming: this many losing round trips in a row (lossStreaks counts runs of 2+).
export const LONG_STREAK = 3
