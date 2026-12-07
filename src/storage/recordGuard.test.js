// SC-R1.3 (audit SC-009): a stored record this build cannot read is never written over. SYNTHETIC data.
import { describe, it, expect } from 'vitest'
import { recordState, heldRecords, readyToWrite, setAside, readSetAside, eraseSetAside, SET_ASIDE_PREFIX } from './recordGuard.js'
import { dayNoteKey, dayNoteMoreKey, dayNotesRecord } from '../journal/dayNoteStore.js'
import { disciplineKey, disciplineRecord, emptyDiscipline } from '../discipline/disciplineStore.js'
import { flatKey, flatRecord, readFlat } from '../journal/flatStore.js'
import { flatOtherKey, flatOtherRecord } from '../journal/flatOther.js'
import { labStorageScope } from '../review/storageScope.js'
import { eraseDeviceEntries } from '../session/entryStore.js'
import { copyLegacyLocal } from '../workspace/localScope.js'

const S = labStorageScope('u1'), OTHER = labStorageScope('u2')
const mem = (init = {}) => {
  const m = new Map(Object.entries(init))
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)) }, removeItem: (k) => { m.delete(k) }, get length() { return m.size }, key: (i) => [...m.keys()][i] ?? null }
}
const NOTE = { 'Acct|2026-11-02': { plan: 'yes', text: 'synthetic', atMs: 5 } }
const GOOD = {
  notes: dayNotesRecord(NOTE), notesMore: dayNotesRecord(NOTE), discipline: disciplineRecord(emptyDiscipline()),
  flat: flatRecord({ 'flat-v1|a': { start: true, startAtMs: 5 } }), flatOther: flatOtherRecord({ 'flat-v1|a': { end: 'no' } }),
}
const KEY = { notes: dayNoteKey(S), notesMore: dayNoteMoreKey(S), discipline: disciplineKey(S), flat: flatKey(S), flatOther: flatOtherKey(S) }

describe('recordState tells missing, readable, newer and damaged records apart', () => {
  for (const kind of Object.keys(GOOD)) it(kind, () => {
    const newer = JSON.stringify({ ...JSON.parse(GOOD[kind]), v: 2 })
    expect(recordState(kind, null)).toBe('missing')
    expect(recordState(kind, GOOD[kind])).toBe('ok')
    expect(recordState(kind, newer)).toBe('newer')
    for (const bad of ['', '{nope', GOOD[kind].slice(0, -3), '[]', 'null', '5', JSON.stringify({ v: 1 }), JSON.stringify({ ...JSON.parse(GOOD[kind]), v: 'x' })]) expect(recordState(kind, bad)).toBe('damaged')
  })
  it('a record holding one entry this build cannot use is "partial" (its other entries are still read)', () => {
    expect(recordState('notes', JSON.stringify({ v: 1, notes: { ...NOTE, 'Acct|2026-11-03': { plan: 'yes', text: 'x' } } }))).toBe('partial')
    expect(recordState('discipline', JSON.stringify({ v: 1, commitments: { 'c-1': {} }, reflections: {}, assessments: {} }))).toBe('partial')
  })
  // owner direction 2026-12-02 (SC-R1 residual): the question is still asked again, but the stored text is copied first
  it('flat answers: an entry or a fact this build cannot use makes the record "partial" (the question is still asked again)', () => {
    const T = { start: true, startAtMs: 1 }
    expect(recordState('flat', JSON.stringify({ v: 1, checks: { 'flat-v1|a': T } }))).toBe('ok')
    expect(recordState('flat', JSON.stringify({ v: 1, checks: { 'flat-v1|a': T, 'other|x': T } }))).toBe('partial')
    expect(recordState('flat', JSON.stringify({ v: 1, checks: { 'flat-v1|a': { ...T, coverage: true, coverageAtMs: 'x' } } }))).toBe('partial')
    expect(recordState('flat', JSON.stringify({ v: 1, checks: Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`flat-v1|${i}`, T])) }))).toBe('partial')
    expect(recordState('flatOther', JSON.stringify({ v: 1, answers: { 'flat-v1|a': { end: 'no' } } }))).toBe('ok')
    expect(recordState('flatOther', JSON.stringify({ v: 1, answers: { 'flat-v1|a': { end: 'no', start: 'maybe' } } }))).toBe('partial')
    expect(readFlat(JSON.stringify({ v: 1, checks: { 'other|x': T } }))).toEqual({})
  })
  it('an unusable flat answer is copied exactly before the first write', () => {
    const raw = JSON.stringify({ v: 1, checks: { 'other|x': { start: true, startAtMs: 1 } } })
    const st = mem({ [KEY.flat]: raw })
    expect(readyToWrite(st, 'flat', KEY.flat)).toBe(true)
    expect(st.getItem(`${SET_ASIDE_PREFIX}${KEY.flat}#1`)).toBe(raw)
    expect(st.getItem(KEY.flat)).toBe(raw)
  })
})

