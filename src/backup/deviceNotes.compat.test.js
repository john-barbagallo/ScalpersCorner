// V1.9 backup compatibility: a daily-notes file written by THIS build (with the optional discipline section) must still
// restore its notes and flat answers on a V1.8 build, which knows nothing of the section. Proven against a FROZEN copy
// of the V1.8 production parser (src/test/fixtures/v18DeviceNotesParser.js = 2d484ba). SYNTHETIC data only.
import { describe, it, expect } from 'vitest'
import { prepareV18, parseV18, planV18, applyV18 } from '../test/fixtures/v18DeviceNotesParser.js'
import { prepareDeviceNotes, parseDeviceNotes } from './deviceNotes.js'
import { emptyDiscipline, addCommitment, withReflection, withAssessment } from '../discipline/disciplineStore.js'

const at = (d, h = 21) => Date.parse(`${d}T${String(h).padStart(2, '0')}:00:00Z`)
const NOTES = {
  'Sim Eval 1|2026-06-08': { plan: 'yes', text: 'Synthetic: waited for the open, two clean trades.', atMs: at('2026-06-08') },
  'Sim Eval 1|2026-06-09': { plan: 'no', text: 'Synthetic: gave back the morning after the peak.', atMs: at('2026-06-09') },
  'Sim Eval 2|2026-06-09': { plan: 'partly', text: '', atMs: at('2026-06-09', 22) },
}
const FLAT = { 'flat-v1|Sim Eval 1|ESM6|2026-06-01|2026-06-09|abc': { coverage: true, coverageAtMs: at('2026-06-10'), start: true, startAtMs: at('2026-06-10') } }
const META = { createdAt: '2026-06-10T02:00:00.000Z', commit: 'test' }
const C1 = 'c-' + '1'.repeat(16)
const disc = () => {
  let s = emptyDiscipline()
  s = withReflection(s, 'Sim Eval 1', '2026-06-09', { happened: 'Synthetic: kept trading after the peak.', intended: 'Stop at +$300.', differently: 'Close the platform.', finding: 'giveback', findingTitle: 'Up $400, finished at $120', atMs: at('2026-06-09', 22) })
  s = addCommitment(s, { text: 'Synthetic: stop when my stopping condition is reached.', account: 'Sim Eval 1', target: 'next', fromDay: '2026-06-10', from: { day: '2026-06-09', account: 'Sim Eval 1', finding: 'giveback' } }, at('2026-06-09', 23), C1)
  s = withAssessment(s, { commitmentId: C1, day: '2026-06-10', answer: 'followed', note: 'Closed at 11:40.' }, at('2026-06-10', 21))
  return s
}

describe('a V1.9 daily-notes file on a V1.8 build (frozen 2d484ba parser)', () => {
  const v19 = () => prepareDeviceNotes({ dayNotes: NOTES, flatChecks: FLAT, discipline: disc() }, META)
  it('the file really carries the section', () => {
    const o = JSON.parse(v19().text)
    expect(Object.keys(o.discipline.commitments)).toEqual([C1])
    expect(typeof o.disciplineSha256).toBe('string')
  })
  it('the V1.8 parser accepts it and reads the same notes, flat answers, labels and note counts as this build', () => {
    const { text } = v19()
    const old = parseV18(text), now = parseDeviceNotes(text)
    expect(old.error).toBeUndefined()
    expect(now.error).toBeUndefined()
    expect(old.dayNotes).toEqual(now.dayNotes)
    expect(old.dayNotes).toEqual(NOTES)
    expect(old.flatChecks).toEqual(now.flatChecks)
    expect(old.flatChecks).toEqual(FLAT)
    expect(old.accounts).toEqual(now.accounts)
    expect(old.counts.dayNotes).toBe(now.counts.dayNotes)
    expect(old.counts.flatChecks).toBe(now.counts.flatChecks)
    expect(old.counts).toEqual({ dayNotes: 3, flatChecks: 1 }) // V1.8 counts only what it knows
    expect(old.discipline).toBeUndefined() // and simply does not see the section
    expect(old.createdAt).toBe(META.createdAt)
  })
  it('the V1.8 plan + apply restore the notes and flat answers from it onto a fresh V1.8 device', () => {
    const inc = parseV18(v19().text)
    const p = planV18({ dayNotes: {}, flatChecks: {} }, inc)
    expect(p.add).toEqual(Object.keys(NOTES).sort())
    expect(p.flatAdd).toBe(1); expect(p.differ).toEqual([]); expect(p.overCap).toBe(false)
    expect(applyV18({ dayNotes: {}, flatChecks: {} }, p)).toEqual({ dayNotes: NOTES, flatChecks: FLAT })
  })
  it('a V1.8 device with its own notes: the V1.8 rules still hold (differing kept, new added, nothing removed)', () => {
    const inc = parseV18(v19().text)
    const mine = { 'Sim Eval 1|2026-06-09': { plan: 'partly', text: 'Synthetic: my wording.', atMs: at('2026-06-11') }, 'Sim Eval 1|2026-06-12': { plan: 'yes', text: 'Synthetic: only here.', atMs: at('2026-06-12') } }
    const p = planV18({ dayNotes: mine, flatChecks: {} }, inc)
    expect(p.add).toEqual(['Sim Eval 1|2026-06-08', 'Sim Eval 2|2026-06-09'])
    expect(p.differ.map((d) => d.id)).toEqual(['Sim Eval 1|2026-06-09'])
    const m = applyV18({ dayNotes: mine, flatChecks: {} }, p)
    expect(m.dayNotes['Sim Eval 1|2026-06-09']).toEqual(mine['Sim Eval 1|2026-06-09'])
    expect(m.dayNotes['Sim Eval 1|2026-06-12']).toEqual(mine['Sim Eval 1|2026-06-12'])
    expect(Object.keys(m.dayNotes)).toHaveLength(4)
  })
  it('and the other way: a file the frozen V1.8 build writes is read by this build with no discipline records', () => {
    const v18 = prepareV18({ dayNotes: NOTES, flatChecks: FLAT }, META)
    const r = parseDeviceNotes(v18.text)
    expect(r.error).toBeUndefined()
    expect(r.dayNotes).toEqual(NOTES)
    expect(r.discipline).toEqual(emptyDiscipline())
    expect(r.counts).toEqual({ dayNotes: 3, flatChecks: 1, commitments: 0, reflections: 0, assessments: 0 })
  })
})
