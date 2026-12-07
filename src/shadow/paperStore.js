// Shadow Ledger V2 — persistence of paper trades (docs/cockpit2/SHADOW_LEDGER_V2.md). Same append-only collection as
// the exam (users/{uid}/shadow, CREATE-only in firestore.rules — no rules change), under the paper kinds. Reading uses
// the exam's existing subscription (subscribeShadow): one stream, folded separately by stats.js and paper.js.
// The exam's own persistence (firestore.js) is untouched.

import { collection, addDoc, serverTimestamp } from 'firebase/firestore'
import { db } from '../firebase.js'
import { makePaperCall, makePaperExit } from './paper.js'

const shadowCol = (uid) => collection(db, 'users', uid, 'shadow')
const clean = (o) => JSON.parse(JSON.stringify(o))

export function submitPaperTrade(uid, input) {
  return addDoc(shadowCol(uid), { ...clean(makePaperCall(input)), createdAt: serverTimestamp() })
}

export function logPaperExit(uid, paperId, input) {
  return addDoc(shadowCol(uid), { ...clean(makePaperExit(paperId, input)), createdAt: serverTimestamp() })
}
