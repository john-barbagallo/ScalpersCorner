import { describe, it, expect } from 'vitest'
import { readOpened, openedLocalIds, openedKey } from './openedCopies.js'
describe('opened cloud copies (review-only histories on a device)', () => {
  it('reads the local ids; anything out of shape is dropped', () => {
    const raw = JSON.stringify({ ['th-' + 'a'.repeat(32)]: { localId: 'h-1', payloadSha256: 'p', revision: 2 }, bad: { localId: 'h-2' }, ['th-' + 'b'.repeat(32)]: { localId: 5 } })
    expect([...openedLocalIds(raw)]).toEqual(['h-1'])
    expect(readOpened('{nope')).toEqual({}); expect(readOpened(null)).toEqual({}); expect(openedKey(null)).toBeNull()
  })
})
