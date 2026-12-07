// SC-R2 — a conflict says WHAT changed on both devices, in the trader's units (seen in the SC-R2 browser journey: "333" / "444").
import { describe, it, expect } from 'vitest'
import { conflictText } from './conflictText.js'

describe('what a conflict shows', () => {
  it('a day fee: the day and dollars, a removed fee said as removed', () => {
    expect(conflictText({ kind: 'external.dayFeesCents', key: '2026-03-03', mine: '333', theirs: '444' })).toEqual({ what: 'Fees for 2026-03-03', mine: '$3.33', theirs: '$4.44' })
    expect(conflictText({ kind: 'external.dayFeesCents', key: '2026-03-03', mine: null, theirs: '5' }).mine).toBe('(removed)')
  })
  it('a trade note: its text', () => {
    expect(conflictText({ kind: 'decisions.tripNotes', key: 'k', mine: JSON.stringify({ note: 'held too long' }), theirs: JSON.stringify({ note: 'fine' }) })).toEqual({ what: 'Note on a trade', mine: 'held too long', theirs: 'fine' })
  })
  it('an export-boundary answer: Yes, No or Not sure', () => {
    const v = (x) => JSON.stringify({ checkKey: 'flat-v1|Eval A|ES|2026-03-02..2026-03-06|abc', verifiedBy: 'owner', yes: null, other: null, ...x })
    expect(conflictText({ kind: 'x.boundary', key: 'h', mine: v({ yes: { coverage: true } }), theirs: v({ other: { coverage: 'unsure' } }) })).toEqual({ what: 'Was flat at the export boundary (Eval A, 2026-03-02..2026-03-06)', mine: 'Yes', theirs: 'Not sure' })
  })
  it('anything else: its kind, and the value cut short', () => {
    const t = conflictText({ kind: 'decisions.ideas', key: 'i1', mine: JSON.stringify({ name: 'x'.repeat(400) }), theirs: '"b"' })
    expect(t.what).toBe('Idea'); expect(t.mine.length).toBeLessThanOrEqual(200); expect(t.theirs).toBe('b')
  })
  it('an unreadable value never throws', () => {
    expect(conflictText({ kind: 'external.dayFeesCents', key: 'd', mine: '{', theirs: 'null' })).toMatchObject({ mine: '{', theirs: '(removed)' })
  })
})
