// 2026-11-13 guided review: the owner's NON-confirming answers to a flat-check question — "No" or "Not sure" — kept on
// this device per signed-in user so Review › Export boundaries does not ask again after a reload. PURE (storage injected).
// These are NEVER evidence and never reach journal/csvSync.js: only journal/flatStore.js's timed true facts confirm a
// boundary. A "no" or "not sure" leaves the trades exactly as unproven as an unanswered question. Keyed by the same check
// key (account label + contract + covered period + imported files), so another file or history is another question.
// Anything unreadable or out of shape is dropped (the question is simply asked again).

export const FLAT_OTHER_VERSION = 1
export const FLAT_OTHER_MAX = 500
const FACTS = ['coverage', 'start', 'end']
const VALUES = new Set(['no', 'unsure'])
const KEY_RE = /^flat-v1\|/

export const flatOtherKey = (scope) => (scope ? `tc-flat-other-${scope}` : null)

const clean = (a) => {
  if (!a || typeof a !== 'object') return null
  const out = {}
  for (const f of FACTS) if (VALUES.has(a[f])) out[f] = a[f]
  return Object.keys(out).length ? out : null
}

export function readFlatOther(raw) {
  if (raw == null) return {}
  let rec
  try { rec = JSON.parse(raw) } catch { return {} }
  if (!rec || rec.v !== FLAT_OTHER_VERSION || !rec.answers || typeof rec.answers !== 'object') return {}
  const out = {}
  for (const [k, a] of Object.entries(rec.answers).slice(0, FLAT_OTHER_MAX)) {
    if (!KEY_RE.test(k) || k.length > 2000) continue
    const c = clean(a)
    if (c) out[k] = c
  }
  return out
}

export function flatOtherRecord(other) {
  const rows = Object.entries(other || {}).map(([k, a]) => [k, clean(a)]).filter(([k, a]) => KEY_RE.test(k) && a).slice(-FLAT_OTHER_MAX)
  return JSON.stringify({ v: FLAT_OTHER_VERSION, answers: Object.fromEntries(rows) })
}

// one answer to one question -> the next { flat, other } pair. 'yes' sets the SAME timed fact Journal sync's tick sets;
// 'no' / 'unsure' clear that fact (a confirmation is never kept beside a contrary answer) and note the answer here.
export function answerFact(flat, other, key, fact, value, nowMs) {
  if (!KEY_RE.test(key) || !FACTS.includes(fact) || !['yes', 'no', 'unsure'].includes(value)) return { flat, other }
  const f = { ...(flat[key] || {}) }
  const o = { ...(other[key] || {}) }
  if (value === 'yes') { f[fact] = true; f[fact + 'AtMs'] = nowMs; delete o[fact] } else { f[fact] = false; f[fact + 'AtMs'] = null; o[fact] = value }
  const nextOther = { ...other }
  if (Object.keys(o).length) nextOther[key] = o; else delete nextOther[key]
  return { flat: { ...flat, [key]: f }, other: nextOther }
}
