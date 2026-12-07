// Journal outcome — STALE-FORM protection. PURE (no React/network).
//
// An outcome form opens on one stored outcome (its "base"). If the record changes before the form is saved (another
// tab, another device, a confirmed round trip re-imported), saving must never silently overwrite the newer R, P&L or
// provenance. The save is planned against the record AS IT IS STORED NOW (read inside the write's transaction —
// journal/firestore.js) and refused when that differs from the base; the trader then reloads or explicitly saves over it.

import { optionalNumber, outcomeFields } from './outcome.js'

// What identifies a stored outcome for this check: recorded or not, R, P&L, rule adherence, notes, tags and R provenance.
// Numbers compare as numbers (1 and '1' are the same result); a missing value is null.
export function outcomeKey(rec) {
  const o = (rec && rec.outcome) || {}
  return JSON.stringify([
    Boolean(rec && rec.outcomeRecorded),
    optionalNumber(o.resultR),
    optionalNumber(o.pnl),
    o.ruleAdherence == null ? null : Boolean(o.ruleAdherence),
    typeof o.notes === 'string' ? o.notes : '',
    Array.isArray(o.tags) ? o.tags.map(String) : [],
    o.rSource === 'manual' || o.rSource === 'inferred' ? o.rSource : null,
  ])
}
export const sameOutcome = (a, b) => outcomeKey(a) === outcomeKey(b)

// The record's outcome as the form's base: { outcomeRecorded, outcome } (the stored object itself, not a copy).
export const baseOf = (rec) => ({ outcomeRecorded: Boolean(rec && rec.outcomeRecorded), outcome: (rec && rec.outcome) || null })

// stored: the record as stored now ({ outcomeRecorded, outcome }) or null when it no longer exists;
// expected: the base the form opened on (undefined = no check, the pre-existing behaviour); outcome: the form's values.
// -> { data } (the fields to write) | { conflict: true, latest } | { missing: true }
export function planOutcomeWrite({ stored, expected, outcome }) {
  if (!stored) return { missing: true }
  if (expected !== undefined && !sameOutcome(stored, expected)) return { conflict: true, latest: baseOf(stored) }
  // provenance is decided against what is stored (equal to the base when there is no conflict)
  return { data: { outcome: outcomeFields(outcome, stored.outcome || null), outcomeRecorded: true } }
}

export class StaleOutcomeError extends Error {
  constructor(latest) {
    super('the outcome was changed elsewhere after this form was opened')
    this.code = 'stale-outcome'
    this.latest = latest
  }
}
