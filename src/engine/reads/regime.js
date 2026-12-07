// EMA TREND-REGIME read — a CAPTURE-ONLY hypothesis (10-GO). It gates NOTHING, scores nothing,
// colors nothing; it is recorded on every setup and graded by the harness. If regime-aligned
// setups outgrade misaligned ones over a real sample, promotion is a NEW brief. PURE, no
// framework. Mirrored EXACTLY in tradovate/ccReadsT2B-signals.js — keep in sync.
//
// Three EMAs on CLOSE at fixed bar-periods 20 / 50 / 100:
//   - CONTINUOUS across sessions (NO reset). The read therefore differs between ETH and RTH
//     charts — the standard cumulative caveat (same as VWAP/ATR-baseline scope).
//   - FIXED bar-periods on every timeframe (NOT timeframe-auto-scaled). 20/50/100 mean different
//     wall-clock on 5-min vs 15-min, by standard convention. Explicit exception to the auto-scale.
//   - SMA-SEED: the EMA is undefined until `period` closes exist, then seeded with the SMA of
//     those first `period` closes and EMA-updated thereafter. Regime is `warmup` until ALL THREE
//     are seeded (i.e. 100 bars). Never fake a regime from an unseeded EMA.
//
// Two flavors, both recorded (cheap; the data picks the better definition):
//   regA = the fan only            — up if 20>50>100, down if 20<50<100, else mixed.
//   regB = fan + price location     — regA AND close on the trend side of EMA20 (above for up,
//                                     below for down), else mixed.
// During a pullback (exactly where S2 fires) price often dips through the 20 while the stack
// holds, so regA and regB DISAGREE at the system's most interesting moments. That is data.

// Stateful EMA updater (SMA-seed). Call once per bar with the close; returns { value, seeded }.
export function makeEma(period) {
  const k = 2 / (period + 1)
  let ema = null
  let sum = 0
  let count = 0
  return function (close) {
    count += 1
    if (count < period) {
      sum += close
      return { value: null, seeded: false }
    }
    if (count === period) {
      sum += close
      ema = sum / period
      return { value: ema, seeded: true }
    }
    ema = close * k + ema * (1 - k)
    return { value: ema, seeded: true }
  }
}

// Pure array form (for tests / batch use): returns [{ value, seeded }, ...] aligned to closes.
export function emaSeries(closes, period) {
  const step = makeEma(period)
  return closes.map((c) => step(c))
}

// regA (fan) + regB (fan + price side of EMA20). e20/e50/e100 are { value, seeded } from makeEma.
export function regimeOf(e20, e50, e100, close) {
  if (!e20 || !e50 || !e100 || !e20.seeded || !e50.seeded || !e100.seeded) {
    return { regA: 'warmup', regB: 'warmup' }
  }
  const a = e20.value
  const b = e50.value
  const c = e100.value
  let regA
  if (a > b && b > c) regA = 'up'
  else if (a < b && b < c) regA = 'down'
  else regA = 'mixed'
  let regB
  if (regA === 'up') regB = close > a ? 'up' : 'mixed'
  else if (regA === 'down') regB = close < a ? 'down' : 'mixed'
  else regB = 'mixed'
  return { regA, regB }
}

// Alignment of a regime state with a setup direction. `na` for mixed / warmup / dir-none.
export function regimeAlign(regState, dir) {
  if (regState === 'up') return dir === 'long' ? 'with' : dir === 'short' ? 'against' : 'na'
  if (regState === 'down') return dir === 'short' ? 'with' : dir === 'long' ? 'against' : 'na'
  return 'na' // mixed / warmup
}

// One-char ASCII tag symbol: w warmup, ~ mixed, + aligned, - against, n na-with-direction.
// On-chart tags are always directional, so only +/-/~/w ever appear there; `n` is a dump edge.
export function regimeSym(regState, dir) {
  if (regState === 'warmup') return 'w'
  if (regState === 'mixed') return '~'
  const al = regimeAlign(regState, dir)
  return al === 'with' ? '+' : al === 'against' ? '-' : 'n'
}
