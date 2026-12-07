// TRADING INTELLIGENCE V1 — the thresholds the findings use. Frozen; no UI control changes them.
// The sample floors follow the cockpit's existing rules: MIN_SAMPLE (20, journal/calibration.js) trades before anything is
// compared as a pattern; each side of a comparison needs its own floor so a large "rest" never props up a tiny group.
// The behaviour thresholds are the Discipline Guard's illustrative presets (guard/rules.js PRESET_RULES) and the Lab's own
// re-entry bucket, and each adoptable pattern's test is the rule's own test (guard/detect.js judge), so a finding and the
// rule it offers measure exactly the same thing. They are descriptive cut points,
// never "optimal" values.
import { MIN_SAMPLE } from '../review/analytics.js'
import { PRESET_RULES } from '../guard/rules.js'

export const FINDINGS = Object.freeze({
  totalMin: MIN_SAMPLE, // complete entries in group + comparison together
  groupMin: 10, // complete entries on EACH side
  repeatDays: 5, // a pattern is "repeated" only when its group spans at least this many trading days ...
  // ... and the group sits below the rest in BOTH the older and the newer half of the counted entries,
  halfMin: 5, // with at least this many counted entries on each side of each half (one trade never makes a half)
  postLossMin: PRESET_RULES.loss.min, // 5 min
  runN: PRESET_RULES.streak.n, // 2 losses in a row
  runPauseMin: PRESET_RULES.streak.min, // 15 min (the rule a losing-run finding offers)
  rapidSec: PRESET_RULES.gap.sec, // 60 s
  burstIn5: 3, // the 3rd new position inside 5 minutes (rule offered: at most 2 in 5 min)
  dayCountAfter: 5, // trades after the 5th of a day
  // owner correction 2026-11-23: the AFTER side of a before / after comparison meets the same bar as a finding itself —
  // MIN_SAMPLE counted entries spread over repeatDays distinct trading days — so a few calm days never read as improvement
  progressMin: MIN_SAMPLE, // counted entries after an adopted rule before the comparison is shown
  progressDays: 5, // distinct trading days among those counted entries (= repeatDays)
  maxShown: 5, // ranked cards at most
})
