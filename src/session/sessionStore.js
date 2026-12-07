// Firestore store for SESSION documents — users/{uid}/sessions/{tradeDate} (owner decision 2026-10-27). Every write is
// one transaction stamped with the reset generation (erase/writeGen.js) like the journal's writes; App wraps each call
// in its erase guard. A declaration edit is refused (code 'stale-session', with the latest document) when the stored
// declaration changed since the form opened — another tab or device confirmed or reopened it meanwhile.
// sessionStoreFor(database) is the store over any Firestore instance (the emulator tests run this exact code against the
// repo's rules); the named exports are the app's store.
import { collection, doc, onSnapshot, runTransaction, serverTimestamp } from 'firebase/firestore'
import { db } from '../firebase.js'
import { withGen } from '../erase/writeGen.js'
import { withEval, getWriteEval } from '../workspace/writeEval.js'
import { sessionDocId } from '../workspace/evaluations.js'
import { isTradeDate } from './declaration.js'
import { newSessionDoc, planPatch, confirmPatch, reopenPatch, revisionOf } from './sessionDoc.js'

export class StaleSessionError extends Error {
  constructor(latest) { super('this session was changed elsewhere'); this.code = 'stale-session'; this.latest = latest }
}

export function sessionStoreFor(database) {
  // one transaction: build(stored|null) -> patch. A new document gets the fixed fields once (createdAt, tradeDate, …).
  function write(uid, tradeDate, build, expectedRevision, { confirms = false, docId } = {}) {
    if (!isTradeDate(tradeDate)) return Promise.reject(Object.assign(new Error('not a trade date'), { code: 'bad-date' }))
    // V2.2: in workspace mode the document is the pair (current evaluation, trade date); a read-only workspace refuses
    let base
    try { base = withEval({}) } catch (e) { return Promise.reject(e) }
    // docId === tradeDate: a pre-workspace document assigned to the current evaluation, updated in place (never created)
    const legacy = docId === tradeDate
    const ref = doc(database, 'users', uid, 'sessions', legacy ? tradeDate : sessionDocId(getWriteEval(), tradeDate))
    return runTransaction(database, async (tx) => {
      const snap = await tx.get(ref)
      const stored = snap.exists() ? snap.data() : null
      if (expectedRevision !== undefined && revisionOf(stored) !== expectedRevision) throw new StaleSessionError(stored)
      // the builders return fresh objects with no undefined values; a reopened declaration keeps its stored confirmedAt
      // (a Timestamp — never round-tripped through JSON, which would turn it into a plain map)
      const patch = build(stored)
      const now = serverTimestamp()
      if (patch.plan) patch.plan.savedAt = now
      if (confirms && patch.declaration) patch.declaration.confirmedAt = now
      if (!stored && legacy) throw Object.assign(new Error('that session record no longer exists'), { code: 'missing-session' })
      if (!stored) tx.set(ref, withGen({ ...newSessionDoc(tradeDate), ...base, ...patch, createdAt: now, updatedAt: now }, now))
      else tx.update(ref, withGen({ ...patch, updatedAt: now }, now))
    })
  }
  return {
    // Prepare the session: the plan (note, instrument, stated balance). plan: validatePlan(...).value
    saveSessionPlan: (uid, tradeDate, plan, opt = {}) => write(uid, tradeDate, () => planPatch(plan), undefined, opt),
    // Confirm the session complete. expectedRevision: the revision the form opened on (0 = none).
    confirmSession: (uid, tradeDate, { value, csvEvidence = null, journal = null, discrepancies = [] }, expectedRevision, opt = {}) =>
      write(uid, tradeDate, (stored) => confirmPatch({ value, revision: revisionOf(stored) + 1, csvEvidence, journal, discrepancies }), expectedRevision, { ...opt, confirms: true }),
    // Reopen a declared session for correction (it is no longer complete; its figures are kept).
    reopenSession: (uid, tradeDate, expectedRevision, opt = {}) => write(uid, tradeDate, (stored) => {
      const p = reopenPatch(stored)
      if (!p) throw Object.assign(new Error('nothing declared for this trade date'), { code: 'not-declared' })
      return p
    }, expectedRevision, opt),
    // Live subscription: { [tradeDate]: sessionDoc }
    subscribeSessions: (uid, onData, onError) => onSnapshot(
      collection(database, 'users', uid, 'sessions'),
      (snap) => onData(Object.fromEntries(snap.docs.map((d) => [d.id, { id: d.id, ...d.data() }]))),
      (err) => onError && onError(err),
    ),
  }
}

// the app's store; without a configured Firebase (local builds and tests) reads are empty and writes are refused
const app = () => sessionStoreFor(db)
const unavailable = () => Promise.reject(Object.assign(new Error('the cloud is not configured in this build'), { code: 'unavailable' }))
export const saveSessionPlan = (...a) => (db ? app().saveSessionPlan(...a) : unavailable())
export const confirmSession = (...a) => (db ? app().confirmSession(...a) : unavailable())
export const reopenSession = (...a) => (db ? app().reopenSession(...a) : unavailable())
export const subscribeSessions = (...a) => (db ? app().subscribeSessions(...a) : () => {})
