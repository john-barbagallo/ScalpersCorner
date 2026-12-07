// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { restoreCheck, shortId } from './restoreIdentity.js'

const ID = (c) => 'th-' + c.repeat(32)
const cur = { archiveId: ID('a'), revision: 5, payloadSha256: 'p5' }
const file = (o) => ({ archiveId: ID('a'), revision: 5, payloadSha256: 'p5', ...o })
const rel = (o, x = {}) => restoreCheck({ current: cur, file: file(o), hasWork: true, unsaved: false, ...x }).relation

describe('restore identity check', () => {
  it('names what the file is relative to the history it would replace', () => {
    expect(rel({})).toBe('same')
    expect(rel({}, { unsaved: true })).toBe('same-unsaved')
    expect(rel({ revision: 7, payloadSha256: 'p7' })).toBe('newer')
    expect(rel({ revision: 3, payloadSha256: 'p3' })).toBe('older')
    expect(rel({ payloadSha256: 'other' })).toBe('diverged')
    expect(rel({ archiveId: ID('b') })).toBe('different')
    expect(restoreCheck({ current: { archiveId: null }, file: file({}), hasWork: true }).relation).toBe('unidentified')
    expect(restoreCheck({ current: { archiveId: null }, file: file({}), hasWork: false }).relation).toBe('empty')
  })

  it('is quiet only for an empty, never-saved history with no match elsewhere; matches and unreadable ones always ask', () => {
    const empty = { current: { archiveId: null }, file: file({}), hasWork: false }
    expect(restoreCheck(empty).quiet).toBe(true)
    const kept = restoreCheck({ ...empty, others: [{ id: 'h-1', label: 'Eval 2', status: 'archived', archiveId: ID('a'), payloadSha256: 'p5', revision: 5 }] })
    expect(kept.quiet).toBe(false)
    expect(kept.alsoIn).toEqual([{ id: 'h-1', label: 'Eval 2', status: 'archived', sameContent: true }])
    const other = restoreCheck({ ...empty, others: [{ id: 'h-1', label: 'Eval 2', status: 'archived', archiveId: ID('a'), payloadSha256: 'pX', revision: 2 }] })
    expect(other.alsoIn[0].sameContent).toBe(false)
    const unreadable = restoreCheck({ ...empty, others: [{ id: 'h-2', label: 'Eval 1', status: 'archived', unchecked: true }] })
    expect(unreadable.quiet).toBe(false)
    expect(unreadable.unchecked).toEqual([{ id: 'h-2', label: 'Eval 1', status: 'archived' }])
    expect(restoreCheck({ ...empty, others: [{ id: 'h-3', label: 'x', status: 'archived', empty: true }, { id: 'h-4', label: 'y', status: 'archived', archiveId: ID('c'), payloadSha256: 'q' }] }).quiet).toBe(true)
  })

  it('short ids never print the whole identity', () => {
    expect(shortId(ID('a'))).toBe('th-aaaa…aaaa')
    expect(shortId('junk')).toBe('—')
  })
})
