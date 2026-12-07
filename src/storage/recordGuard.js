// RECORD GUARD (SC-R1.3) — a device record this build cannot read is never written over. PURE (storage injected).
//
// The readers of these stores are fail-closed: an unreadable record is simply not there (journal/dayNoteStore.js and the
// others). That stays. What it must not mean is that the next save replaces the stored text with an empty record: the text
// may be damaged but recoverable, or written by a newer build (a rollback). So, before any write:
//   missing   nothing stored                       -> write
//   ok        reads whole                          -> write
//   partial   reads, but some entries are unusable -> keep a copy of the stored text first, then write
//   newer     a version above this build's         -> never written over (held)
//   damaged   does not read at all                 -> never written over (held)
// A held record is shown to the trader (ui/RecordRecovery.jsx), who can download it, or set it aside: an exact copy is
// written and read back, and only then is the original key freed. Set-aside copies are never deleted except by device erase.
//
// Flat answers: an answer or fact this build cannot use is not used and its question is asked again (flatStore.js, unchanged);
// the stored text is kept like any partial record's (owner direction 2026-12-02).

import { dayNoteKey, dayNoteMoreKey, readDayNotes, DAY_NOTE_VERSION } from '../journal/dayNoteStore.js'
import { disciplineKey, readDiscipline, DISCIPLINE_VERSION } from '../discipline/disciplineStore.js'
import { flatKey, readFlat, FLAT_STORE_VERSION } from '../journal/flatStore.js'
import { flatOtherKey, readFlatOther, FLAT_OTHER_VERSION } from '../journal/flatOther.js'

const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v)
const size = (o) => Object.keys(o).length
const NOTES = { v: DAY_NOTE_VERSION, maps: ['notes'], used: (raw) => size(readDayNotes(raw)) }
// how many stored answers this build reads whole: every fact, nothing left out
const wholeAnswers = (stored, read) => Object.keys(stored).filter((k) => {
  const a = stored[k], b = read[k]
  return isObj(a) && b && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((f) => a[f] === b[f])
}).length
const KINDS = {
  notes: { ...NOTES, label: 'daily notes', key: ({ noteScope }) => dayNoteKey(noteScope) },
  notesMore: { ...NOTES, label: 'older daily notes', key: ({ noteScope }) => dayNoteMoreKey(noteScope) },
  discipline: { v: DISCIPLINE_VERSION, maps: ['commitments', 'reflections', 'assessments'], label: 'commitments and reflections', key: ({ noteScope }) => disciplineKey(noteScope), used: (raw) => { const d = readDiscipline(raw); return size(d.commitments) + size(d.reflections) + size(d.assessments) } },
  flat: { v: FLAT_STORE_VERSION, maps: ['checks'], label: 'flat-position answers', key: ({ scope }) => flatKey(scope),
    used: (raw) => wholeAnswers(JSON.parse(raw).checks, readFlat(raw)) },
  flatOther: { v: FLAT_OTHER_VERSION, maps: ['answers'], label: '“No” and “Not sure” answers', key: ({ scope }) => flatOtherKey(scope),
    used: (raw) => wholeAnswers(JSON.parse(raw).answers, readFlatOther(raw)) },
}

// -> 'missing' | 'ok' | 'partial' | 'newer' | 'damaged'
export function recordState(kind, raw) {
  if (raw == null) return 'missing'
  const k = KINDS[kind]
  let rec
  try { rec = JSON.parse(raw) } catch { return 'damaged' }
  if (!isObj(rec) || !Number.isSafeInteger(rec.v)) return 'damaged'
  if (rec.v > k.v) return 'newer'
  if (rec.v !== k.v || !k.maps.every((m) => isObj(rec[m]))) return 'damaged'
  return k.used && k.used(raw) < k.maps.reduce((n, m) => n + size(rec[m]), 0) ? 'partial' : 'ok'
}

// the records of this sign-in (scope) and its open notes (noteScope) that must not be written over
// -> [{ kind, label, key, state: 'newer' | 'damaged' }]
export function heldRecords(get, scopes) {
  const out = []
  for (const [kind, k] of Object.entries(KINDS)) {
    const key = k.key(scopes)
    if (!key) continue
    const state = recordState(kind, get(key))
    if (state === 'newer' || state === 'damaged') out.push({ kind, label: k.label, key, state })
  }
  return out
}

// May this key be written now? A partial record is copied aside first (storage: { getItem, setItem }).
export function readyToWrite(storage, kind, key) {
  const state = recordState(kind, storage.getItem(key))
  if (state === 'newer' || state === 'damaged') return false
  return state !== 'partial' || setAside(storage, key, { keepOriginal: true }).ok
}

export const SET_ASIDE_PREFIX = 'tc-set-aside-'
// Copy the stored text to a key of its own (read back), then free the original key. -> { ok } | { ok: false, message }
export function setAside(storage, key, { keepOriginal = false } = {}) {
  const no = { ok: false, message: 'this device refused to keep a copy (storage full or blocked), so nothing was changed' }
  try {
    const text = storage.getItem(key)
    if (text == null) return { ok: true }
    let n = 1
    for (;; n++) { const cur = storage.getItem(`${SET_ASIDE_PREFIX}${key}#${n}`); if (cur == null || cur === text) break }
    const copy = `${SET_ASIDE_PREFIX}${key}#${n}`
    if (storage.getItem(copy) !== text) storage.setItem(copy, text)
    if (storage.getItem(copy) !== text) return no
    if (!keepOriginal) storage.removeItem(key)
    return { ok: true }
  } catch { return no }
}

// this sign-in's set-aside copies, every evaluation's included: the key ends "-<scope>" or "-<scope>~<evaluation>"
function setAsideKeys(storage, scope) {
  const out = []
  if (!storage || typeof scope !== 'string' || !scope) return out
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i)
    if (!k || !k.startsWith(SET_ASIDE_PREFIX)) continue
    const base = k.slice(SET_ASIDE_PREFIX.length, k.lastIndexOf('#'))
    if (base.endsWith(`-${scope}`) || base.includes(`-${scope}~`)) out.push(k)
  }
  return out
}
export const readSetAside = (storage, scope) => setAsideKeys(storage, scope).map((key) => ({ key, text: storage.getItem(key) }))
// device erase (session/entryStore.js eraseDeviceEntries) -> how many were removed
export function eraseSetAside(storage, scope) {
  let n = 0
  try { for (const k of setAsideKeys(storage, scope)) { storage.removeItem(k); n++ } } catch { /* storage blocked */ }
  return n
}
