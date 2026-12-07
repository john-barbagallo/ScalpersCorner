import { describe, it, expect } from 'vitest'
import { vwapZone } from './vwapZone.js'
import { valueArea, profileLocation } from './profile.js'
import { cvdState, cvdStateFromDeltas, swingDivergence, pivots } from './cvd.js'
import { resumptionCandle, failedAuctionTrigger, retestHeld } from './candles.js'
import { stretchRead } from './stretch.js'
import { tradePlan, nextLevelBeyond, planOutcome } from './plan.js'
import { atrState } from './atrState.js'
import { formatReadout } from './readout.js'
import { computeStates, computeCockpitReads } from './index.js'

describe('§1.1 vwapZone', () => {
  it('buckets price by sigma distance from VWAP', () => {
    expect(vwapZone(105, 100, 2)).toBe('above+2') // n = 2.5
    expect(vwapZone(103, 100, 2)).toBe('+1..+2') // n = 1.5
    expect(vwapZone(101.5, 100, 2)).toBe('VWAP..+1') // n = 0.75
    expect(vwapZone(99, 100, 2)).toBe('-1..VWAP') // n = -0.5
    expect(vwapZone(97, 100, 2)).toBe('-2..-1') // n = -1.5
    expect(vwapZone(94, 100, 2)).toBe('below-2') // n = -3
  })
  it('degenerate sigma falls back without throwing', () => {
    expect(vwapZone(100, 100, 0)).toBe('VWAP..+1')
  })
})

describe('§1.2 profile value area + location', () => {
  // levels: 99:8, 100:5, 101:20(POC), 102:10, 103:3 ; total 46, target 32.2
  const pm = { 99: 8, 100: 5, 101: 20, 102: 10, 103: 3 }
  it('computes POC/VAH/VAL via 70% expansion', () => {
    const va = valueArea(pm)
    expect(va.poc).toBe(101)
    expect(va.vah).toBe(102)
    expect(va.val).toBe(100)
    expect(va.total).toBe(46)
  })
  it('classifies location vs the value area', () => {
    const va = valueArea(pm)
    expect(profileLocation(103, va, 0.25)).toBe('above-VAH')
    expect(profileLocation(99.5, va, 0.25)).toBe('below-VAL')
    expect(profileLocation(101.1, va, 0.25)).toBe('at-POC') // within 1 tick of POC
    expect(profileLocation(101.5, va, 0.25)).toBe('inside-value')
  })
  it('null profile -> inside-value (no throw)', () => {
    expect(profileLocation(100, valueArea({}), 0.25)).toBe('inside-value')
  })
})

describe('§1.3 cvdState', () => {
  it('confirm when price and CVD agree', () => {
    const r = cvdState([10, 11, 12, 13, 14], [0, 5, 10, 15, 20], 4)
    expect(r.state).toBe('confirm')
    expect(r.slopeSign).toBe('up')
  })
  it('divergence when price up but CVD down beyond the swing threshold', () => {
    const r = cvdState([10, 11, 12, 13, 14], [0, -2, -5, -8, -12], 4)
    expect(r.state).toBe('divergence')
    expect(r.divergence).toBe(true)
  })
  it('flat when price is unchanged', () => {
    const r = cvdState([10, 10, 10], [0, 1, 2], 4)
    expect(r.state).toBe('flat')
  })
})

