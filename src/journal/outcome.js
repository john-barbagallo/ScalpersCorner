// The outcome a "Record outcome" write stores. PURE (no React/network).
//
// FINANCIAL INTEGRITY: a missing value stays MISSING. A blank / null / unreadable R is stored as null — never 0 —
// because a 0R is a real result (a scratch trade) and counting a missing R as 0 drags every R statistic toward
// zero. A typed 0 is kept as a genuine 0R. P&L follows the same rule. Nothing is inferred here: no stop distance
// or risk is ever computed to fill an R.
//
// R provenance (outcome.rSource): 'manual' when the trader typed / changed the R in this form; otherwise the
// record's existing provenance is kept exactly (an R confirmed from stop inference stays 'inferred'); null when no R.
// Previously every save wrote resultR: Number(x) || 0 and rSource 'manual', so saving a note on an imported
// round trip without an R fabricated a "manual" 0R.

// A finite number, or null for anything missing or unreadable ('' / null / undefined / NaN / Infinity / booleans).
// Only numbers and plain decimal strings count ('1.5', '-2', '0', '.5', '1e-3'); arrays, hex and the like are missing.
const DECIMAL = /^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*$/i
export function optionalNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v !== 'string' || !DECIMAL.test(v)) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

// outcome: the form's values { resultR, pnl, ruleAdherence, notes, tags, rEdited }; prev: the stored outcome (or null).
export function outcomeFields(outcome, prev = null) {
  const o = outcome || {}
  const resultR = optionalNumber(o.resultR)
  const prevSource = prev && (prev.rSource === 'manual' || prev.rSource === 'inferred') ? prev.rSource : null
  const prevR = prev ? optionalNumber(prev.resultR) : null
  // the R is unchanged when the trader did not edit it and it equals the stored one (then its provenance is kept)
  const unchanged = !o.rEdited && resultR === prevR
  return {
    resultR,
    pnl: optionalNumber(o.pnl),
    ruleAdherence: !!o.ruleAdherence,
    notes: o.notes || '',
    tags: Array.isArray(o.tags) ? o.tags : [],
    // unchanged R keeps its stored provenance exactly (a legacy record without rSource keeps none, so the charts'
    // legacy heuristic still applies to it); a typed or changed R is 'manual'
    rSource: resultR == null ? null : unchanged ? prevSource : 'manual',
  }
}

export default outcomeFields
