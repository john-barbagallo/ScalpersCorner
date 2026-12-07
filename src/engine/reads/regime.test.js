import { describe, it, expect } from 'vitest'
import { makeEma, emaSeries, regimeOf, regimeAlign, regimeSym } from './regime.js'

// drive the three EMAs bar-by-bar and return the regime at each close
function driveRegime(closes) {
  const e20 = makeEma(20)
  const e50 = makeEma(50)
  const e100 = makeEma(100)
  return closes.map((c) => {
    const a = e20(c)
    const b = e50(c)
    const d = e100(c)
    return { close: c, ...regimeOf(a, b, d, c) }
  })
}

describe('EMA seeding (SMA-seed)', () => {
  it('is unseeded until `period` closes, then seeds with the SMA of the first `period`', () => {
    const closes = Array.from({ length: 25 }, (_, i) => 10 + i) // 10..34
    const s = emaSeries(closes, 20)
    expect(s[18].seeded).toBe(false) // 19th bar (count 19 < 20)
    expect(s[18].value).toBe(null)
    expect(s[19].seeded).toBe(true) // 20th bar seeds
    // SMA of first 20 closes (10..29) = 19.5
    expect(s[19].value).toBeCloseTo(19.5, 9)
  })

  it('EMA of a constant series is that constant', () => {
    const s = emaSeries(Array(30).fill(7), 20)
    expect(s[29].value).toBeCloseTo(7, 9)
  })
})

describe('regA / regB regime', () => {
  it('bars < 100 record warmup, never a fake regime', () => {
    const seq = driveRegime(Array.from({ length: 99 }, (_, i) => 100 + i * 0.5))
    expect(seq[98].regA).toBe('warmup')
    expect(seq[98].regB).toBe('warmup')
  })

  it('a clean uptrend seeds and stacks: regA=up, regB=up (close above EMA20)', () => {
    const seq = driveRegime(Array.from({ length: 120 }, (_, i) => 100 + i * 0.5))
    expect(seq[99].regA).not.toBe('warmup') // seeded at bar 100
    expect(seq[119].regA).toBe('up')
    expect(seq[119].regB).toBe('up')
  })

  it('downtrend mirror: regA=down, regB=down', () => {
    const seq = driveRegime(Array.from({ length: 120 }, (_, i) => 200 - i * 0.5))
    expect(seq[119].regA).toBe('down')
    expect(seq[119].regB).toBe('down')
  })

  // THE disagreement case (brief acceptance 1): pullback dips close below EMA20 while the stack
  // holds -> regA stays up, regB goes mixed. This is exactly where S2 fires.
  it('uptrend pullback below EMA20 with stack intact -> regA=up, regB=mixed', () => {
    const e20 = makeEma(20)
    const e50 = makeEma(50)
    const e100 = makeEma(100)
    let a, b, c
    for (let i = 0; i < 120; i++) {
      const cl = 100 + i * 0.5
      a = e20(cl)
      b = e50(cl)
      c = e100(cl)
    }
    const pull = a.value - 3 // dip clearly below EMA20, not enough to flip the slow stack
    const a2 = e20(pull)
    const b2 = e50(pull)
    const c2 = e100(pull)
    const r = regimeOf(a2, b2, c2, pull)
    expect(r.regA).toBe('up') // 20>50>100 still holds
    expect(r.regB).toBe('mixed') // close below EMA20
  })

  it('downtrend rally above EMA20 with stack intact -> regA=down, regB=mixed', () => {
    const e20 = makeEma(20)
    const e50 = makeEma(50)
    const e100 = makeEma(100)
    let a, b, c
    for (let i = 0; i < 120; i++) {
      const cl = 200 - i * 0.5
      a = e20(cl)
      b = e50(cl)
      c = e100(cl)
    }
    const rally = a.value + 3
    const a2 = e20(rally)
    const b2 = e50(rally)
    const c2 = e100(rally)
    const r = regimeOf(a2, b2, c2, rally)
    expect(r.regA).toBe('down')
    expect(r.regB).toBe('mixed')
  })

  it('a flat-then-rise crossover flips regA mixed -> up', () => {
    const flat = Array(100).fill(100)
    const rise = Array.from({ length: 60 }, (_, i) => 100 + (i + 1) * 1.0)
    const seq = driveRegime(flat.concat(rise))
    expect(seq[99].regA).toBe('mixed') // all EMAs equal on a flat tape
    expect(seq[seq.length - 1].regA).toBe('up') // fan opens up after the rise
  })
})

describe('regimeAlign', () => {
  it('up regime aligns with long, against short', () => {
    expect(regimeAlign('up', 'long')).toBe('with')
    expect(regimeAlign('up', 'short')).toBe('against')
  })
  it('down regime aligns with short, against long', () => {
    expect(regimeAlign('down', 'short')).toBe('with')
    expect(regimeAlign('down', 'long')).toBe('against')
  })
  it('mixed/warmup/dir-none -> na', () => {
    expect(regimeAlign('mixed', 'long')).toBe('na')
    expect(regimeAlign('warmup', 'short')).toBe('na')
    expect(regimeAlign('up', 'none')).toBe('na')
  })
})

describe('regimeSym', () => {
  it('maps state+direction to +/-/~/w', () => {
    expect(regimeSym('warmup', 'long')).toBe('w')
    expect(regimeSym('mixed', 'long')).toBe('~')
    expect(regimeSym('up', 'long')).toBe('+')
    expect(regimeSym('up', 'short')).toBe('-')
    expect(regimeSym('down', 'short')).toBe('+')
    expect(regimeSym('up', 'none')).toBe('n')
  })
})