describe('§1.3 swingDivergence (S4 thesis read — mirror of the signals indicator)', () => {
  it('pivots finds local highs and lows', () => {
    const p = pivots([1, 3, 1, 2, 5, 2])
    expect(p.hi).toContain(1) // the 3
    expect(p.hi).toContain(4) // the 5
    expect(p.lo).toContain(2) // the 1 between them
  })
  it('bearish: higher price high, lower CVD high', () => {
    // two price highs (5 then 6 = HH); CVD at those bars 30 then 20 = LH
    expect(swingDivergence([3, 5, 3, 4, 6, 4], [10, 30, 10, 12, 20, 12])).toBe('bearish')
  })
  it('bullish: lower price low, higher CVD low', () => {
    expect(swingDivergence([7, 5, 7, 6, 4, 6], [20, 10, 20, 22, 15, 22])).toBe('bullish')
  })
  it('none when both monotonic (a confirm, never a divergence)', () => {
    expect(swingDivergence([1, 2, 3, 4, 5, 6, 7, 8], [10, 20, 30, 40, 50, 60, 70, 80])).toBe('none')
  })
  it('none when too short / mismatched lengths', () => {
    expect(swingDivergence([1, 2], [1, 2])).toBe('none')
    expect(swingDivergence([1, 2, 3, 4, 5], [1, 2, 3])).toBe('none')
  })
})

describe('resumptionCandle (S2/S3 trigger — mirror of the signals indicator)', () => {
  // long: high 10, low 9, range 1, atr 1. prevHigh 9.8. delta +5.
  it('fires long: strong close, range >= 0.5 ATR, close > prevHigh, delta agrees', () => {
    expect(resumptionCandle('long', 9.95, 10, 9, 9.8, 9.2, 1, 5, {})).toBe(true)
  })
  it('doji does NOT trigger (range gate): tiny range vs ATR', () => {
    expect(resumptionCandle('long', 9.95, 10, 9.9, 9.8, 9.2, 1, 5, {})).toBe(false)
  })
  it('weak close (not in top 30%) does not trigger', () => {
    expect(resumptionCandle('long', 9.4, 10, 9, 9.8, 9.2, 1, 5, {})).toBe(false)
  })
  it('close not beyond prior high does not trigger', () => {
    expect(resumptionCandle('long', 9.95, 10, 9, 10.5, 9.2, 1, 5, {})).toBe(false)
  })
  it('delta disagreeing blocks with deltaAgree=1, allows with 0', () => {
    expect(resumptionCandle('long', 9.95, 10, 9, 9.8, 9.2, 1, -5, { deltaAgree: 1 })).toBe(false)
    expect(resumptionCandle('long', 9.95, 10, 9, 9.8, 9.2, 1, -5, { deltaAgree: 0 })).toBe(true)
  })
  it('mirrors for short', () => {
    // short: close near low, close < prevLow, delta negative
    expect(resumptionCandle('short', 9.05, 10, 9, 10.8, 9.2, 1, -5, {})).toBe(true)
  })
})

describe('tradePlan (P2.2 — stop/target/R:R, mirror of the signals indicator)', () => {
  const base = { tickSize: 0.25, stopMode: 0, stopPadTicks: 2, stopMaxTicks: 16, stopFixedTicks: 12, targetRFallback: 2.0 }
  it('long structure stop = pullback extreme - pad; S2 target = stretch price; R:R correct', () => {
    // entry 100, pullbackExt 99 -> stop 99 - 2*0.25 = 98.5, risk 1.5. target stretchPrice 103.
    const pl = tradePlan('S2', 'long', 100, 99, { ...base, stretchPrice: 103 })
    expect(pl.stop).toBeCloseTo(98.5, 10)
    expect(pl.target).toBe(103)
    expect(pl.rr).toBeCloseTo(3 / 1.5, 6) // reward 3 / risk 1.5 = 2
    expect(pl.capped).toBe(false)
  })
  it('caps risk at stop_max_ticks and flags capped', () => {
    // pullbackExt 90 -> raw stop 89.5, risk 42 ticks > 16 -> clamp to 100 - 16*0.25 = 96
    const pl = tradePlan('S2', 'long', 100, 90, { ...base, stretchPrice: 110 })
    expect(pl.stop).toBeCloseTo(96, 10)
    expect(pl.capped).toBe(true)
  })
  it('mode 1 = fixed stop distance', () => {
    const pl = tradePlan('S2', 'long', 100, 99, { ...base, stopMode: 1, stretchPrice: 105 })
    expect(pl.stop).toBeCloseTo(100 - 12 * 0.25, 10) // 97
  })
  it('S3 target = next structure level beyond entry', () => {
    const pl = tradePlan('S3', 'long', 100, 99, { ...base, levels: [98, 101.5, 104], sigma: 1 })
    expect(pl.target).toBe(101.5)
  })
  it('fallback target = entry + fallback*risk when none resolves', () => {
    const pl = tradePlan('S2', 'long', 100, 99, { ...base, stretchPrice: null })
    // risk 1.5, fallback 2.0 -> target 100 + 3 = 103
    expect(pl.target).toBeCloseTo(103, 10)
  })
  it('nextLevelBeyond picks nearest beyond in dir', () => {
    expect(nextLevelBeyond(100, 'long', [95, 102, 108])).toBe(102)
    expect(nextLevelBeyond(100, 'short', [95, 98, 108])).toBe(98)
  })
})

