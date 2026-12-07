// V1.9 discipline record: the owner's reflections, commitments and self-assessments, on this device only, per
// signed-in user. SYNTHETIC only. Fail closed on bad data; history is never rewritten.
import { describe, it, expect } from 'vitest'
import {
  disciplineKey, emptyDiscipline, readDiscipline, disciplineRecord, newCommitmentId, reflectionId, assessmentId,
  withReflection, addCommitment, editCommitment, retireCommitment, withAssessment, removeAssessment,
  COMMITMENT_MAX, REFLECT_MAX, ASSESS_NOTE_MAX, COMMITMENTS_MAX, REFLECTIONS_MAX, ASSESSMENTS_MAX,
} from './disciplineStore.js'

const SCOPE = 'u-' + 'a'.repeat(32)
const C1 = 'c-' + '1'.repeat(16)
const C2 = 'c-' + '2'.repeat(16)
const mk = (over = {}) => ({ text: 'Stop when my stopping condition is reached.', account: 'Sim Eval 1', target: 'next', fromDay: '2026-06-10', from: { day: '2026-06-09', account: 'Sim Eval 1', finding: 'giveback' }, ...over })

describe('discipline store — keys and ids', () => {
  it('one key per valid sign-in scope; nothing for anything else', () => {
    expect(disciplineKey(SCOPE)).toBe(`tc-discipline-${SCOPE}`)
    expect(disciplineKey('preview')).toBe('tc-discipline-preview')
    expect(disciplineKey('x')).toBe(null)
    expect(disciplineKey(null)).toBe(null)
    expect(disciplineKey('u-' + 'a'.repeat(31))).toBe(null)
  })
  it('ids: a commitment id is random hex; reflection and assessment ids are label|day and id|day', () => {
    expect(newCommitmentId(() => 0.123456789)).toMatch(/^c-[0-9a-f]{16}$/)
    expect(reflectionId('Sim Eval 1', '2026-06-09')).toBe('Sim Eval 1|2026-06-09')
    expect(reflectionId('', '2026-06-09')).toBe(null)
    expect(reflectionId('A', 'June 9')).toBe(null)
    expect(assessmentId(C1, '2026-06-10')).toBe(`${C1}|2026-06-10`)
    expect(assessmentId('nope', '2026-06-10')).toBe(null)
  })
})

