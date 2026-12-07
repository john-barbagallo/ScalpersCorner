// V1.6 day notes: the owner's own words per account label + trading day, on this device only. Fail closed on bad data.
import { describe, it, expect } from 'vitest'
import { dayNoteKey, noteId, readDayNotes, dayNotesRecord, withDayNote, lastNoteBefore, NOTE_MAX, NOTES_MAX } from './dayNoteStore.js'

describe('day notes', () => {
  it('one key per signed-in scope; one id per account label + trading day', () => {
    expect(dayNoteKey('abc')).toBe('tc-day-notes-abc')
    expect(dayNoteKey(null)).toBe(null)
    expect(noteId('Sim Eval 1', '2026-05-04')).toBe('Sim Eval 1|2026-05-04')
    expect(noteId('', '2026-05-04')).toBe(null)
    expect(noteId('A', 'May 4')).toBe(null)
  })
  it('round-trips; an empty note removes it; text is capped', () => {
    let n = withDayNote({}, 'Sim Eval 1', '2026-05-04', { plan: 'partly', text: 'Two re-entries after the stop.', atMs: 1000 })
    n = withDayNote(n, 'Sim | Eval', '2026-05-05', { plan: null, text: 'x'.repeat(NOTE_MAX + 50), atMs: 2000 })
    const back = readDayNotes(dayNotesRecord(n))
    expect(back['Sim Eval 1|2026-05-04']).toEqual({ plan: 'partly', text: 'Two re-entries after the stop.', atMs: 1000 })
    expect(back['Sim | Eval|2026-05-05'].text).toHaveLength(NOTE_MAX)
    expect(withDayNote(back, 'Sim Eval 1', '2026-05-04', { plan: null, text: '  ', atMs: 3000 })).not.toHaveProperty(['Sim Eval 1|2026-05-04'])
  })
  it('unreadable or out-of-shape data is dropped, never half-read', () => {
    expect(readDayNotes('not json')).toEqual({})
    expect(readDayNotes(JSON.stringify({ v: 2, notes: {} }))).toEqual({})
    expect(readDayNotes(JSON.stringify({ v: 1, notes: [] }))).toEqual({})
    const raw = JSON.stringify({ v: 1, notes: {
      'A|2026-05-04': { plan: 'maybe', text: 'ok', atMs: 5 }, // unknown answer -> dropped answer, text kept
      'A|bad-day': { text: 'x', atMs: 5 },
      'A|2026-05-05': { text: 'x', atMs: -1 },
      'A|2026-05-06': { text: 42, plan: null, atMs: 5 },
    } })
    expect(readDayNotes(raw)).toEqual({ 'A|2026-05-04': { plan: null, text: 'ok', atMs: 5 } })
  })
  it('keeps the newest NOTES_MAX', () => {
    const many = {}
    for (let i = 0; i < NOTES_MAX + 5; i++) many[`A|2026-01-${String((i % 28) + 1).padStart(2, '0')}`.replace('A', `A${i}`)] = { plan: 'yes', text: '', atMs: i + 1 }
    const back = readDayNotes(dayNotesRecord(many))
    expect(Object.keys(back)).toHaveLength(NOTES_MAX)
    expect(Object.values(back).some((x) => x.atMs <= 5)).toBe(false)
  })
  it('"your last note": the newest trading day before the given one', () => {
    const n = { 'A|2026-05-04': { plan: 'yes', text: 'a', atMs: 1 }, 'B|2026-05-06': { plan: 'no', text: 'b', atMs: 2 }, 'A|2026-05-07': { plan: null, text: 'c', atMs: 3 } }
    expect(lastNoteBefore(n, '2026-05-07')).toMatchObject({ account: 'B', day: '2026-05-06', plan: 'no' })
    expect(lastNoteBefore(n, '2026-05-04')).toBe(null)
    expect(lastNoteBefore({}, '2026-05-07')).toBe(null)
  })
})
