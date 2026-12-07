// Prior-tag collection for the free-text tag autocomplete. PURE (no React/Firestore).
//
// The autocomplete is not cosmetic: free text alone splinters one setup into "VAL rejection" / "val reject"
// / "VAL bounce", which calibration can then never group. Surfacing previously-used tags makes REUSE the
// path of least resistance while still allowing anything new. Both entry points (Shadow-Ledger call form and
// the Account round-trip confirm) draw from the SAME pool — the journal's real tags and the ledger's paper
// tags — so the vocabulary converges across both.

import { normalizeTag } from './shadow/schema.js'

// Distinct, trimmed, non-empty tags across journal entries (setupTag) + a list of shadow-call tags,
// sorted case-insensitively. Empty/blank tags are omitted from suggestions (there is nothing to suggest).
export function priorTags(journalEntries = [], shadowTags = []) {
  const set = new Set()
  for (const e of journalEntries || []) {
    const t = normalizeTag(e && e.setupTag)
    if (t) set.add(t)
  }
  for (const raw of shadowTags || []) {
    const t = normalizeTag(raw)
    if (t) set.add(t)
  }
  return [...set].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
}

export default priorTags
