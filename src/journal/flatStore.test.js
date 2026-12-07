import { describe, it, expect } from 'vitest'
import { readFlat, flatRecord, flatKey, FLAT_MAX } from './flatStore.js'
import { setLabExecution, getLabExecution } from '../ui/review/labBridge.js'

const K = 'flat-v1|Sim Eval 1|ESM6|1|2|abc'

describe('flat-check answers on this device (V1.4)', () => {
  it('round-trips only ticked, timed facts; an unticked fact is dropped', () => {
    const raw = flatRecord({ [K]: { coverage: true, coverageAtMs: 5, start: false, startAtMs: null, end: true, endAtMs: 7 } })
    expect(readFlat(raw)).toEqual({ [K]: { coverage: true, coverageAtMs: 5, end: true, endAtMs: 7 } })
  })
  it('fails closed on anything out of shape: unreadable, other version, foreign keys, non-boolean or untimed facts', () => {
    expect(readFlat('{nope')).toEqual({})
    expect(readFlat(JSON.stringify({ v: 2, checks: { [K]: { coverage: true, coverageAtMs: 1 } } }))).toEqual({})
    expect(readFlat(JSON.stringify({ v: 1, checks: { 'other|x': { coverage: true, coverageAtMs: 1 } } }))).toEqual({})
    expect(readFlat(JSON.stringify({ v: 1, checks: { [K]: { coverage: 'yes', coverageAtMs: 1, start: true } } }))).toEqual({})
    expect(readFlat(null)).toEqual({})
  })
  it('is keyed by the hashed sign-in scope; no scope = no storage', () => {
    expect(flatKey('abc')).toBe('tc-flat-checks-abc')
    expect(flatKey(null)).toBeNull()
  })
  it(`keeps at most ${FLAT_MAX} answers, newest first`, () => {
    const many = Object.fromEntries(Array.from({ length: FLAT_MAX + 5 }, (_, i) => [`flat-v1|a|${i}`, { coverage: true, coverageAtMs: i + 1 }]))
    const kept = readFlat(flatRecord(many))
    expect(Object.keys(kept)).toHaveLength(FLAT_MAX)
    expect(kept['flat-v1|a|0']).toBeUndefined()
  })
})

describe('labBridge execution channel (V1.4)', () => {
  it('accepts only the Lab\'s shape, and hands out a frozen copy', () => {
    setLabExecution({ v: 'EXEC-1', status: 'ready', accounts: [{ account: 'A', list: [{ grossCents: 1 }] }] })
    const x = getLabExecution()
    expect(Object.isFrozen(x.accounts[0].list[0])).toBe(true)
    setLabExecution({ v: 'other', status: 'ready', accounts: [] })
    expect(getLabExecution()).toBeNull()
    setLabExecution(null)
  })
})