describe('discipline store — round trip and fail-closed reading', () => {
  it('reflections, commitments and assessments survive a store round trip exactly', () => {
    let s = emptyDiscipline()
    s = withReflection(s, 'Sim Eval 1', '2026-06-09', { happened: 'Kept trading after +$400.', intended: 'Stop at +$300.', differently: 'Close the platform.', finding: 'giveback', findingTitle: 'Up $400, finished at $120', atMs: 1000 })
    s = addCommitment(s, mk(), 2000, C1)
    s = withAssessment(s, { commitmentId: C1, day: '2026-06-10', answer: 'followed', note: 'Closed at 11:40.' }, 3000)
    const back = readDiscipline(disciplineRecord(s))
    expect(back).toEqual(s)
    expect(back.commitments[C1]).toEqual({ id: C1, text: mk().text, account: 'Sim Eval 1', target: 'next', fromDay: '2026-06-10', status: 'completed', createdAtMs: 2000, updatedAtMs: 3000, supersedes: null, from: { day: '2026-06-09', account: 'Sim Eval 1', finding: 'giveback' } })
    expect(back.assessments[`${C1}|2026-06-10`]).toEqual({ commitmentId: C1, day: '2026-06-10', answer: 'followed', note: 'Closed at 11:40.', textSnapshot: mk().text, atMs: 3000 })
  })
  it('an empty state stores and reads as empty; unreadable data reads as empty', () => {
    expect(readDiscipline(disciplineRecord(emptyDiscipline()))).toEqual(emptyDiscipline())
    expect(readDiscipline(null)).toEqual(emptyDiscipline())
    expect(readDiscipline('not json')).toEqual(emptyDiscipline())
    expect(readDiscipline(JSON.stringify({ v: 2, commitments: {}, reflections: {}, assessments: {} }))).toEqual(emptyDiscipline())
    expect(readDiscipline(JSON.stringify({ v: 1, commitments: [], reflections: {}, assessments: {} }))).toEqual(emptyDiscipline())
  })
  it('a bad entry is dropped on its own; a good one beside it is kept; over-long text is dropped, never cut', () => {
    const raw = JSON.stringify({ v: 1,
      commitments: {
        [C1]: { id: C1, text: 'ok', account: null, target: 'ongoing', fromDay: '2026-06-10', status: 'active', createdAtMs: 1, updatedAtMs: 1, supersedes: null, from: null },
        [C2]: { id: C2, text: 'x'.repeat(COMMITMENT_MAX + 1), account: null, target: 'ongoing', fromDay: '2026-06-10', status: 'active', createdAtMs: 1, updatedAtMs: 1, supersedes: null, from: null },
        'c-bad': { id: 'c-bad', text: 'ok', account: null, target: 'ongoing', fromDay: '2026-06-10', status: 'active', createdAtMs: 1, updatedAtMs: 1, supersedes: null, from: null },
        [`c-${'3'.repeat(16)}`]: { id: `c-${'3'.repeat(16)}`, text: 'ok', account: null, target: 'weekly', fromDay: '2026-06-10', status: 'active', createdAtMs: 1, updatedAtMs: 1, supersedes: null, from: null },
      },
      reflections: {
        'Sim Eval 1|2026-06-09': { happened: 'a', intended: '', differently: '', finding: null, findingTitle: null, atMs: 5 },
        'Sim Eval 1|2026-06-10': { happened: '', intended: '', differently: '', finding: null, findingTitle: null, atMs: 5 }, // empty: no reflection
        'Sim Eval 1|bad': { happened: 'a', intended: '', differently: '', finding: null, findingTitle: null, atMs: 5 },
        'Sim Eval 1|2026-06-11': { happened: 'x'.repeat(REFLECT_MAX + 1), intended: '', differently: '', finding: null, findingTitle: null, atMs: 5 },
      },
      assessments: {
        [`${C1}|2026-06-10`]: { commitmentId: C1, day: '2026-06-10', answer: 'na', note: '', textSnapshot: 'ok', atMs: 9 },
        [`${C1}|2026-06-11`]: { commitmentId: C1, day: '2026-06-11', answer: 'maybe', note: '', textSnapshot: 'ok', atMs: 9 },
        [`${C1}|2026-06-12`]: { commitmentId: C2, day: '2026-06-12', answer: 'followed', note: '', textSnapshot: 'ok', atMs: 9 }, // id does not match its content
        [`${C1}|2026-06-13`]: { commitmentId: C1, day: '2026-06-13', answer: 'followed', note: 'n'.repeat(ASSESS_NOTE_MAX + 1), textSnapshot: 'ok', atMs: 9 },
      },
    })
    const s = readDiscipline(raw)
    expect(Object.keys(s.commitments)).toEqual([C1])
    expect(Object.keys(s.reflections)).toEqual(['Sim Eval 1|2026-06-09'])
    expect(Object.keys(s.assessments)).toEqual([`${C1}|2026-06-10`])
  })
  it('caps: the newest are kept', () => {
    let s = emptyDiscipline()
    for (let i = 0; i < REFLECTIONS_MAX + 5; i++) s = withReflection(s, 'A', `${2000 + Math.floor(i / 366)}-01-01`.slice(0, 4) + '-' + String(1 + (i % 12)).padStart(2, '0') + '-' + String(1 + (i % 28)).padStart(2, '0'), { happened: 'h' + i, atMs: i + 1 })
    const back = readDiscipline(disciplineRecord(s))
    expect(Object.keys(back.reflections).length).toBeLessThanOrEqual(REFLECTIONS_MAX)
    expect(Object.keys(s.reflections).length).toBeGreaterThan(0)
    let c = emptyDiscipline()
    for (let i = 0; i < COMMITMENTS_MAX + 3; i++) c = addCommitment(c, mk({ target: 'ongoing' }), i + 1, 'c-' + i.toString(16).padStart(16, '0'))
    const cb = readDiscipline(disciplineRecord(c))
    expect(Object.keys(cb.commitments)).toHaveLength(COMMITMENTS_MAX)
    expect(cb.commitments['c-' + (COMMITMENTS_MAX + 2).toString(16).padStart(16, '0')]).toBeTruthy() // newest kept
    expect(cb.commitments['c-' + (0).toString(16).padStart(16, '0')]).toBeUndefined()
    let a = addCommitment(emptyDiscipline(), mk({ target: 'ongoing' }), 1, C1)
    for (let i = 0; i < ASSESSMENTS_MAX + 2; i++) a = withAssessment(a, { commitmentId: C1, day: `${2001 + Math.floor(i / 336)}-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`, answer: 'followed', note: '' }, i + 1)
    expect(Object.keys(readDiscipline(disciplineRecord(a)).assessments).length).toBeLessThanOrEqual(ASSESSMENTS_MAX)
  })
})

