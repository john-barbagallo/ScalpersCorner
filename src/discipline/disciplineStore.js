// V1.9 — the owner's DISCIPLINE RECORD, kept on this device per signed-in user. PURE (storage injected by the caller).
// Three kinds of owner-authored records — never a figure, and nothing in Insights, the Session Check, the gates or
// sizing reads them; they are not sent anywhere (not the cloud Journal, not the history files).
//   * a REFLECTION: the owner's reading of one trading day of one account label (what happened, what the intention
//     was, what to do differently) — optionally the finding it started from, as context (the finding's key and title,
//     the owner's words never prefilled);
//   * a COMMITMENT: one specific intention for a future session — wording, scope (one account label or all), target
//     (the next session only, or ongoing from a day), status (active / completed / retired / superseded);
//   * an ASSESSMENT: the owner's own answer, after a session, to "did I follow it?" — followed / not followed / could
//     not assess — with the commitment's wording AS IT WAS (textSnapshot), so editing the commitment later never
//     rewrites what was assessed.
// History is never rewritten: editing a commitment that already has an assessment SUPERSEDES it (a new id; the old one
// keeps its wording, status 'superseded', and its assessments); retiring keeps everything. Anything unreadable or out
// of shape is dropped (fail closed: the record simply is not there); over-long text is refused, never cut. At most
// COMMITMENTS_MAX / REFLECTIONS_MAX / ASSESSMENTS_MAX, the newest kept.
// Separate from the day-note record (journal/dayNoteStore.js) on purpose: an older build re-writes that record in its
// own shape and would drop anything new inside it; it never reads this key.

import { isScope, isWorkspaceScope } from '../review/storageScope.js'

export const DISCIPLINE_VERSION = 1
export const COMMITMENT_MAX = 280
export const REFLECT_MAX = 600
export const ASSESS_NOTE_MAX = 300
export const FINDING_TITLE_MAX = 200
export const COMMITMENTS_MAX = 500
export const REFLECTIONS_MAX = 3000
export const ASSESSMENTS_MAX = 3000
export const ANSWERS = Object.freeze(['followed', 'not_followed', 'na'])
export const STATUSES = Object.freeze(['active', 'completed', 'retired', 'superseded'])
export const TARGETS = Object.freeze(['next', 'ongoing'])
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const CID_RE = /^c-[0-9a-f]{16}$/
const FINDING_RE = /^[a-z][a-z0-9-]{0,39}$/
// strings only (review: `String([x])` would let a one-element array through and store it as is)
const isDay = (v) => typeof v === 'string' && DAY_RE.test(v)
const isFinding = (v) => typeof v === 'string' && FINDING_RE.test(v)
const LABEL_MAX = 200

export const disciplineKey = (scope) => (isScope(scope) || isWorkspaceScope(scope) ? `tc-discipline-${scope}` : null)
export const emptyDiscipline = () => ({ commitments: {}, reflections: {}, assessments: {} })
export const isCommitmentId = (id) => typeof id === 'string' && CID_RE.test(id)
export const reflectionId = (account, day) => (typeof account === 'string' && account && account.length <= LABEL_MAX && isDay(day) ? `${account}|${day}` : null)
export const assessmentId = (commitmentId, day) => (isCommitmentId(commitmentId) && isDay(day) ? `${commitmentId}|${day}` : null)
// a random id (never the wording, never the account): 16 hex digits
export function newCommitmentId(rand = Math.random) {
  let s = ''
  while (s.length < 16) s += Math.floor(rand() * 16).toString(16)
  return `c-${s.slice(0, 16)}`
}

const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v)
const ms = (v) => Number.isSafeInteger(v) && v > 0
// a text field: a string within max, trimmed of nothing (the owner's spacing is theirs) -> the string | null (refused)
const text = (v, max, { allowEmpty = true } = {}) => {
  if (v == null) return allowEmpty ? '' : null
  if (typeof v !== 'string' || v.length > max) return null
  if (!allowEmpty && !v.trim()) return null
  return v
}

