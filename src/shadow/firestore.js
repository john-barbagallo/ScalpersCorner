// R5 Shadow Ledger — Firestore persistence. Append-only, event-sourced, per-user subcollection
// users/{uid}/shadow/{eventId}. Immutability is enforced by firestore.rules (CREATE ONLY — no update/delete).
// The engine/indicator are untouched; this is pure persistence for the paper ledger.

import { collection, addDoc, onSnapshot, query, orderBy, serverTimestamp } from 'firebase/firestore'
import { db } from '../firebase.js'
import { makeCallEvent, makeExitEvent } from './schema.js'

const shadowCol = (uid) => collection(db, 'users', uid, 'shadow')
const clean = (o) => JSON.parse(JSON.stringify(o)) // strip undefined / NaN->null (Firestore-safe)

// Submit a new immutable CALL (pre-trade). Server timestamp is authoritative (LAW rule 1).
export function submitCall(uid, input) {
  return addDoc(shadowCol(uid), { ...clean(makeCallEvent(input)), createdAt: serverTimestamp() })
}

// Log an immutable EXIT linked to a call. A later exit on the same call is a correction: preserved + shown,
// but the FIRST logged exit grades (LAW rule 2) — assembleCalls enforces that on read.
export function logExit(uid, callId, input) {
  return addDoc(shadowCol(uid), { ...clean(makeExitEvent(callId, input)), createdAt: serverTimestamp() })
}

// Live subscription to the user's shadow event stream, oldest first (assembleCalls re-sorts for display).
export function subscribeShadow(uid, onData, onError) {
  const q = query(shadowCol(uid), orderBy('createdAt', 'asc'))
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (err) => onError && onError(err),
  )
}