describe('planOutcome (P2.3 — grade vs the frozen plan)', () => {
  // long entry 100, stop 98, target 104 (plan R = 2). horizon 24.
  const s = { index: 10, dir: 'long', entry: 100, stop: 98, target: 104 }
  it('W when target is touched first (+plan R)', () => {
    const bars = [{ index: 11, high: 101, low: 99.5, close: 100.5 }, { index: 12, high: 104.2, low: 101, close: 104 }]
    expect(planOutcome(s, bars, 24)).toEqual({ grade: 'W', r: 2 })
  })
  it('L when stop is touched first (-1R)', () => {
    const bars = [{ index: 11, high: 100.5, low: 97.9, close: 98 }]
    expect(planOutcome(s, bars, 24)).toEqual({ grade: 'L', r: -1 })
  })
  it('both touched in one bar counts as L (conservative)', () => {
    const bars = [{ index: 11, high: 104.5, low: 97.5, close: 100 }]
    expect(planOutcome(s, bars, 24)).toEqual({ grade: 'L', r: -1 })
  })
  it('O when neither touched within horizon, with current signed R', () => {
    const bars = [{ index: 11, high: 101, low: 99.5, close: 101 }] // +1 / risk 2 = +0.5R
    expect(planOutcome(s, bars, 24)).toEqual({ grade: 'O', r: 0.5 })
  })
  it('respects the horizon window (a touch beyond horizon does not count)', () => {
    // index 100 > 10+24, so it is outside the window. It must not grade W. With NO in-window bar
    // at all there is nothing to grade, so the result is null (ungradeable) rather than a phantom
    // O+0.0R — see the zero-forward-bars case below.
    const bars = [{ index: 100, high: 104.5, low: 104, close: 104 }]
    expect(planOutcome(s, bars, 24)).toBeNull()
  })
  it('null (NOT a 0.0R open) when there are zero forward bars — a right-edge fire is ungradeable', () => {
    expect(planOutcome(s, [], 24)).toBeNull()
    expect(planOutcome(s, [{ index: 10, high: 101, low: 99, close: 100 }], 24)).toBeNull() // the fire bar itself is not forward
  })
  it('still grades normally with a single forward bar (>=1 forward bar is unchanged)', () => {
    expect(planOutcome(s, [{ index: 11, high: 101, low: 99.5, close: 101 }], 24)).toEqual({ grade: 'O', r: 0.5 })
  })
})

describe('failedAuctionTrigger (S4 fade trigger — mirror of the signals indicator)', () => {
  it('short: acceptance-failed = poke above level, close back below', () => {
    expect(failedAuctionTrigger('short', 101, 99.5, 99, 99.8, 100)).toBe(true)
  })
  it('short: accepted above (close stays above level) does NOT fire', () => {
    expect(failedAuctionTrigger('short', 101, 100.2, 100.8, 100.5, 100)).toBe(false)
  })
  it('short: reclaimed-inside = was above last bar, closes back below', () => {
    expect(failedAuctionTrigger('short', 100.9, 99, 99.5, 100.6, 100)).toBe(true)
  })
  it('long: acceptance-failed = poke below level, close back above', () => {
    expect(failedAuctionTrigger('long', 100.5, 99, 100.2, 100.1, 100)).toBe(true)
  })
  it('null level does not fire', () => {
    expect(failedAuctionTrigger('short', 101, 99, 99, 99, null)).toBe(false)
  })
})

