// The Readiness ratings as one human-readable line: "Focus 7/10 · Stress 4/10 · Sleep 8/10".
// Why: a native <select> copies EVERY option's text ("Focus — 12345678910"), so copied page text never said which rating
// was chosen. This line states the chosen values in words, from the SAME session entries the readiness gate evaluates
// (App: readiness = { focus: cur('focus'), ... } and the selects show e.val(k) = cur(k)). An unanswered factor reads
// "not rated" — never a number. Display only: the gate, its thresholds and the completion layer are unchanged. PURE.

export const READINESS_FACTORS = Object.freeze([['focus', 'Focus'], ['stress', 'Stress'], ['sleep', 'Sleep']])
export const NOT_RATED = 'not rated'

// a rating counts as entered by the SAME rule the completion layer uses (session/check.js present): "not rated" <=> incomplete
import { present as rated } from './check.js'

// readiness: { focus, stress, sleep } (numbers or null) -> { parts: [{ key, label, value, text }], text, complete }
export function readinessSummary(readiness = {}) {
  const r = readiness || {}
  const parts = READINESS_FACTORS.map(([key, label]) => {
    const value = rated(r[key]) ? Number(r[key]) : null
    return { key, label, value, text: `${label} ${value == null ? NOT_RATED : `${value}/10`}` }
  })
  return { parts, text: parts.map((p) => p.text).join(' · '), complete: parts.every((p) => p.value != null) }
}

export default readinessSummary
