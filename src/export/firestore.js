// R5 data export — client-side Firestore reader. READ-ONLY: pulls every doc under the owner's three
// subcollections (users/{uid}/journal, users/{uid}/shadow, users/{uid}/fills) via getDocs, preserving doc IDs
// and Timestamp instances for the serializer. No writes — the owner can already read these under the existing
// owner-only rules. `fills` (E.5) MUST be included or the backup silently becomes incomplete. Returns
// { count (snapshot .size), docs:[{id,data}] } per collection so the verifier can compare source counts.

import { collection, getDocs, getDocsFromServer } from 'firebase/firestore'
import { db } from '../firebase.js'

async function readCol(uid, name, fromServer = false) {
  const snap = await (fromServer ? getDocsFromServer : getDocs)(collection(db, 'users', uid, name))
  return { count: snap.size, docs: snap.docs.map((d) => ({ id: d.id, data: d.data() })) }
}

// "Export all data" also carries the session declarations (users/{uid}/sessions, Session Management V1). The reset's
// backup below does NOT: its stores and counts are the reset's own contract (journal, shadow, fills).
// A sessions read that fails (e.g. the database rules for sessions not published yet) never blocks the export of the
// three trading stores: the export is then a v2 envelope and says sessions were not included (sessionsError).
export async function readAllForExport(uid) {
  const [journal, shadow, fills, sessions] = await Promise.all([
    readCol(uid, 'journal'), readCol(uid, 'shadow'), readCol(uid, 'fills'),
    readCol(uid, 'sessions').catch((e) => ({ error: (e && e.code) || 'unreadable' })),
  ])
  return sessions && sessions.error ? { journal, shadow, fills, sessions: null, sessionsError: sessions.error } : { journal, shadow, fills, sessions }
}

// §25 (fin LOW): the reset's REQUIRED backup is read from the SERVER only — never a cached copy (an offline tab could hold
// an older version of an entry than the one the server fingerprinted). Unreachable -> throws (the backup step fails).
export async function readAllForResetBackup(uid) {
  const [journal, shadow, fills] = await Promise.all([
    readCol(uid, 'journal', true), readCol(uid, 'shadow', true), readCol(uid, 'fills', true),
  ])
  return { journal, shadow, fills }
}