describe('retestHeld (S1 middle step — mirror of the signals indicator)', () => {
  // long break, level 100, tol 3 ticks * 0.25 = 0.75 band [99.25, 100.75]
  it('long: clean retest (low in band, closes back above) holds', () => {
    expect(retestHeld('long', 100.6, 99.5, 100.5, 100, 3, 0.25)).toBe(true)
  })
  it('long: close beyond the level (below) is disqualified', () => {
    expect(retestHeld('long', 100.6, 99.5, 99.5, 100, 3, 0.25)).toBe(false)
  })
  it('long: adverse extreme penetrates > tol past the level -> false', () => {
    expect(retestHeld('long', 100.6, 98, 100.5, 100, 3, 0.25)).toBe(false) // low 98 < 99.25
  })
  it('long: never returned to the level (low well above band) -> false', () => {
    expect(retestHeld('long', 101.5, 101, 101.3, 100, 3, 0.25)).toBe(false) // low 101 > 100.75
  })
  it('short: mirror — high in band, closes back below', () => {
    expect(retestHeld('short', 100.5, 99.4, 99.5, 100, 3, 0.25)).toBe(true)
  })
  it('null level does not hold', () => {
    expect(retestHeld('long', 100.6, 99.5, 100.5, null, 3, 0.25)).toBe(false)
  })
})

describe('stretchRead (B1 extension — low-σ fix, mirror of the signals indicator)', () => {
  it('long: extension price = the window HIGH, not the max-|vwapN| bar', () => {
    // early spike bar has huge n but a low price; the real leg high is 106.
    const samples = [
      { n: 2.83, high: 101.3, low: 100.7 }, // early low-σ inflated
      { n: 2.10, high: 106.0, low: 105.4 }, // the REAL extension high
      { n: 0.50, high: 103.2, low: 102.6 },
    ]
    const r = stretchRead(samples, 102)
    expect(r.dir).toBe('long')
    expect(r.extensionPrice).toBe(106.0) // the high, NOT 101.3
    expect(r.stretchMax).toBeCloseTo(2.83, 6) // gate magnitude unchanged
  })
  it('short: extension price = the window LOW', () => {
    const samples = [
      { n: -2.5, high: 99.3, low: 98.7 },
      { n: -2.0, high: 95.0, low: 94.2 }, // real extension low
      { n: -0.4, high: 97.1, low: 96.5 },
    ]
    const r = stretchRead(samples, 98)
    expect(r.dir).toBe('short')
    expect(r.extensionPrice).toBe(94.2)
  })
  it('direction from price excursion, immune to an early opposite-sign spike', () => {
    // a big NEGATIVE early n, but price stretched far UP -> still long
    const samples = [
      { n: -3.0, high: 100.2, low: 99.8 }, // early down-σ spike (tiny price move)
      { n: 1.5, high: 108.0, low: 107.4 }, // huge up excursion
    ]
    expect(stretchRead(samples, 101).dir).toBe('long')
  })
  it('empty / no samples -> no stretch', () => {
    expect(stretchRead([], 100)).toEqual({ stretchMax: 0, dir: 'none', extensionPrice: null })
  })
})

describe('§1.4 atrState', () => {
  it('buckets ATR vs baseline', () => {
    expect(atrState(0.5, 1)).toBe('LOW')
    expect(atrState(1, 1)).toBe('NORMAL')
    expect(atrState(1.5, 1)).toBe('HIGH')
    expect(atrState(2.5, 1)).toBe('EXTREME')
  })
  it('no baseline -> NORMAL (no throw)', () => {
    expect(atrState(1, 0)).toBe('NORMAL')
  })
})

