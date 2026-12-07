// T4.2 — Firestore-backed journal. Per-user subcollection users/{uid}/journal/{doc},
// scoped + protected by security rules (see firestore.rules). Persists across sessions.
//
// Reuses the §7 trade-doc shape from schema.js (makeTradeDoc). The engine/reads are
// untouched — this is just the persistence layer.

import {
  collection,
  doc,
  addDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  serverTimestamp,
  runTransaction,
} from 'firebase/firestore'
import { db } from '../firebase.js'
import { makeTradeDoc, JOURNAL_SCHEMA_VERSION } from './schema.js'
import { normalizeTag } from '../shadow/schema.js'
import { outcomeFields, optionalNumber } from './outcome.js'
import { planOutcomeWrite, StaleOutcomeError } from './outcomeConflict.js'
import { withGen } from '../erase/writeGen.js'
import { withEval } from '../workspace/writeEval.js'
import { isManualRecord, manualFingerprint } from './manualTrade.js'
import { confirmFingerprint, nextRevision } from './csvConfirm.js'
import { isCsvSource } from './csvConfirmState.js'

const journalCol = (uid) => collection(db, 'users', uid, 'journal')

// "Log trade" — snapshot the current evaluation into a new §7 doc.
export function logTrade(uid, { ts, inputsSnapshot, result }) {
  const tradeDoc = makeTradeDoc({ ts, inputsSnapshot, result })
  // JSON round-trip strips `undefined` and converts any NaN -> null (Firestore-safe).
  const clean = JSON.parse(JSON.stringify(tradeDoc))
  // withGen: the server-reset generation this tab writes under (erase/writeGen.js; rules refuse a stale one)
  return addDoc(journalCol(uid), withGen(withEval({
    ...clean,
    outcomeRecorded: false,
    createdAt: serverTimestamp(),
  }), serverTimestamp()))
}

// "Record outcome" — fill the post-trade result fields on an existing doc. A blank R or P&L is stored as null
// (MISSING), never 0; an unchanged R keeps its stored provenance (journal/outcome.js). prev = the stored outcome.
// expected (the form's base, journal/outcomeConflict.js): the record is read and written in ONE transaction, and the
// write is refused (StaleOutcomeError, code 'stale-outcome', with the latest outcome) when the stored outcome is no
// longer the one the form opened on — a newer R, P&L or provenance is never silently overwritten. Same document, same
// owner-only rules: a transaction is an ordinary read + write of the trader's own record.
export function recordOutcome(uid, docId, outcome, prev = null, { expected } = {}) {
  const ref = doc(db, 'users', uid, 'journal', docId)
  if (expected === undefined) {
    // ruling G: an update also proves the current generation (gen + a fresh genAt) once a reset exists
    return updateDoc(ref, withGen({ outcome: outcomeFields(outcome, prev), outcomeRecorded: true, outcomeAt: serverTimestamp() }, serverTimestamp()))
  }
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref)
    const stored = snap.exists() ? snap.data() : null
    const plan = planOutcomeWrite({ stored, expected, outcome })
    if (plan.missing) throw Object.assign(new Error('this journal entry no longer exists'), { code: 'missing-entry' })
    if (plan.conflict) throw new StaleOutcomeError(plan.latest)
    tx.update(ref, withGen({ ...plan.data, outcomeAt: serverTimestamp() }, serverTimestamp()))
  })
}

// "Delete entry" — remove one of the user's own journal docs. Scoped to users/{uid}
// (a write on the owner's own doc, already permitted by the owner-only rule — no rule
// change). The live subscription drops it from the list + recomputes calibration.
export function deleteEntry(uid, docId) {
  return deleteDoc(doc(db, 'users', uid, 'journal', docId))
}

