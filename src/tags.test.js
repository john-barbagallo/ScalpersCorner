import { describe, it, expect } from 'vitest'
import { priorTags } from './tags.js'

describe('priorTags — autocomplete pool for the free-text tag input', () => {
  it('collects distinct tags across journal (setupTag) + shadow tags, sorted case-insensitively', () => {
    const journal = [{ setupTag: 'VWAP reclaim' }, { setupTag: 'VAL reject' }]
    const shadow = ['discretionary', 'VAL reject'] // dup with journal
    expect(priorTags(journal, shadow)).toEqual(['discretionary', 'VAL reject', 'VWAP reclaim'])
  })

  it('trims whitespace and drops empty/blank tags (nothing to suggest)', () => {
    const journal = [{ setupTag: '  gap fill  ' }, { setupTag: '' }, { setupTag: '   ' }, {}]
    expect(priorTags(journal, [null, undefined, ''])).toEqual(['gap fill'])
  })

  it('dedupes tags that are identical after trimming', () => {
    expect(priorTags([{ setupTag: 'fade' }, { setupTag: 'fade ' }], [' fade'])).toEqual(['fade'])
  })

  it('tolerates empty / missing input', () => {
    expect(priorTags()).toEqual([])
    expect(priorTags([], [])).toEqual([])
  })
})
