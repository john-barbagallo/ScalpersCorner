import { describe, it, expect } from 'vitest'
import { confirmIdea, mergeIntoIdea, splitIdea, markIndependent, dissolveIdea, annotateIdea, annotateTrip, suggestIdeas, orphanedIdeas, ideaOfTrip } from './ideas.js'
import { deriveLab } from './index.js'
import { syntheticState } from '../test/fixtures/review/fixtures.js'

const d0 = syntheticState()
const lab = deriveLab(d0)
const T = lab.tripsByKey
const key = (firstFill) => lab.trips.find((t) => t.legs[0].id === firstFill).tripKey
const [k104, k106, k108, k101] = ['900000000104', '900000000106', '900000000108', '900000000101'].map(key)
const kShort = key('900000000111')
const D = d0.decisions

describe('suggestions — proposals only', () => {
  it('suggests the three consecutive longs (re-entries within 30 min), the Sunday shorts, and the tied pair', () => {
    expect(lab.suggestions.map((s) => s.tripKeys.length)).toEqual([3, 2, 2])
    expect(lab.suggestions[0].tripKeys).toEqual([k104, k106, k108])
    expect(lab.suggestions[0].gapsMin).toEqual([2.5, 8])
  })
  it('never chains across the trading-day roll (Mon-evening trade vs Tue-morning re-entry)', () => {
    expect(lab.suggestions.some((s) => s.tripKeys.includes(k101))).toBe(false)
  })
  it('trades already in a confirmed idea are not suggested again', () => {
    const { decisions } = confirmIdea(D, [k104, k106, k108], T)
    expect(suggestIdeas(lab.trips, decisions).some((s) => s.tripKeys.includes(k104))).toBe(false)
  })
  it('a smaller gap limit suggests less', () => {
    expect(suggestIdeas(lab.trips, D, 5).find((s) => s.tripKeys[0] === k104).tripKeys).toEqual([k104, k106])
  })
})

describe('confirm / merge / split / independent / dissolve', () => {
  it('confirm orders attempts chronologically and numbers ideas', () => {
    const { decisions, error } = confirmIdea(D, [k108, k104, k106], T)
    expect(error).toBeNull()
    expect(decisions.ideas.I1.tripKeys).toEqual([k104, k106, k108])
    expect(decisions.nextIdeaNo).toBe(2)
  })
  it('refuses mixed direction, unknown trades and double membership', () => {
    expect(confirmIdea(D, [k104, kShort], T).error).toMatch(/one direction/)
    expect(confirmIdea(D, ['nope'], T).error).toMatch(/not in the imported data/)
    const { decisions } = confirmIdea(D, [k104, k106], T)
    expect(confirmIdea(decisions, [k106, k108], T).error).toMatch(/already belongs/)
  })
  it('merge pulls in whole ideas and keeps the text the owner wrote', () => {
    let { decisions } = confirmIdea(D, [k104, k106], T)
    decisions = annotateIdea(decisions, 'I1', { note: 'first two', setupTag: 'PDH' }).decisions
    const m = mergeIntoIdea(decisions, [k106, k108], T)
    expect(m.error).toBeNull()
    const ideas = Object.values(m.decisions.ideas)
    expect(ideas).toHaveLength(1)
    expect(ideas[0]).toMatchObject({ id: 'I2', tripKeys: [k104, k106, k108], note: 'first two', setupTag: 'PDH' })
  })
  it('split before attempt n', () => {
    const { decisions } = confirmIdea(D, [k104, k106, k108], T)
    const s = splitIdea(decisions, 'I1', 2)
    expect(s.decisions.ideas.I1.tripKeys).toEqual([k104, k106])
    expect(s.decisions.ideas.I2.tripKeys).toEqual([k108])
    expect(splitIdea(decisions, 'I1', 0).error).toBeTruthy()
    expect(splitIdea(decisions, 'I1', 3).error).toBeTruthy()
  })
  it('mark independent removes the trade from its idea and gives it its own', () => {
    const { decisions } = confirmIdea(D, [k104, k106, k108], T)
    const r = markIndependent(decisions, k106, T).decisions
    expect(r.ideas.I1.tripKeys).toEqual([k104, k108])
    expect(ideaOfTrip(r, k106).tripKeys).toEqual([k106])
    expect(markIndependent(r, k106, T).decisions).toBe(r) // already independent
  })
  it('dissolve returns trades to unreviewed but keeps their notes', () => {
    let { decisions } = confirmIdea(D, [k104, k106], T)
    decisions = annotateTrip(decisions, k104, { entryReason: 'break of IB high' }).decisions
    const r = dissolveIdea(decisions, 'I1').decisions
    expect(r.ideas).toEqual({})
    expect(r.tripNotes[k104].entryReason).toBe('break of IB high')
  })
})

describe('annotations — user-entered only, validated', () => {
  it('trip notes: tri-states, text cap, planned stop must be a positive price', () => {
    const r = annotateTrip(D, k104, { waitedForConfirmation: 'no', stopMoved: 'maybe', plannedStop: '5008', entryReason: 'x'.repeat(600) })
    expect(r.decisions.tripNotes[k104]).toMatchObject({ waitedForConfirmation: 'no', stopMoved: null, plannedStop: 5008 })
    expect(r.decisions.tripNotes[k104].entryReason).toHaveLength(500)
    expect(annotateTrip(D, k104, { plannedStop: '-1' }).error).toMatch(/positive/)
    expect(annotateTrip(D, k104, { plannedStop: '' }).decisions.tripNotes[k104].plannedStop).toBeNull()
  })
  it('only whitelisted idea fields are written', () => {
    const { decisions } = confirmIdea(D, [k104], T)
    const r = annotateIdea(decisions, 'I1', { thesis: 'long to PDH', tripKeys: [] }).decisions
    expect(r.ideas.I1).toMatchObject({ thesis: 'long to PDH', tripKeys: [k104] })
  })
  it('ideas referencing trades that are not imported are reported as orphans, not deleted', () => {
    const decisions = { ...D, ideas: { I1: { id: 'I1', tripKeys: ['Eval A|ESH6|1|2'], note: '', setupTag: '', thesis: '', intendedTarget: '', referenceLevel: '' } }, nextIdeaNo: 2 }
    expect(orphanedIdeas(decisions, T).map((i) => i.id)).toEqual(['I1'])
  })
})

describe('ideas loaded from a package that mix directions', () => {
  it('are reported and left out of idea analytics', async () => {
    const { inconsistentIdeas } = await import('./ideas.js')
    const { confirmedIdeaStats } = await import('./analytics.js')
    const decisions = { ...D, ideas: { I1: { id: 'I1', tripKeys: [k104, kShort], note: '', setupTag: '', thesis: '', intendedTarget: '', referenceLevel: '' } }, nextIdeaNo: 2 }
    expect(inconsistentIdeas(decisions, T).map((i) => i.id)).toEqual(['I1'])
    expect(confirmedIdeaStats(decisions, lab.trips)).toEqual([])
  })
})