describe('discipline store — editing never rewrites history', () => {
  it('a reflection with no words is removed; one with words is kept and clipped only in the form (store refuses over-long)', () => {
    let s = withReflection(emptyDiscipline(), 'A', '2026-06-09', { happened: 'h', atMs: 1 })
    expect(s.reflections['A|2026-06-09']).toEqual({ happened: 'h', intended: '', differently: '', finding: null, findingTitle: null, atMs: 1 })
    s = withReflection(s, 'A', '2026-06-09', { happened: '  ', intended: '', differently: '', atMs: 2 })
    expect(s.reflections).toEqual({})
    s = withReflection(s, 'A', '2026-06-09', null)
    expect(s.reflections).toEqual({})
  })
  it('an edit the validator refuses (over-long) leaves the stored reflection as it was — never deleted in its place', () => {
    const s = withReflection(emptyDiscipline(), 'A', '2026-06-09', { happened: 'kept', atMs: 1 })
    const t = withReflection(s, 'A', '2026-06-09', { happened: 'x'.repeat(REFLECT_MAX + 1), atMs: 2 })
    expect(t).toBe(s)
    expect(t.reflections['A|2026-06-09'].happened).toBe('kept')
  })
  it('a one-element array never passes a string check (day, finding, id)', () => {
    const s = emptyDiscipline()
    expect(addCommitment(s, mk({ fromDay: ['2026-06-10'] }), 1, C1)).toBe(s)
    expect(addCommitment(s, mk({ from: { day: '2026-06-09', account: null, finding: ['giveback'] } }), 1, C1)).toBe(s)
    expect(assessmentId([C1], '2026-06-10')).toBe(null)
    expect(reflectionId('A', ['2026-06-10'])).toBe(null)
  })
  it('editing a commitment with no assessment changes it in place', () => {
    let s = addCommitment(emptyDiscipline(), mk(), 1, C1)
    s = editCommitment(s, C1, { text: 'Stop at my condition — no exceptions.' }, 2, C2)
    expect(Object.keys(s.commitments)).toEqual([C1])
    expect(s.commitments[C1]).toMatchObject({ text: 'Stop at my condition — no exceptions.', updatedAtMs: 2, status: 'active' })
  })
  it('editing a commitment that has an assessment supersedes it: the old stays with its assessment and wording', () => {
    let s = addCommitment(emptyDiscipline(), mk({ target: 'ongoing' }), 1, C1)
    s = withAssessment(s, { commitmentId: C1, day: '2026-06-10', answer: 'not_followed', note: '' }, 2)
    s = editCommitment(s, C1, { text: 'New wording.' }, 3, C2)
    expect(s.commitments[C1]).toMatchObject({ text: mk().text, status: 'superseded', updatedAtMs: 3 })
    expect(s.commitments[C2]).toMatchObject({ id: C2, text: 'New wording.', status: 'active', supersedes: C1, account: 'Sim Eval 1', target: 'ongoing', fromDay: '2026-06-10', createdAtMs: 3 })
    expect(s.assessments[`${C1}|2026-06-10`]).toMatchObject({ commitmentId: C1, textSnapshot: mk().text, answer: 'not_followed' })
    expect(Object.keys(s.assessments)).toHaveLength(1)
  })
  it('an edit of only the scope or target (same wording) with an assessment still supersedes; an unknown id is a no-op', () => {
    let s = addCommitment(emptyDiscipline(), mk({ target: 'ongoing' }), 1, C1)
    s = withAssessment(s, { commitmentId: C1, day: '2026-06-10', answer: 'followed', note: '' }, 2)
    const t = editCommitment(s, C1, { account: null }, 3, C2)
    expect(t.commitments[C1].status).toBe('superseded')
    expect(t.commitments[C2]).toMatchObject({ account: null, text: mk().text })
    expect(editCommitment(s, 'c-' + 'f'.repeat(16), { text: 'x' }, 3, C2)).toBe(s)
  })
  it('retiring keeps the commitment and its assessments; a retired or superseded one cannot be edited', () => {
    let s = addCommitment(emptyDiscipline(), mk({ target: 'ongoing' }), 1, C1)
    s = withAssessment(s, { commitmentId: C1, day: '2026-06-10', answer: 'na', note: '' }, 2)
    s = retireCommitment(s, C1, 3)
    expect(s.commitments[C1]).toMatchObject({ status: 'retired', updatedAtMs: 3 })
    expect(Object.keys(s.assessments)).toHaveLength(1)
    expect(editCommitment(s, C1, { text: 'x' }, 4, C2)).toBe(s)
  })
  it('an assessment stores the wording as it was; answering again the same day replaces that answer only', () => {
    let s = addCommitment(emptyDiscipline(), mk({ target: 'ongoing' }), 1, C1)
    s = withAssessment(s, { commitmentId: C1, day: '2026-06-10', answer: 'followed', note: 'a' }, 2)
    s = withAssessment(s, { commitmentId: C1, day: '2026-06-10', answer: 'not_followed', note: 'b' }, 3)
    expect(s.assessments[`${C1}|2026-06-10`]).toEqual({ commitmentId: C1, day: '2026-06-10', answer: 'not_followed', note: 'b', textSnapshot: mk().text, atMs: 3 })
    expect(s.commitments[C1].status).toBe('active') // ongoing stays active
    expect(withAssessment(s, { commitmentId: C2, day: '2026-06-10', answer: 'followed', note: '' }, 4)).toBe(s) // unknown commitment: no-op
    expect(withAssessment(s, { commitmentId: C1, day: '2026-06-11', answer: 'later', note: '' }, 4)).toBe(s) // bad answer: no-op
    expect(removeAssessment(s, `${C1}|2026-06-10`).assessments).toEqual({})
  })
  it('assessing a next-session commitment completes it (an owner action, not a verdict)', () => {
    let s = addCommitment(emptyDiscipline(), mk(), 1, C1)
    s = withAssessment(s, { commitmentId: C1, day: '2026-06-10', answer: 'na', note: '' }, 2)
    expect(s.commitments[C1].status).toBe('completed')
  })
  it('addCommitment refuses an empty or over-long wording, a bad target or day', () => {
    const s = emptyDiscipline()
    expect(addCommitment(s, mk({ text: '   ' }), 1, C1)).toBe(s)
    expect(addCommitment(s, mk({ text: 'x'.repeat(COMMITMENT_MAX + 1) }), 1, C1)).toBe(s)
    expect(addCommitment(s, mk({ target: 'soon' }), 1, C1)).toBe(s)
    expect(addCommitment(s, mk({ fromDay: 'tomorrow' }), 1, C1)).toBe(s)
    expect(addCommitment(s, mk({ account: '' }), 1, C1)).toBe(s)
    expect(Object.keys(addCommitment(s, mk({ account: null, from: null }), 1, C1).commitments)).toEqual([C1])
  })
})