// F2 auto-outcomes — finalize a paired ROUND-TRIP draft into a graded journal entry, ONLY on the owner's confirm
// (tag + stop/R). Carries the computed $ P&L and the confirmed R-multiple; outcomeRecorded:true so it enters
// calibration. importedTripKey dedupes. Real-account trade log — SEPARATE from the Shadow Ledger. `confirm`
// = { setupTag, resultR (number|null), reason?, ruleAdherence? }.
export function importRoundTrip(uid, draft, confirm) {
  const resultR = optionalNumber(confirm && confirm.resultR) // missing stays null; a real 0R stays 0
  const st = draft.stop || {}
  return addDoc(journalCol(uid), withGen(withEval({
    schemaVersion: JOURNAL_SCHEMA_VERSION,
    ts: draft.exitTs || new Date().toISOString(),
    source: 'tradovate-roundtrip',
    importedTripKey: draft.tripKey,
    importedFillIds: Array.isArray(draft.fillIds) ? draft.fillIds : [],
    // the broker account the trip's fills came from (fill-pairing repair): a verified id, or null + the server's
    // 'unattributed' / 'unverified'; a trip from the OLDER server (no attribution at all) is 'legacy-unchecked'
    accountId: draft.accountId != null ? draft.accountId : null,
    attribution: draft.attribution || 'legacy-unchecked',
    instrument: draft.instrument || '',
    direction: draft.direction || '',
    setupTag: normalizeTag(confirm && confirm.setupTag), // free text; '' → uncategorized (not forced to 'discretionary')
    strategy: 'round-trip: ' + (draft.instrument || ''),
    grade: 'none',
    goNoGo: '',
    sizeSuggestion: { stopPts: st.oneRpoints ?? 0, contracts: Number(draft.qty) || 0 },
    roundTrip: {
      entryAvg: Number(draft.entryAvg) || 0, exitAvg: Number(draft.exitAvg) || 0,
      grossPnl: Number(draft.grossPnl) || 0, commission: Number(draft.commission) || 0,
      stopPrice: st.stopPrice ?? null, stopMoved: !!st.moved, stopInferred: !!st.hasStop,
      proposedR: draft.proposedR ?? null,
    },
    reason: (confirm && confirm.reason) || '',
    outcome: {
      resultR, // null if the owner left R blank (no stop) — calibration skips null-R from R stats
      pnl: optionalNumber(draft.realizedPnl), // a missing P&L stays missing, never $0
      ruleAdherence: !(confirm && confirm.ruleAdherence === false),
      notes: (confirm && confirm.reason) || '',
      tags: ['imported', 'round-trip'],
      // explicit provenance of the R value (charts mark manual points exactly, no heuristic): 'inferred' when
      // the owner confirmed the stop-inferred proposal untouched, 'manual' when he typed/overrode it or none existed.
      rSource: resultR == null ? null : ((confirm && confirm.rSource) || 'manual'),
    },
    outcomeRecorded: true,
    outcomeAt: serverTimestamp(),
    createdAt: serverTimestamp(),
  }), serverTimestamp()))
}

// CSV -> Journal sync (journal/csvSync.js). Writes ONLY the trades the trader approved, each in its own transaction
// that CREATES the record if — and only if — no document with its id exists. The id is deterministic from the trade's
// opening fill (review/journalCandidates.js), so a repeated or overlapping import, a second tab or a retry after a
// network failure finds the record and writes nothing; an existing record (and its annotations / outcome) is never
// overwritten. Owner-only rules allow any document id in the owner's own journal — no rule change.
// docs: [{ id, data }] from csvJournalDoc. -> [{ id, status: 'created' | 'present' | 'present-different' | 'failed', error? }]
// A 'failed' result means the outcome is NOT known as written: the next sync re-reads and settles it.
// addCsvTripsWith(database, …) runs this exact code over any Firestore instance (the emulator tests run it against the
// repo's rules, src/journal/ntJournal.emulator.js); addCsvTrips is the app's.
export const addCsvTrips = (uid, docs, onProgress) => addCsvTripsWith(db, uid, docs, onProgress)
export async function addCsvTripsWith(database, uid, docs, onProgress) {
  const out = []
  for (const d of docs) {
    const ref = doc(database, 'users', uid, 'journal', d.id)
    let r
    try {
      r = await runTransaction(database, async (tx) => {
        const snap = await tx.get(ref)
        if (snap.exists()) {
          const fp = snap.data() && snap.data().csvSource && snap.data().csvSource.fingerprint
          return { id: d.id, status: fp === d.data.csvSource.fingerprint ? 'present' : 'present-different' }
        }
        const clean = JSON.parse(JSON.stringify(d.data)) // strip undefined (Firestore-safe), as logTrade does
        tx.set(ref, withGen(withEval({ ...clean, createdAt: serverTimestamp(), syncedAt: serverTimestamp() }), serverTimestamp()))
        return { id: d.id, status: 'created' }
      })
    } catch (e) {
      r = { id: d.id, status: 'failed', error: String((e && (e.code || e.message)) || e) }
    }
    out.push(r)
    if (onProgress) onProgress(r, out.length, docs.length)
  }
  return out
}

