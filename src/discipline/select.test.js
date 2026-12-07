// V1.9 discipline selectors: which commitment applies, which ONE session is waiting for an answer, the history rows and
// the self-reported counts. SYNTHETIC only. Calendar: 2026-06-19 (Fri) is a market holiday; 2026-07-03 (Fri) too.
import { describe, it, expect } from 'vitest'
import { emptyDiscipline, addCommitment, withAssessment, editCommitment } from './disciplineStore.js'
import { fromDayFor, previousTradingDay, activeCommitments, activeCommitmentFor, dueAssessment, assessableDays, assessmentRows, adherence } from './select.js'

const C = (n) => `c-${String(n).repeat(16)}`
const base = { text: 'Stop when my stopping condition is reached.', account: 'Sim Eval 1', target: 'ongoing', fromDay: '2026-06-10' }

describe('which session a commitment is for', () => {
  it('made after the window (or on a closed day): the next trading day; made before: this trade date', () => {
    expect(fromDayFor({ tradeDate: '2026-06-09', sessionOver: false })).toBe('2026-06-09')
    expect(fromDayFor({ tradeDate: '2026-06-09', sessionOver: true })).toBe('2026-06-10')
    expect(fromDayFor({ tradeDate: '2026-06-18', sessionOver: true })).toBe('2026-06-22') // Juneteenth, then the weekend
    expect(fromDayFor({ tradeDate: '2026-07-02', sessionOver: true })).toBe('2026-07-06')
    expect(fromDayFor({ tradeDate: '2026-06-13', sessionOver: true })).toBe('2026-06-15') // Saturday
    expect(fromDayFor({ tradeDate: '2028-01-07', sessionOver: true })).toBe('2028-01-10') // beyond the calendar: weekdays
    expect(fromDayFor({ tradeDate: '2026-06-19', sessionOver: false })).toBe('2026-06-22') // after the roll into a holiday: its window never comes
    expect(fromDayFor({ tradeDate: '2026-06-13', sessionOver: false })).toBe('2026-06-15')
  })
  it('the previous trading day skips weekends and holidays; beyond the calendar it skips weekends only', () => {
    expect(previousTradingDay('2026-06-22')).toBe('2026-06-18')
    expect(previousTradingDay('2026-06-10')).toBe('2026-06-09')
    expect(previousTradingDay('2026-06-15')).toBe('2026-06-12')
    expect(previousTradingDay('2028-01-10')).toBe('2028-01-07')
    expect(previousTradingDay('nope')).toBe(null)
  })
})

describe('which commitment applies', () => {
  const s0 = addCommitment(addCommitment(emptyDiscipline(), base, 1, C(1)), { ...base, account: null, text: 'All accounts: wait for my setup.' }, 2, C(2))
  it('an account-specific one beats an all-accounts one; newer beats older; retired ones never show', () => {
    expect(activeCommitmentFor(s0, { account: 'Sim Eval 1', day: '2026-06-10' }).id).toBe(C(1))
    expect(activeCommitmentFor(s0, { account: 'Sim Eval 2', day: '2026-06-10' }).id).toBe(C(2))
    expect(activeCommitments(s0, null).map((c) => c.id)).toEqual([C(1), C(2)])
    expect(activeCommitments(s0, 'Sim Eval 2').map((c) => c.id)).toEqual([C(2)])
    const s1 = addCommitment(s0, { ...base, text: 'Newer for Sim Eval 1.' }, 3, C(3))
    expect(activeCommitmentFor(s1, { account: 'Sim Eval 1', day: '2026-06-10' }).id).toBe(C(3))
  })
  it('a next-session commitment applies to its day only; an ongoing one from its day on', () => {
    const s = addCommitment(emptyDiscipline(), { ...base, target: 'next' }, 1, C(1))
    expect(activeCommitmentFor(s, { account: 'Sim Eval 1', day: '2026-06-10' }).id).toBe(C(1))
    expect(activeCommitmentFor(s, { account: 'Sim Eval 1', day: '2026-06-11' })).toBe(null)
    expect(activeCommitmentFor(s, { account: 'Sim Eval 1', day: '2026-06-09' })).toBe(null)
    const o = addCommitment(emptyDiscipline(), base, 1, C(1))
    expect(activeCommitmentFor(o, { account: 'Sim Eval 1', day: '2026-06-25' }).id).toBe(C(1))
    expect(activeCommitmentFor(o, { account: 'Sim Eval 1', day: '2026-06-09' })).toBe(null)
  })
})

