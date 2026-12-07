import { describe, it, expect } from 'vitest'
import { normalizeTag, MAX_TAG_LEN, makeCallEvent, setupTagLabel } from './schema.js'

describe('normalizeTag — free-text tags stay tags', () => {
  it('trims surrounding whitespace', () => {
    expect(normalizeTag('  VAL reject  ')).toBe('VAL reject')
  })
  it('returns empty string for null/undefined/blank (→ uncategorized downstream)', () => {
    expect(normalizeTag(null)).toBe('')
    expect(normalizeTag(undefined)).toBe('')
    expect(normalizeTag('   ')).toBe('')
  })
  it(`caps length at ${MAX_TAG_LEN} so a tag can't become a sentence`, () => {
    const long = 'x'.repeat(MAX_TAG_LEN + 25)
    expect(normalizeTag(long)).toHaveLength(MAX_TAG_LEN)
  })
})

describe('makeCallEvent — free-text setupTag is preserved, no longer coerced to a fixed list', () => {
  const base = { instrument: 'MES', direction: 'long', entry: 5000, stop: 4990, reason: 'test' }
  it('keeps an arbitrary user tag verbatim (trimmed)', () => {
    expect(makeCallEvent({ ...base, setupTag: '  my new setup ' }).setupTag).toBe('my new setup')
  })
  it('allows an empty tag (stored as "") rather than forcing "discretionary"', () => {
    expect(makeCallEvent({ ...base, setupTag: '' }).setupTag).toBe('')
    expect(makeCallEvent({ ...base }).setupTag).toBe('') // omitted entirely
  })
  it('a legacy P-tag value still round-trips and renders its friendly label', () => {
    const ev = makeCallEvent({ ...base, setupTag: 'P1-exhaustion-reversion' })
    expect(ev.setupTag).toBe('P1-exhaustion-reversion')
    expect(setupTagLabel(ev.setupTag)).toMatch(/Exhaustion/)
  })
  it('a free-text tag has no special label — it renders as typed', () => {
    expect(setupTagLabel('VAL reject')).toBe('VAL reject')
  })
})
