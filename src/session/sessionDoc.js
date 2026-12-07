// The stored SESSION document — users/{uid}/sessions/{tradeDate} (owner decision 2026-10-27). PURE builders: the store
// (sessionStore.js) adds the server timestamps and the reset generation. firestore.rules validates the same shape.
//
// {
//   tradeDate, source: 'session-declaration', sessionVersion: 1, createdAt, updatedAt,   — fixed at create (rules)
//   plan:        null | { note, instrument: a registry root (PLAN_INSTRUMENTS)|null, balanceCents|null, savedAt }  — user-entered, never a limit
//   declaration: null | { status: 'complete'|'reopened', trades, losses, grossCents, feesCents, netCents, netDerived,
//                         basis: 'manual'|'csv-prefill', fromCsv: [fields], revision, confirmedAt }   — owner-confirmed
//   csvEvidence: null | csvEvidenceOf(...)  — what the CSV showed at confirmation, kept SEPARATE from the declaration
//   journalAtConfirm: null | { records, withOutcome, pending, losses, netCents, netComplete, user, broker, unverified }
//   discrepancies: 'key:kind,key:kind'      — retained at confirmation (texts are rebuilt for display): codes from a
//                                              closed set (DISCREPANCY_CODES) in one string the rules check with one regex
//   gen?, genAt?                             — the reset generation (erase/writeGen.js), like every journal write
// }
import { SESSION_SOURCE, SESSION_VERSION, declarationRecord } from './declaration.js'

export const SESSION_FIELDS = Object.freeze(['tradeDate', 'source', 'sessionVersion', 'createdAt', 'updatedAt', 'plan', 'declaration', 'csvEvidence', 'journalAtConfirm', 'discrepancies', 'gen', 'genAt', 'evalId'])
export const MAX_DISCREPANCIES = 20
export const DISCREPANCY_KEYS = Object.freeze(['live-counts', 'journal-trades', 'journal-pending', 'journal-losses', 'journal-net', 'journal-unverified', 'csv', 'csv-unproven', 'csv-trades', 'csv-losses', 'csv-gross'])
export const DISCREPANCY_KINDS = Object.freeze(['conflict', 'missing', 'unverified'])
export const DISCREPANCY_CODES = Object.freeze(DISCREPANCY_KEYS.flatMap((k) => DISCREPANCY_KINDS.map((x) => `${k}:${x}`)))

export function newSessionDoc(tradeDate) {
  return { tradeDate, source: SESSION_SOURCE, sessionVersion: SESSION_VERSION, plan: null, declaration: null, csvEvidence: null, journalAtConfirm: null, discrepancies: '' }
}

export const planPatch = (plan) => ({ plan: { note: plan.note, instrument: plan.instrument, balanceCents: plan.balanceCents } })

// journal: journalDayOf(...) · discrepancies: sessionDiscrepancies(...)
export function confirmPatch({ value, revision, csvEvidence = null, journal = null, discrepancies = [] }) {
  return {
    declaration: declarationRecord(value, revision),
    csvEvidence: csvEvidence ? { ...csvEvidence } : null,
    journalAtConfirm: journal ? {
      records: journal.records, withOutcome: journal.withOutcome, pending: journal.pending, losses: journal.losses,
      netCents: journal.netCents, netComplete: Boolean(journal.netComplete),
      user: journal.byProvenance.user, broker: journal.byProvenance.broker, unverified: journal.byProvenance.unverified,
    } : null,
    discrepancies: discrepancies.filter((x) => x.kind !== 'consistent').map((x) => `${x.key}:${x.kind}`).filter((c) => DISCREPANCY_CODES.includes(c)).slice(0, MAX_DISCREPANCIES).join(','),
  }
}

// Reopen for correction: the figures stay (history), the session is no longer complete.
export function reopenPatch(stored) {
  const d = stored && stored.declaration
  if (!d) return null
  return { declaration: { ...d, status: 'reopened', revision: (d.revision || 0) + 1 } }
}

// the stored discrepancy codes as a list (an empty value reads as none)
export const discrepancyCodes = (stored) => (stored && typeof stored.discrepancies === 'string' && stored.discrepancies ? stored.discrepancies.split(',') : [])

// the stored declaration's revision (0 = never declared) — the edit's stale check
export const revisionOf = (stored) => (stored && stored.declaration && Number.isSafeInteger(stored.declaration.revision) ? stored.declaration.revision : 0)