describe('the ONE session waiting for an answer', () => {
  it('nothing before the commitment applies; today only once the session is over; then the most recent session', () => {
    const s = addCommitment(emptyDiscipline(), base, 1, C(1))
    expect(dueAssessment(s, { tradeDate: '2026-06-09', sessionOver: true })).toBe(null)
    expect(dueAssessment(s, { tradeDate: '2026-06-10', sessionOver: false })).toBe(null)
    expect(dueAssessment(s, { tradeDate: '2026-06-10', sessionOver: true })).toMatchObject({ commitment: { id: C(1) }, day: '2026-06-10', isToday: true })
    expect(dueAssessment(s, { tradeDate: '2026-06-11', sessionOver: false })).toMatchObject({ day: '2026-06-10', isToday: false })
    // a weekend: the most recent session is Friday
    expect(dueAssessment(s, { tradeDate: '2026-06-13', sessionOver: true })).toMatchObject({ day: '2026-06-12' })
    // the Monday after Juneteenth, before its window: Thursday
    expect(dueAssessment(s, { tradeDate: '2026-06-22', sessionOver: false })).toMatchObject({ day: '2026-06-18' })
  })
  it('never a backlog: with many sessions unanswered, only the most recent is asked; answered, nothing is', () => {
    let s = addCommitment(emptyDiscipline(), base, 1, C(1))
    expect(dueAssessment(s, { tradeDate: '2026-06-30', sessionOver: true })).toMatchObject({ day: '2026-06-30' })
    s = withAssessment(s, { commitmentId: C(1), day: '2026-06-30', answer: 'na', note: '' }, 5)
    expect(dueAssessment(s, { tradeDate: '2026-06-30', sessionOver: true })).toBe(null)
    expect(dueAssessment(s, { tradeDate: '2026-07-01', sessionOver: false })).toBe(null)
  })
  it('a next-session commitment is asked for its day only, until answered (completed) — even weeks later', () => {
    let s = addCommitment(emptyDiscipline(), { ...base, target: 'next' }, 1, C(1))
    expect(dueAssessment(s, { tradeDate: '2026-06-25', sessionOver: false })).toMatchObject({ day: '2026-06-10', isToday: false })
    s = withAssessment(s, { commitmentId: C(1), day: '2026-06-10', answer: 'followed', note: '' }, 5)
    expect(dueAssessment(s, { tradeDate: '2026-06-25', sessionOver: false })).toBe(null)
  })
  it('editing an answered commitment never re-asks that session under the new wording, and never yields two answers', () => {
    let s = addCommitment(emptyDiscipline(), base, 1, C(1))
    s = withAssessment(s, { commitmentId: C(1), day: '2026-06-10', answer: 'not_followed', note: '' }, 2)
    s = editCommitment(s, C(1), { text: 'New wording.' }, 3, C(2))
    expect(dueAssessment(s, { tradeDate: '2026-06-10', sessionOver: true })).toBe(null)
    expect(dueAssessment(s, { tradeDate: '2026-06-11', sessionOver: true })).toMatchObject({ commitment: { id: C(2) }, day: '2026-06-11' })
    expect(assessableDays(s, s.commitments[C(2)], { tradeDate: '2026-06-11', sessionOver: true })).toEqual([{ day: '2026-06-11', assessed: false }, { day: '2026-06-10', assessed: true }])
    expect(assessmentRows(s)).toHaveLength(1)
  })
  it('scoped by account label when asked; the more recent due day wins across commitments, then the specific one', () => {
    let s = addCommitment(emptyDiscipline(), { ...base, target: 'next', fromDay: '2026-06-10' }, 1, C(1))
    s = addCommitment(s, { ...base, account: null, target: 'ongoing', fromDay: '2026-06-11' }, 2, C(2))
    expect(dueAssessment(s, { tradeDate: '2026-06-12', sessionOver: false })).toMatchObject({ commitment: { id: C(2) }, day: '2026-06-11' })
    expect(dueAssessment(s, { tradeDate: '2026-06-12', sessionOver: false, account: 'Sim Eval 2' })).toMatchObject({ commitment: { id: C(2) } })
    s = withAssessment(s, { commitmentId: C(2), day: '2026-06-11', answer: 'followed', note: '' }, 3)
    expect(dueAssessment(s, { tradeDate: '2026-06-12', sessionOver: false })).toMatchObject({ commitment: { id: C(1) }, day: '2026-06-10' })
    expect(dueAssessment(s, { tradeDate: '2026-06-12', sessionOver: false, account: 'Sim Eval 2' })).toBe(null)
  })
  it('the earlier sessions stay assessable by choice (newest first, answered ones marked), capped', () => {
    let s = addCommitment(emptyDiscipline(), base, 1, C(1))
    s = withAssessment(s, { commitmentId: C(1), day: '2026-06-11', answer: 'followed', note: '' }, 3)
    const days = assessableDays(s, s.commitments[C(1)], { tradeDate: '2026-06-16', sessionOver: false })
    expect(days).toEqual([{ day: '2026-06-15', assessed: false }, { day: '2026-06-12', assessed: false }, { day: '2026-06-11', assessed: true }, { day: '2026-06-10', assessed: false }])
    const n = addCommitment(emptyDiscipline(), { ...base, target: 'next' }, 1, C(1))
    expect(assessableDays(n, n.commitments[C(1)], { tradeDate: '2026-06-16', sessionOver: false })).toEqual([{ day: '2026-06-10', assessed: false }])
    expect(assessableDays(n, n.commitments[C(1)], { tradeDate: '2026-06-10', sessionOver: false })).toEqual([])
    expect(assessableDays(s, s.commitments[C(1)], { tradeDate: '2026-12-31', sessionOver: true, limit: 5 })).toHaveLength(5)
  })
})

