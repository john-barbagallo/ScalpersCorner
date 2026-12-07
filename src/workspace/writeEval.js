// V2.2 — the evaluation this tab CREATES records under. PURE module state (the same pattern as erase/writeGen.js).
//
// firestore.rules: once the user's evaluation list exists, a client CREATE of a journal entry or a session document
// must carry evalId == the list's activeId (an archived evaluation's records can never grow); before it
// exists, a create must carry NO evalId (legacy mode, V2.1 behaviour). The workspace hook sets the value here when the
// list is read; every Firestore creator stamps it. Unknown (null) -> nothing stamped -> accepted only in legacy mode
// (fail safe: a tab that has not read the list cannot create a record in the wrong evaluation).
// An UPDATE never stamps it: evalId is fixed at create (the rules treat it as provenance).

import { isEvalId } from './evaluations.js'

let current = null
let writable = true

export const getWriteEval = () => current
// writable=false: the open workspace is an archived evaluation or the unassigned records (read-only) — creators refuse
export function setWriteEval(id, { readOnly = false } = {}) { current = isEvalId(id) ? id : null; writable = !readOnly }
export const writeEvalReadOnly = () => !writable
export class ReadOnlyWorkspaceError extends Error {
  constructor() { super('this evaluation is archived and read-only — go back to the current evaluation to add records'); this.code = 'read-only-workspace' }
}
// data + { evalId } in workspace mode; unchanged in legacy mode. Throws when the open workspace is read-only.
export function withEval(data) {
  if (!writable) throw new ReadOnlyWorkspaceError()
  return current == null ? data : { ...data, evalId: current }
}
