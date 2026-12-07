import { describe, it, expect } from 'vitest'
import { bucketForVix } from './vix.js'
import config from '../engine/config.js'

// F0 — the VIX->bucket mapping is the only pure piece of the feed. It must match the
// FROZEN config cutoffs exactly (single source of truth), including the boundaries.
const { lowBelow, normalUpTo } = config.vixCutoffs // default 15 / 22

describe('bucketForVix — matches the frozen config cutoffs', () => {
  it('below lowBelow -> LOW', () => {
    expect(bucketForVix(lowBelow - 0.01)).toBe('LOW')
    expect(bucketForVix(0)).toBe('LOW')
  })
  it('at lowBelow -> NORMAL (inclusive lower edge of NORMAL)', () => {
    expect(bucketForVix(lowBelow)).toBe('NORMAL')
  })
  it('through normalUpTo -> NORMAL (inclusive upper edge)', () => {
    expect(bucketForVix(normalUpTo)).toBe('NORMAL')
    expect(bucketForVix((lowBelow + normalUpTo) / 2)).toBe('NORMAL')
  })
  it('above normalUpTo -> HIGH', () => {
    expect(bucketForVix(normalUpTo + 0.01)).toBe('HIGH')
    expect(bucketForVix(80)).toBe('HIGH')
  })
  it('non-numeric -> null (caller falls back to manual, never crashes)', () => {
    expect(bucketForVix(undefined)).toBeNull()
    expect(bucketForVix(NaN)).toBeNull()
    expect(bucketForVix('abc')).toBeNull()
  })
  it('numeric string is accepted (JSON-safe)', () => {
    expect(bucketForVix('16.45')).toBe('NORMAL')
  })
})