describe('heldRecords: what must not be written over, for one scope', () => {
  it('nothing for missing and readable records', () => {
    expect(heldRecords(mem().getItem, { scope: S, noteScope: S })).toEqual([])
    expect(heldRecords(mem(Object.fromEntries(Object.keys(GOOD).map((k) => [KEY[k], GOOD[k]]))).getItem, { scope: S, noteScope: S })).toEqual([])
  })
  it('names each record that cannot be read, and never another user\'s', () => {
    const st = mem({ [KEY.notes]: '{nope', [KEY.flat]: JSON.stringify({ v: 9, checks: {} }), [disciplineKey(OTHER)]: '{nope' })
    expect(heldRecords(st.getItem, { scope: S, noteScope: S }).map((h) => [h.kind, h.key, h.state])).toEqual([['notes', KEY.notes, 'damaged'], ['flat', KEY.flat, 'newer']])
  })
  it('no scope: nothing (signed out)', () => { expect(heldRecords(mem().getItem, { scope: null, noteScope: null })).toEqual([]) })
})

describe('setAside: a verified copy first, then the original key is freed', () => {
  it('moves the exact text; a second one gets its own copy; nothing is deleted', () => {
    const st = mem({ [KEY.notes]: '{one' })
    expect(setAside(st, KEY.notes)).toEqual({ ok: true })
    expect(st.getItem(KEY.notes)).toBe(null)
    st.setItem(KEY.notes, '{two')
    expect(setAside(st, KEY.notes)).toEqual({ ok: true })
    expect(readSetAside(st, S).map((x) => x.text).sort()).toEqual(['{one', '{two'])
  })
  it('keepOriginal (a partial record) copies and leaves the key; the same text is copied once', () => {
    const st = mem({ [KEY.notes]: 'x' })
    expect(setAside(st, KEY.notes, { keepOriginal: true })).toEqual({ ok: true })
    expect(setAside(st, KEY.notes, { keepOriginal: true })).toEqual({ ok: true })
    expect(st.getItem(KEY.notes)).toBe('x')
    expect(readSetAside(st, S)).toHaveLength(1)
  })
  it('a device that refuses the copy (full) leaves everything as it was', () => {
    for (const setItem of [() => { throw new Error('QuotaExceededError') }, () => {}]) {
      const st = { ...mem({ [KEY.notes]: '{one' }), setItem }
      expect(setAside(st, KEY.notes).ok).toBe(false)
      expect(st.getItem(KEY.notes)).toBe('{one')
    }
  })
  it('device erase removes this user\'s set-aside copies (every evaluation), never another user\'s', () => {
    const ev = disciplineKey(`${S}~e-${'a'.repeat(16)}`)
    const st = mem({ [KEY.notes]: '{one', [ev]: '{e', [dayNoteKey(OTHER)]: '{other' })
    for (const k of [KEY.notes, ev, dayNoteKey(OTHER)]) setAside(st, k)
    eraseDeviceEntries(st, S)
    expect(readSetAside(st, S)).toEqual([])
    expect(readSetAside(st, OTHER)).toHaveLength(1)
    expect([...st.m.keys()].filter((k) => k.startsWith(SET_ASIDE_PREFIX))).toHaveLength(1)
    expect(eraseSetAside(st, OTHER)).toBe(1)
  })
})

describe('assigning historical notes to an evaluation', () => {
  it('refuses to write over an evaluation record this build cannot read', () => {
    const ev = 'e-' + 'b'.repeat(16), key = dayNoteKey(`${S}~${ev}`)
    const st = mem({ [KEY.notes]: GOOD.notes, [key]: '{nope' })
    const set = (k, v) => { st.setItem(k, v); return true }
    const r = copyLegacyLocal(st.getItem, set, S, { notes: [{ id: 'Acct|2026-11-02', evalId: ev }] })
    expect(r.error).toMatch(/cannot be read/)
    expect(st.getItem(key)).toBe('{nope')
  })
})