// MANUAL TRADE ENTRY (journal/manualTrade.js). A completed trade the trader typed: an ordinary create in the owner's
// own journal (source 'manual-entry' — no broker or CSV source, no import fields), stamped with the current reset
// generation like every other write. Owner-only rules allow it before and after a reset; no rule change.
export function addManualTrade(uid, data) {
  const clean = JSON.parse(JSON.stringify(data))
  return addDoc(journalCol(uid), withGen(withEval({ ...clean, outcomeAt: serverTimestamp(), createdAt: serverTimestamp(), updatedAt: serverTimestamp() }), serverTimestamp()))
}

// Edit a manual trade: the record is read and written in ONE transaction, and the write is refused (code 'stale-manual',
// with the latest record) when its editable content is no longer the one the form opened on (expectedFingerprint) —
// another tab, device or an older build's outcome form changed it meanwhile. Only a manual record can be edited here.
export class StaleManualError extends Error {
  constructor(latest) { super('this trade was changed elsewhere'); this.code = 'stale-manual'; this.latest = latest }
}
export function updateManualTrade(uid, docId, data, expectedFingerprint) {
  const ref = doc(db, 'users', uid, 'journal', docId)
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists()) throw Object.assign(new Error('this journal entry no longer exists'), { code: 'missing-entry' })
    const stored = { id: docId, ...snap.data() }
    if (!isManualRecord(stored)) throw Object.assign(new Error('not a manual trade'), { code: 'not-manual' })
    if (manualFingerprint(stored) !== expectedFingerprint) throw new StaleManualError(stored)
    const clean = JSON.parse(JSON.stringify(data))
    tx.update(ref, withGen({ ...clean, outcomeAt: serverTimestamp(), updatedAt: serverTimestamp() }, serverTimestamp()))
  })
}

// CSV TRADE CONFIRMATION (journal/csvConfirm.js): the owner's confirmation of a CSV round trip, IN PLACE — one
// transaction that reads the record and writes only setupTag / outcome / outcomeRecorded / csvConfirm (the CSV's own
// figures and provenance are never touched; the rules make them immutable). Refused (code 'stale-confirm', with the
// latest record) when the record's confirmation content is no longer what the form opened on, and refused when the
// record is not a CSV round trip or reads differently from the CSV fingerprint the confirmation was computed for.
// build(stored) -> the patch (csvConfirm.revision is set here from the stored record: stored + 1).
export class StaleConfirmError extends Error {
  constructor(latest) { super('this trade was changed elsewhere'); this.code = 'stale-confirm'; this.latest = latest }
}
// confirmCsvTripWith(database, …) runs over any Firestore instance (the emulator tests run this exact code against the
// repo's rules); confirmCsvTrip is the app's.
export const confirmCsvTrip = (uid, docId, patch, expectedFingerprint) => confirmCsvTripWith(db, uid, docId, patch, expectedFingerprint)
export function confirmCsvTripWith(database, uid, docId, patch, expectedFingerprint) {
  const ref = doc(database, 'users', uid, 'journal', docId)
  return runTransaction(database, async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists()) throw Object.assign(new Error('this journal entry no longer exists'), { code: 'missing-entry' })
    const stored = { id: docId, ...snap.data() }
    if (!isCsvSource(stored)) throw Object.assign(new Error('not a CSV round trip'), { code: 'not-csv' })
    if (confirmFingerprint(stored) !== expectedFingerprint) throw new StaleConfirmError(stored)
    if (!stored.csvSource || patch.csvConfirm.fingerprint !== stored.csvSource.fingerprint) throw Object.assign(new Error('the CSV trade reads differently'), { code: 'fingerprint' })
    const clean = JSON.parse(JSON.stringify(patch))
    clean.csvConfirm = { ...clean.csvConfirm, revision: nextRevision(stored), confirmedAt: serverTimestamp() }
    tx.update(ref, withGen({ ...clean, outcomeAt: serverTimestamp() }, serverTimestamp()))
  })
}

// Live subscription to the signed-in user's journal, newest first.
// Returns an unsubscribe function. onError is optional (e.g. rules not applied yet).
export function subscribeJournal(uid, onData, onError) {
  const q = query(journalCol(uid), orderBy('createdAt', 'desc'))
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (err) => onError && onError(err),
  )
}
