import { describe, it, expect } from 'vitest'
import { disciplineSummary } from './discipline.js'
import { emptyDiscipline, addCommitment, withAssessment } from '../discipline/disciplineStore.js'
import { SHARE_MIN_ASSESSED } from '../discipline/select.js'

const NOW = Date.parse('2026-06-09T20:00:00Z')
function state() {
  let s = emptyDiscipline()
  s = addCommitment(s, { text: 'One trade at a time', account: 'Sim Eval 1', target: 'ongoing', fromDay: '2026-05-01' }, NOW, 'c-aaaaaaaaaaaaaaaa')
  s = addCommitment(s, { text: 'No entries before 10:00', account: null, target: 'ongoing', fromDay: '2026-05-01' }, NOW, 'c-bbbbbbbbbbbbbbbb')
  const answers = [['2026-05-04', 'followed'], ['2026-05-05', 'not_followed'], ['2026-05-06', 'na'], ['2026-06-01', 'followed'], ['2026-06-02', 'followed'], ['2026-06-03', 'not_followed']]
  for (const [day, answer] of answers) s = withAssessment(s, { commitmentId: 'c-aaaaaaaaaaaaaaaa', day, answer, note: '' }, NOW)
  s = withAssessment(s, { commitmentId: 'c-bbbbbbbbbbbbbbbb', day: '2026-06-08', answer: 'followed', note: '' }, NOW)
  return s
}

describe('V2.0 Dashboard — discipline card (self-reported; reuses the V1.9 selectors; never reads P&L)', () => {
  it('counts the answers of the range for the label, including commitments made for all labels', () => {
    const d = disciplineSummary(state(), { from: '2026-06-01', to: '2026-06-30' }, 'Sim Eval 1')
    expect(d.counts).toMatchObject({ n: 4, followed: 3, notFollowed: 1, na: 0, assessed: 4, share: null })
    expect(d.months).toEqual([{ month: '2026-06', followed: 3, notFollowed: 1, na: 0, n: 4 }])
    expect(d.rows.map((r) => r.day)).toEqual(['2026-06-08', '2026-06-03', '2026-06-02', '2026-06-01'])
    expect(d.shareMin).toBe(SHARE_MIN_ASSESSED)
  })
  it('another label sees only the all-labels commitment\'s answers; no label sees everything', () => {
    expect(disciplineSummary(state(), { from: '2026-05-01', to: '2026-06-30' }, 'Sim Eval 2').counts.n).toBe(1)
    expect(disciplineSummary(state(), { from: '2026-05-01', to: '2026-06-30' }, null).counts.n).toBe(7)
  })
  it('the range cuts by trade date; an empty range or no record is an empty summary, not zeros pretending', () => {
    const may = disciplineSummary(state(), { from: '2026-05-01', to: '2026-05-31' }, 'Sim Eval 1')
    expect(may.counts).toMatchObject({ n: 3, followed: 1, notFollowed: 1, na: 1, assessed: 2 })
    expect(disciplineSummary(state(), { from: null, to: null }, 'Sim Eval 1').empty).toBe(true)
    expect(disciplineSummary(emptyDiscipline(), { from: '2026-05-01', to: '2026-06-30' }, 'Sim Eval 1').empty).toBe(true)
    expect(disciplineSummary(null, { from: '2026-05-01', to: '2026-06-30' }, 'Sim Eval 1').empty).toBe(true)
  })
  it('carries no money: a summary row has the answer and the words, never a gross figure', () => {
    const d = disciplineSummary(state(), { from: '2026-05-01', to: '2026-06-30' }, 'Sim Eval 1')
    for (const r of d.rows) expect(Object.keys(r).some((k) => /cents|gross|pnl/i.test(k))).toBe(false)
  })
})
