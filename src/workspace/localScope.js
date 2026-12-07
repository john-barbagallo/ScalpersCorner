// V2.2 — device notes and the discipline record PER EVALUATION. PURE (storage injected by the caller).
//
// In workspace mode the day notes (journal/dayNoteStore.js) and the discipline record (commitments, reflections,
// assessments — discipline/disciplineStore.js) of one evaluation live under their own keys: the user's scope digest plus
// the evaluation id, e.g. tc-day-notes-u-<32 hex>~e-<16 hex>. Same record formats, so the existing readers and writers
// are used unchanged. The pre-workspace records stay under the original keys (no suffix), UNTOUCHED: an older build
// still reads and writes them exactly as before, and nothing here ever rewrites or deletes them.
//
// LEGACY local records are brought into an evaluation only by COPY — on evidence the owner reviewed (evidence.js
// proposeLocalDays) or by the owner's explicit choice — never overwriting a record the evaluation already has. The
// ledger tc-ws-local-<scope> records what was copied where (idempotent: copying again adds nothing; an interrupted run
// resumes). Not split by evaluation (documented): the flat-check answers (each is tied to the exact imported files it was
// given for, so it cannot apply to another evaluation's data) and the Session Check's same-day inputs (sleep, focus, the
// counts you typed today: about you and today, not an evaluation's history).

import { isScope, isWorkspaceScope } from '../review/storageScope.js'
import { readyToWrite } from '../storage/recordGuard.js'
import { isEvalId } from './evaluations.js'
import { dayNoteKey, dayNoteMoreKey, readAllDayNotes, dayNotesRecords } from '../journal/dayNoteStore.js'
import { disciplineKey, readDiscipline, disciplineRecord } from '../discipline/disciplineStore.js'

export { isWorkspaceScope }
// the key scope of one evaluation's device notes (null: no storage)
export const evalScope = (scope, evalId) => (isScope(scope) && scope !== 'preview' && isEvalId(evalId) ? `${scope}~${evalId}` : null)
export const ledgerKey = (scope) => (isScope(scope) ? `tc-ws-local-${scope}` : null)

export function readLedger(raw) {
  try {
    const r = JSON.parse(raw)
    if (!r || r.v !== 1 || typeof r.notes !== 'object' || typeof r.reflections !== 'object' || typeof r.commitments !== 'object') return { v: 1, notes: {}, reflections: {}, commitments: {} }
    const clean = (m) => Object.fromEntries(Object.entries(m || {}).filter(([k, e]) => typeof k === 'string' && k.length <= 300 && isEvalId(e)))
    return { v: 1, notes: clean(r.notes), reflections: clean(r.reflections), commitments: clean(r.commitments) }
  } catch { return { v: 1, notes: {}, reflections: {}, commitments: {} } }
}

// The legacy (pre-workspace) device records of this user. -> { notes, discipline }
export function readLegacyLocal(get, scope) {
  return { notes: readAllDayNotes(get(dayNoteKey(scope)), get(dayNoteMoreKey(scope))), discipline: readDiscipline(get(disciplineKey(scope))) }
}

// What is still unassigned on this device (not yet copied anywhere). -> { notes: [id], reflections: [id], commitments: [id] }
export function unassignedLocal(legacy, ledger) {
  return {
    notes: Object.keys(legacy.notes).filter((k) => !ledger.notes[k]).sort(),
    reflections: Object.keys(legacy.discipline.reflections).filter((k) => !ledger.reflections[k]).sort(),
    commitments: Object.keys(legacy.discipline.commitments).filter((k) => !ledger.commitments[k]).sort(),
  }
}

// Copy chosen legacy records into evaluations. picks: { notes: [{ id, evalId }], reflections: [...], commitments: [...] }
// (a commitment carries its assessments). Never overwrites: a record the evaluation already has is kept and counted
// 'kept'. Writes each evaluation's record, then the ledger. -> { copied, kept, failed }
export function copyLegacyLocal(get, set, scope, picks) {
  const legacy = readLegacyLocal(get, scope)
  const ledger = readLedger(get(ledgerKey(scope)))
  const byEval = new Map()
  const bucket = (e) => {
    if (!byEval.has(e)) {
      const s = evalScope(scope, e)
      byEval.set(e, { s, notes: readAllDayNotes(get(dayNoteKey(s)), get(dayNoteMoreKey(s))), disc: readDiscipline(get(disciplineKey(s))) })
    }
    return byEval.get(e)
  }
  let copied = 0, kept = 0, failed = 0
  const done = { notes: [], reflections: [], commitments: [] }
  for (const { id, evalId } of picks.notes || []) {
    if (!isEvalId(evalId) || !legacy.notes[id]) { failed++; continue }
    const b = bucket(evalId)
    if (b.notes[id]) kept++
    else { b.notes[id] = legacy.notes[id]; copied++ }
    done.notes.push([id, evalId])
  }
  for (const { id, evalId } of picks.reflections || []) {
    const r = legacy.discipline.reflections[id]
    if (!isEvalId(evalId) || !r) { failed++; continue }
    const b = bucket(evalId)
    if (b.disc.reflections[id]) kept++
    else { b.disc.reflections[id] = r; copied++ }
    done.reflections.push([id, evalId])
  }
  for (const { id, evalId } of picks.commitments || []) {
    const c = legacy.discipline.commitments[id]
    if (!isEvalId(evalId) || !c) { failed++; continue }
    const b = bucket(evalId)
    if (b.disc.commitments[id]) kept++
    else {
      b.disc.commitments[id] = c
      for (const [k, a] of Object.entries(legacy.discipline.assessments)) if (a.commitmentId === id && !b.disc.assessments[k]) b.disc.assessments[k] = a
      copied++
    }
    done.commitments.push([id, evalId])
  }
  // SC-R1.3: an evaluation's record this build cannot read is never written over (nothing is copied, nothing is changed)
  for (const b of byEval.values()) {
    for (const [kind, key] of [['notes', dayNoteKey(b.s)], ['notesMore', dayNoteMoreKey(b.s)], ['discipline', disciplineKey(b.s)]]) {
      if (!readyToWrite({ getItem: get, setItem: set }, kind, key)) return { copied: 0, kept: 0, failed: copied + kept + failed, error: 'the evaluation holds records that cannot be read by this build (or could not copy aside), so nothing was written over them — the original records are unchanged' }
    }
  }
  for (const b of byEval.values()) {
    const rec = dayNotesRecords(b.notes)
    if (!set(dayNoteKey(b.s), rec.main) || (rec.more != null && !set(dayNoteMoreKey(b.s), rec.more)) || !set(disciplineKey(b.s), disciplineRecord(b.disc))) {
      return { copied: 0, kept: 0, failed: copied + kept + failed, error: 'the browser refused to save the copy (storage full?) — the original records are unchanged' }
    }
  }
  for (const [k, e] of done.notes) ledger.notes[k] = e
  for (const [k, e] of done.reflections) ledger.reflections[k] = e
  for (const [k, e] of done.commitments) ledger.commitments[k] = e
  if (!set(ledgerKey(scope), JSON.stringify(ledger))) return { copied, kept, failed, error: 'the copies were saved but the list of what was copied could not be — copying again is safe (nothing is duplicated)' }
  return { copied, kept, failed }
}