// -> the valid commitment | null
export function cleanCommitment(c) {
  if (!isObj(c) || !isCommitmentId(c.id)) return null
  const t = text(c.text, COMMITMENT_MAX, { allowEmpty: false })
  if (t == null) return null
  const account = c.account == null ? null : (typeof c.account === 'string' && c.account && c.account.length <= LABEL_MAX ? c.account : undefined)
  if (account === undefined) return null
  if (!TARGETS.includes(c.target) || !isDay(c.fromDay) || !STATUSES.includes(c.status) || !ms(c.createdAtMs) || !ms(c.updatedAtMs)) return null
  const supersedes = c.supersedes == null ? null : (isCommitmentId(c.supersedes) ? c.supersedes : undefined)
  if (supersedes === undefined) return null
  let from = null
  if (c.from != null) {
    if (!isObj(c.from) || !isDay(c.from.day)) return null
    const fa = c.from.account == null ? null : (typeof c.from.account === 'string' && c.from.account.length <= LABEL_MAX ? c.from.account : undefined)
    if (fa === undefined) return null
    const ff = c.from.finding == null ? null : (isFinding(c.from.finding) ? c.from.finding : undefined)
    if (ff === undefined) return null
    from = { day: c.from.day, account: fa, finding: ff }
  }
  return { id: c.id, text: t, account, target: c.target, fromDay: c.fromDay, status: c.status, createdAtMs: c.createdAtMs, updatedAtMs: c.updatedAtMs, supersedes, from }
}

// -> the valid reflection | null (one with no words at all is no reflection)
export function cleanReflection(r) {
  if (!isObj(r)) return null
  const happened = text(r.happened, REFLECT_MAX), intended = text(r.intended, REFLECT_MAX), differently = text(r.differently, REFLECT_MAX)
  if (happened == null || intended == null || differently == null) return null
  if (!happened.trim() && !intended.trim() && !differently.trim()) return null
  if (!ms(r.atMs)) return null
  const finding = r.finding == null ? null : (isFinding(r.finding) ? r.finding : undefined)
  if (finding === undefined) return null
  const findingTitle = r.findingTitle == null ? null : text(r.findingTitle, FINDING_TITLE_MAX)
  if (findingTitle === undefined || findingTitle === null && r.findingTitle != null) return null
  return { happened, intended, differently, finding, findingTitle: findingTitle || null, atMs: r.atMs }
}

// -> the valid assessment | null
export function cleanAssessment(a) {
  if (!isObj(a) || !isCommitmentId(a.commitmentId) || !isDay(a.day) || !ANSWERS.includes(a.answer) || !ms(a.atMs)) return null
  const note = text(a.note, ASSESS_NOTE_MAX)
  const snap = text(a.textSnapshot, COMMITMENT_MAX, { allowEmpty: false })
  if (note == null || snap == null) return null
  return { commitmentId: a.commitmentId, day: a.day, answer: a.answer, note, textSnapshot: snap, atMs: a.atMs }
}

function readMap(src, clean, keyOf, max) {
  const out = {}
  if (!isObj(src)) return out
  for (const [k, v] of Object.entries(src).slice(0, max)) {
    if (k.length > 400) continue
    const c = clean(v)
    if (c && keyOf(k, c) === k) out[k] = c
  }
  return out
}
const refKeyOf = (k) => { const bar = k.lastIndexOf('|'); return bar < 1 ? null : reflectionId(k.slice(0, bar), k.slice(bar + 1)) }

// raw stored string -> { commitments, reflections, assessments } (empty on anything unreadable; bad entries dropped)
export function readDiscipline(raw) {
  if (raw == null) return emptyDiscipline()
  let rec
  try { rec = JSON.parse(raw) } catch { return emptyDiscipline() }
  if (!isObj(rec) || rec.v !== DISCIPLINE_VERSION || !isObj(rec.commitments) || !isObj(rec.reflections) || !isObj(rec.assessments)) return emptyDiscipline()
  return {
    commitments: readMap(rec.commitments, cleanCommitment, (k, c) => c.id, COMMITMENTS_MAX),
    reflections: readMap(rec.reflections, cleanReflection, refKeyOf, REFLECTIONS_MAX),
    assessments: readMap(rec.assessments, cleanAssessment, (k, a) => assessmentId(a.commitmentId, a.day), ASSESSMENTS_MAX),
  }
}

const newestFirst = (at) => (x, y) => at(y[1]) - at(x[1])
// state -> the string to store (cleaned; the newest kept within each cap)
export function disciplineRecord(state) {
  const s = state || emptyDiscipline()
  const cm = Object.entries(s.commitments || {}).map(([k, c]) => [k, cleanCommitment(c)]).filter(([k, c]) => c && c.id === k).sort(newestFirst((c) => c.createdAtMs)).slice(0, COMMITMENTS_MAX)
  const rf = Object.entries(s.reflections || {}).map(([k, r]) => [k, cleanReflection(r)]).filter(([k, r]) => r && refKeyOf(k) === k).sort(newestFirst((r) => r.atMs)).slice(0, REFLECTIONS_MAX)
  const as = Object.entries(s.assessments || {}).map(([k, a]) => [k, cleanAssessment(a)]).filter(([k, a]) => a && assessmentId(a.commitmentId, a.day) === k).sort(newestFirst((a) => a.atMs)).slice(0, ASSESSMENTS_MAX)
  return JSON.stringify({ v: DISCIPLINE_VERSION, commitments: Object.fromEntries(cm), reflections: Object.fromEntries(rf), assessments: Object.fromEntries(as) })
}