describe('readout formatting + computeStates', () => {
  it('formats the structured readout line', () => {
    expect(
      formatReadout({ vwapZone: 'VWAP..+1', profileLoc: 'at-POC', cvdState: 'confirm', atrState: 'NORMAL' }),
    ).toBe('VWAP:+1 | PROF:atPOC | CVD:confirm | ATR:NORMAL')
  })
  it('computeStates wires the four §1 reads into a readout', () => {
    const s = computeStates({
      close: 101.5,
      vwap: 100,
      sigma: 2,
      profileMap: { 99: 8, 100: 5, 101: 20, 102: 10, 103: 3 },
      closes: [10, 11, 12, 13, 14],
      cvds: [0, 5, 10, 15, 20],
      atr: 1,
      atrBaseline: 1,
      tickSize: 0.25,
      cvdLookback: 4,
    })
    expect(s.vwapZone).toBe('VWAP..+1')
    expect(s.atrState).toBe('NORMAL')
    expect(s.cvd.state).toBe('confirm')
    expect(s.readout).toMatch(/^VWAP:\+1 \| PROF:\w+ \| CVD:confirm \| ATR:NORMAL$/)
  })
})

describe('§1.3 cvdStateFromDeltas (Phase C raw entry)', () => {
  it('confirm when price and CVD move the same way', () => {
    expect(cvdStateFromDeltas(4, 20, 30).state).toBe('confirm')
  })
  it('divergence when opposite and |cvdChange| > 25% of swing', () => {
    const r = cvdStateFromDeltas(4, -12, 12)
    expect(r.state).toBe('divergence')
    expect(r.divergence).toBe(true)
  })
  it('flat when opposite but cvdChange is small vs the swing', () => {
    expect(cvdStateFromDeltas(4, -2, 40).state).toBe('flat')
  })
  it('matches the series form cvdState on the same data', () => {
    const closes = [10, 11, 12, 13, 14]
    const cvds = [0, -2, -5, -8, -12]
    const series = cvdState(closes, cvds, 4)
    const deltas = cvdStateFromDeltas(14 - 10, -12 - 0, Math.max(...cvds) - Math.min(...cvds))
    expect(deltas).toEqual(series)
  })
})

describe('Phase C — computeCockpitReads (raw inputs -> four states)', () => {
  it('computes the four reads + atLevel + readout from raw numbers', () => {
    const s = computeCockpitReads({
      close: 101.5, vwap: 100, sigma: 2, // -> VWAP..+1
      poc: 101, vah: 103, val: 99, tickSize: 0.25, // close inside [99,103] -> inside-value
      cvdPriceChange: 4, cvdChange: 20, cvdSwing: 30, // -> confirm
      atr: 1, atrBaseline: 1, // -> NORMAL
    })
    expect(s.vwapZone).toBe('VWAP..+1')
    expect(s.profileLoc).toBe('inside-value')
    expect(s.atLevel).toBe(false)
    expect(s.cvd.state).toBe('confirm')
    expect(s.atrState).toBe('NORMAL')
    expect(s.readout).toBe('VWAP:+1 | PROF:inVA | CVD:confirm | ATR:NORMAL')
  })
  it('atLevel true when price is at POC (not inside-value)', () => {
    const s = computeCockpitReads({
      close: 101, vwap: 100, sigma: 2,
      poc: 101, vah: 103, val: 99, tickSize: 0.25, // close == poc -> at-POC
      cvdPriceChange: 0, cvdChange: 0, cvdSwing: 0,
      atr: 1, atrBaseline: 1,
    })
    expect(s.profileLoc).toBe('at-POC')
    expect(s.atLevel).toBe(true)
  })
})
