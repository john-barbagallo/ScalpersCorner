import { describe, it, expect } from 'vitest'
import { stackOrder, s5Init, s5Reduce, s5CrossGrade } from './crossover.js'

const ev = (v, seeded = true) => ({ value: v, seeded })
const bar = (idx, e20, e50, e100, minSep = 0.5) => ({
  idx, e20: ev(e20), e50: ev(e50), e100: ev(e100), sep: Math.abs(e20 - e50), minSep,
})
function drive(rows) {
  let st = s5Init()
  const fires = []
  for (const b of rows) {
    const r = s5Reduce(st, b)
    st = r.state
    if (r.fire) fires.push(Object.assign({ idx: b.idx }, r.fire))
  }
  return { fires, st }
}

describe('stackOrder', () => {
  it('classifies up / down / mixed / warmup', () => {
    expect(stackOrder(ev(3), ev(2), ev(1))).toBe('up')
    expect(stackOrder(ev(1), ev(2), ev(3))).toBe('down')
    expect(stackOrder(ev(3), ev(1), ev(2))).toBe('mixed')
    expect(stackOrder(ev(null, false), ev(2), ev(1))).toBe('warmup')
  })
})

describe('S5 firing (event = stack completion, anti-flutter, crossBar capture)', () => {
  // acceptance 1: fires at the STACK-COMPLETION bar (not the earlier 20x50 cross); crossBar records
  // the earlier bar. Prior down-stack has sep < floor so it never fires a short (isolation).
  it('fires long at completion when sep >= floor; crossBar = the earlier 20x50 cross', () => {
    const { fires } = drive([
      bar(5, 100, 100.1, 100.3),   // down stack, sep .1 (< .5) -> short pending never fires
      bar(6, 100, 100.1, 100.3),
      bar(10, 100.2, 100.1, 100.3), // 20 crosses 50 -> mixed, crossBarUp = 10
      bar(11, 100.4, 100.2, 100.3), // mixed
      bar(12, 101, 100.4, 100.3),   // 50 crosses 100 -> UP, sep .6 >= .5 -> FIRE long @12
    ])
    expect(fires.length).toBe(1)
    expect(fires[0].dir).toBe('long')
    expect(fires[0].idx).toBe(12)
    expect(fires[0].crossBar).toBe(10)
    expect(fires[0].expanding).toBe(true) // sep .6 > prior sep .2
  })

  it('short mirror', () => {
    const { fires } = drive([
      bar(5, 100.3, 100.2, 100),   // up stack, sep .1 -> long pending never fires
      bar(6, 100.3, 100.2, 100),
      bar(10, 100.1, 100.2, 100),  // 20 crosses BELOW 50 -> mixed, crossBarDown = 10
      bar(11, 99.8, 100.1, 100),   // mixed
      bar(12, 99, 99.6, 100),      // DOWN, sep .6 -> FIRE short @12
    ])
    expect(fires.length).toBe(1)
    expect(fires[0].dir).toBe('short')
    expect(fires[0].idx).toBe(12)
    expect(fires[0].crossBar).toBe(10)
  })

  // acceptance 2: completion with sep < floor -> no fire until sep satisfied while order holds
  it('waits for the separation floor, then fires', () => {
    const { fires } = drive([
      bar(9, 100, 100.1, 100.3),   // down, small sep
      bar(10, 100.2, 100.1, 100.3), // cross up -> mixed
      bar(12, 101, 100.6, 100.3),   // UP but sep .4 < .5 -> pending, NO fire
      bar(13, 101.5, 100.8, 100.3), // UP sep .7 >= .5 -> FIRE @13
    ])
    expect(fires.length).toBe(1)
    expect(fires[0].idx).toBe(13)
    expect(fires[0].crossBar).toBe(10)
  })

  // acceptance 6: no S5 activity during EMA warmup
  it('never fires during warmup (unseeded EMAs)', () => {
    const rows = [
      { idx: 1, e20: ev(null, false), e50: ev(null, false), e100: ev(null, false), sep: 0, minSep: 0.5 },
      { idx: 2, e20: ev(null, false), e50: ev(2, true), e100: ev(1, true), sep: 0, minSep: 0.5 },
    ]
    expect(drive(rows).fires.length).toBe(0)
  })

  it('a pending episode is cancelled if order breaks before the floor is met', () => {
    const { fires } = drive([
      bar(9, 100, 100.1, 100.3),
      bar(10, 100.2, 100.1, 100.3),
      bar(12, 101, 100.7, 100.3),   // UP, sep .3 < .5 -> pending
      bar(13, 100.5, 100.7, 100.3), // 20 back below 50 -> mixed -> pending CANCELLED
      bar(14, 100.8, 100.7, 100.3), // mixed (50<100), no completion
    ])
    expect(fires.length).toBe(0)
  })
})

describe('s5CrossGrade (signed R at exit close, NOT fixed-target)', () => {
  it('positive move -> W with +R in stop-distance units', () => {
    expect(s5CrossGrade('long', 100, 104, 2)).toEqual({ grade: 'W', r: 2 })
    expect(s5CrossGrade('short', 100, 96, 2)).toEqual({ grade: 'W', r: 2 })
  })
  it('adverse/whipsaw round-trip -> L with negative R', () => {
    expect(s5CrossGrade('long', 100, 99, 2)).toEqual({ grade: 'L', r: -0.5 })
    expect(s5CrossGrade('long', 100, 100, 2)).toEqual({ grade: 'L', r: 0 }) // flat is not positive
  })
})