// set (or, with no words, remove) the reflection of one day of one account label -> the next state. One the validator
// REFUSES (over-long text) leaves the stored reflection exactly as it was — never deleted in its place (security review).
export const blankReflection = (r) => r == null || !String(r.happened ?? '').trim() && !String(r.intended ?? '').trim() && !String(r.differently ?? '').trim()
export function withReflection(state, account, day, r) {
  const id = reflectionId(account, day)
  if (!id) return state
  const reflections = { ...state.reflections }
  if (blankReflection(r)) { if (!reflections[id]) return state; delete reflections[id]; return { ...state, reflections } }
  const c = cleanReflection({ happened: r.happened ?? '', intended: r.intended ?? '', differently: r.differently ?? '', finding: r.finding ?? null, findingTitle: r.findingTitle ?? null, atMs: r.atMs })
  if (!c) return state
  reflections[id] = c
  return { ...state, reflections }
}

// a new commitment (id supplied by the caller: newCommitmentId()) -> the next state, or the same state when refused
export function addCommitment(state, { text: t, account = null, target, fromDay, from = null }, nowMs, id) {
  const c = cleanCommitment({ id, text: t, account, target, fromDay, status: 'active', createdAtMs: nowMs, updatedAtMs: nowMs, supersedes: null, from })
  if (!c || state.commitments[id]) return state
  return { ...state, commitments: { ...state.commitments, [id]: c } }
}

const hasAssessment = (state, id) => Object.values(state.assessments).some((a) => a.commitmentId === id)

// edit wording / scope / target of an ACTIVE commitment. No assessment yet: changed in place. Assessed: SUPERSEDED —
// the old one keeps its wording and assessments; a new one (newId) carries the change. -> next state | same (refused)
export function editCommitment(state, id, patch, nowMs, newId) {
  const cur = state.commitments[id]
  if (!cur || cur.status !== 'active') return state
  const merged = { ...cur, ...(patch.text !== undefined ? { text: patch.text } : {}), ...(patch.account !== undefined ? { account: patch.account } : {}), ...(patch.target !== undefined ? { target: patch.target } : {}), ...(patch.fromDay !== undefined ? { fromDay: patch.fromDay } : {}) }
  if (!hasAssessment(state, id)) {
    const c = cleanCommitment({ ...merged, updatedAtMs: nowMs })
    return c ? { ...state, commitments: { ...state.commitments, [id]: c } } : state
  }
  const next = cleanCommitment({ ...merged, id: newId, status: 'active', createdAtMs: nowMs, updatedAtMs: nowMs, supersedes: id, from: cur.from })
  if (!next || state.commitments[newId]) return state
  return { ...state, commitments: { ...state.commitments, [id]: { ...cur, status: 'superseded', updatedAtMs: nowMs }, [newId]: next } }
}

export function retireCommitment(state, id, nowMs) {
  const cur = state.commitments[id]
  if (!cur || cur.status !== 'active') return state
  return { ...state, commitments: { ...state.commitments, [id]: { ...cur, status: 'retired', updatedAtMs: nowMs } } }
}

// the owner's answer for one commitment on one trading day (answering again replaces that day's answer). The wording
// is snapshotted. A next-session commitment is marked completed by this — an owner action, never a verdict.
export function withAssessment(state, { commitmentId, day, answer, note = '' }, nowMs) {
  const cur = state.commitments[commitmentId]
  const id = assessmentId(commitmentId, day)
  if (!cur || !id) return state
  const a = cleanAssessment({ commitmentId, day, answer, note, textSnapshot: cur.text, atMs: nowMs })
  if (!a) return state
  const commitments = cur.target === 'next' && cur.status === 'active' ? { ...state.commitments, [commitmentId]: { ...cur, status: 'completed', updatedAtMs: nowMs } } : state.commitments
  return { ...state, commitments, assessments: { ...state.assessments, [id]: a } }
}

export function removeAssessment(state, id) {
  if (!state.assessments[id]) return state
  const assessments = { ...state.assessments }
  delete assessments[id]
  return { ...state, assessments }
}
