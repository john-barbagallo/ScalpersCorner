// B1 STRETCH read — the prior VWAP extension, σ-artifact-immune (Commit 1 / low-σ fix). PURE,
// no framework. Mirrored EXACTLY in tradovate/ccReadsT2B-signals.js — keep in sync.
//
// WHY: the old code took the "extension price" from the bar with max |vwapN|. Early-session
// bars have near-zero σ, which inflates vwapN, so a tiny early move (e.g. 100->101 off a flat
// open) beat the true extension high and became the target — for a long that price sits below
// entry, so every S2 fell through to the R-fallback. Fixes, all from the low-σ artifact:
//   (a) TARGET = the actual price extreme over the window (max high long / min low short).
//   (b) DIRECTION from the price excursion vs VWAP (which side stretched further), NOT the
//       σ-sign of one bar — so an early low-σ spike can't flip it.
//   stretchMax (the gate magnitude) stays |vwapN|-based; the CALLER excludes warmup-σ samples
//   from the ring so a near-zero-σ spike can't qualify a false stretch in the first place.
//
// samples: [{ n, high, low }, ...] over the lookback window (warmup already excluded by caller).
// Returns { stretchMax, dir: 'long'|'short'|'none', extensionPrice: number|null }.
export function stretchRead(samples, vwap) {
  let stretchMax = 0
  let hi = -Infinity
  let lo = Infinity
  const arr = samples || []
  for (let i = 0; i < arr.length; ++i) {
    const s = arr[i]
    const a = Math.abs(s.n)
    if (a > stretchMax) stretchMax = a
    if (s.high > hi) hi = s.high
    if (s.low < lo) lo = s.low
  }
  if (stretchMax <= 0 || !isFinite(hi) || !isFinite(lo)) {
    return { stretchMax: 0, dir: 'none', extensionPrice: null }
  }
  const distHigh = hi - vwap
  const distLow = vwap - lo
  const dir = distHigh >= distLow ? 'long' : 'short'
  const extensionPrice = dir === 'long' ? hi : lo
  return { stretchMax, dir, extensionPrice }
}

export default stretchRead
