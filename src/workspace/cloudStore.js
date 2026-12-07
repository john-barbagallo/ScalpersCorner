// V2.2 EVALUATION WORKSPACES — the cloud side: the evaluation list (users/{uid}/workspace/evaluations) and the explicit
// assignments of pre-workspace records (users/{uid}/evalAssignments/{collection~docId}). Every write is ONE transaction
// that refuses unless the stored revision is the one this tab read (another tab or device changed it -> 'conflict',
// nothing written). firestore.rules enforce the same: revision + 1, no evaluation ever removed, an archived evaluation
// never made current again, an assignment only for a record that carries no evalId of its own, never deleted (an
// assignment is undone by a new revision pointing at null — the trail keeps every step).
// workspaceStoreFor(database) is the store over any Firestore instance (the emulator tests run this exact code against
// the repo's rules); the named exports are the app's store.
import { collection, doc, onSnapshot, runTransaction, serverTimestamp } from 'firebase/firestore'
import { db } from '../firebase.js'
import { validateCloudRegistry, registryDoc, assignmentId, isEvalId } from './evaluations.js'

export const ASSIGN_TRAIL_MAX = 50
export const ASSIGN_BASES = ['evidence', 'owner']
export class WorkspaceConflictError extends Error {
  constructor(msg = 'the evaluation list was changed in another tab or device — it has been reloaded; try again') { super(msg); this.code = 'workspace-conflict' }
}

export function workspaceStoreFor(database) {
  const regRef = (uid) => doc(database, 'users', uid, 'workspace', 'evaluations')
  const revOf = (snap) => (snap.exists() && Number.isSafeInteger(snap.data().revision) ? snap.data().revision : 0)

  // Create (expectedRevision 0) or replace the list. next: a registry from planSetup / planFirst / planStartFresh.
  function writeRegistry(uid, next, expectedRevision) {
    const v = validateCloudRegistry(registryDoc(next))
    if (v.error) return Promise.reject(Object.assign(new Error(v.error), { code: 'invalid-registry' }))
    return runTransaction(database, async (tx) => {
      const snap = await tx.get(regRef(uid))
      if (revOf(snap) !== expectedRevision || next.revision !== expectedRevision + 1) throw new WorkspaceConflictError()
      tx.set(regRef(uid), { ...registryDoc(next), updatedAt: serverTimestamp() })
      return { revision: next.revision }
    })
  }

  // Assign a record that has no evalId of its own to an evaluation (or back to unassigned: evalId null).
  // basis 'evidence' (a proposal the owner reviewed and applied) | 'owner' (the owner's own choice); evidence: short text.
  // Idempotent: the same evalId already stored -> 'same', nothing written (a resumed migration re-applies safely).
  function assign(uid, { collection: col, docId, evalId, basis, evidence = '' }) {
    const id = assignmentId(col, docId)
    if (!id) return Promise.reject(Object.assign(new Error('not an assignable record'), { code: 'invalid-assignment' }))
    if (!(evalId === null || isEvalId(evalId)) || !ASSIGN_BASES.includes(basis)) return Promise.reject(Object.assign(new Error('malformed assignment'), { code: 'invalid-assignment' }))
    const ref = doc(database, 'users', uid, 'evalAssignments', id)
    const recRef = doc(database, 'users', uid, col, docId)
    const ev = String(evidence).slice(0, 200)
    return runTransaction(database, async (tx) => {
      const rec = await tx.get(recRef)
      if (!rec.exists()) throw Object.assign(new Error('that record no longer exists'), { code: 'missing-record' })
      if (isEvalId(rec.data().evalId)) throw Object.assign(new Error('that record already belongs to an evaluation of its own'), { code: 'has-own-evaluation' })
      const snap = await tx.get(ref)
      const old = snap.exists() ? snap.data() : null
      if (old && old.evalId === evalId) return { id, status: 'same' }
      const trail = old && Array.isArray(old.trail) ? old.trail : []
      if (trail.length >= ASSIGN_TRAIL_MAX) throw Object.assign(new Error('this record has been reassigned too many times'), { code: 'trail-full' })
      const step = { evalId, basis, evidence: ev, at: new Date().toISOString() }
      tx.set(ref, { collection: col, docId, evalId, basis, evidence: ev, revision: old ? old.revision + 1 : 1, trail: [...trail, step], updatedAt: serverTimestamp() })
      return { id, status: old ? 'changed' : 'created' }
    })
  }

  return {
    writeRegistry,
    assign,
    // -> { kind: 'none' } | { kind: 'ok', registry } | { kind: 'invalid', message, newer } via onData; errors via onError
    subscribeRegistry: (uid, onData, onError) => onSnapshot(regRef(uid), (snap) => {
      if (!snap.exists()) return onData({ kind: 'none' })
      const v = validateCloudRegistry(snap.data())
      onData(v.error ? { kind: 'invalid', message: v.error, newer: !!v.newer } : { kind: 'ok', registry: v.registry })
    }, (err) => onError && onError(err)),
    subscribeAssignments: (uid, onData, onError) => onSnapshot(collection(database, 'users', uid, 'evalAssignments'),
      (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }))), (err) => onError && onError(err)),
  }
}

const app = () => workspaceStoreFor(db)
const unavailable = () => Promise.reject(Object.assign(new Error('the cloud is not configured in this build'), { code: 'unavailable' }))
export const writeCloudRegistry = (...a) => (db ? app().writeRegistry(...a) : unavailable())
export const assignRecord = (...a) => (db ? app().assign(...a) : unavailable())
export const subscribeCloudRegistry = (uid, onData, onError) => (db ? app().subscribeRegistry(uid, onData, onError) : (onData({ kind: 'none' }), () => {}))
export const subscribeAssignments = (uid, onData, onError) => (db ? app().subscribeAssignments(uid, onData, onError) : (onData([]), () => {}))
