// V1.4 — the owner's FLAT-CHECK answers (Journal sync, src/ui/JournalSync.jsx) kept on this device, so a reload or a
// new tab does not ask them again. PURE (storage injected). Each answer belongs to one check key, which names the
// account label, contract, covered period and the imported files (review/journalCandidates.js): another file gives
// another key, so an answer is never carried over to data it was not given for.
//   * only the facts the panel sets are kept: coverage / start / end, each true with the time it was ticked;
//   * anything unreadable or out of shape is dropped (fail closed: the check is simply asked again);
//   * the answers stay owner-confirmed facts (verifiedBy 'owner'), never broker verification.

export const FLAT_STORE_VERSION = 1
export const FLAT_MAX = 500
const FACTS = ['coverage', 'start', 'end']
const KEY_RE = /^flat-v1\|/

export const flatKey = (scope) => (scope ? `tc-flat-checks-${scope}` : null)

// one stored answer -> the same shape, only its valid ticked facts (null when none is left)
function cleanAnswer(a) {
  if (!a || typeof a !== 'object') return null
  const out = {}
  for (const f of FACTS) {
    const ms = a[f + 'AtMs']
    if (a[f] === true && Number.isSafeInteger(ms) && ms > 0) { out[f] = true; out[f + 'AtMs'] = ms }
  }
  return Object.keys(out).length ? out : null
}

// raw stored string -> { [checkKey]: answer } (empty on anything unreadable)
export function readFlat(raw) {
  if (raw == null) return {}
  let rec
  try { rec = JSON.parse(raw) } catch { return {} }
  if (!rec || rec.v !== FLAT_STORE_VERSION || !rec.checks || typeof rec.checks !== 'object') return {}
  const out = {}
  for (const [k, a] of Object.entries(rec.checks).slice(0, FLAT_MAX)) {
    if (!KEY_RE.test(k) || k.length > 2000) continue
    const c = cleanAnswer(a)
    if (c) out[k] = c
  }
  return out
}

// Review V2 flat-boundary fix (2026-11-15): an answer stored under a check's PRE-FIX key (every file of the period, no
// history: journalCandidates' legacyKey) was given to exactly the evidence the check shows now, so it is MOVED to the
// current key — once, and only when the current key has no answer of its own. Moving (never copying) means one legacy
// answer can reach at most one history. Works for both stores (flat answers and flatOther's No / Not sure).
// answers: { [checkKey]: answer }; checks: journalCandidates(...).checks -> the same object when nothing moves
export function moveLegacyAnswers(answers, checks) {
  let next = null
  for (const g of checks || []) {
    if (!g || !g.legacyKey || !g.key || g.legacyKey === g.key || !KEY_RE.test(g.key)) continue
    const cur = next || answers || {}
    if (cur[g.key] || !cur[g.legacyKey]) continue
    next = { ...cur, [g.key]: cur[g.legacyKey] }
    delete next[g.legacyKey]
  }
  return next || answers
}

// { [checkKey]: answer } -> the string to store (newest answers kept when over FLAT_MAX)
export function flatRecord(flat) {
  const rows = Object.entries(flat || {}).map(([k, a]) => [k, cleanAnswer(a)]).filter(([k, a]) => KEY_RE.test(k) && a)
  const latest = (a) => Math.max(...FACTS.map((f) => a[f + 'AtMs'] || 0))
  rows.sort((x, y) => latest(y[1]) - latest(x[1]))
  return JSON.stringify({ v: FLAT_STORE_VERSION, checks: Object.fromEntries(rows.slice(0, FLAT_MAX)) })
}