describe('history and counts — self-reported, never a verdict', () => {
  let s = addCommitment(emptyDiscipline(), base, 1, C(1))
  const days = ['2026-05-04', '2026-05-05', '2026-05-06', '2026-06-01', '2026-06-02', '2026-06-03', '2026-06-04', '2026-07-01', '2026-07-02', '2026-07-06', '2026-07-07']
  const answers = ['followed', 'not_followed', 'na', 'followed', 'followed', 'not_followed', 'followed', 'followed', 'na', 'followed', 'not_followed']
  days.forEach((d, i) => { s = withAssessment(s, { commitmentId: C(1), day: d, answer: answers[i], note: i === 0 ? 'first' : '' }, 10 + i) })
  it('rows newest day first with the wording as it was', () => {
    const rows = assessmentRows(s)
    expect(rows.map((r) => r.day)).toEqual([...days].reverse())
    expect(rows[rows.length - 1]).toMatchObject({ id: `${C(1)}|2026-05-04`, answer: 'followed', note: 'first', text: base.text, commitmentId: C(1), account: 'Sim Eval 1', status: 'active' })
  })
  it('counts always; a share only from 10 assessed (n/a never in the denominator); months as counts', () => {
    const a = adherence(assessmentRows(s))
    expect(a).toMatchObject({ n: 11, followed: 6, notFollowed: 3, na: 2, assessed: 9, share: null })
    expect(a.byMonth).toEqual([
      { month: '2026-07', followed: 2, notFollowed: 1, na: 1 },
      { month: '2026-06', followed: 3, notFollowed: 1, na: 0 },
      { month: '2026-05', followed: 1, notFollowed: 1, na: 1 },
    ])
    const t = withAssessment(s, { commitmentId: C(1), day: '2026-07-08', answer: 'followed', note: '' }, 99)
    expect(adherence(assessmentRows(t))).toMatchObject({ n: 12, assessed: 10, share: { followed: 7, assessed: 10 } })
    expect(adherence([])).toEqual({ n: 0, followed: 0, notFollowed: 0, na: 0, assessed: 0, share: null, byMonth: [] })
  })
})
