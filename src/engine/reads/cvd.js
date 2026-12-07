// §1.3 CVD confirmation — confirm vs divergence over an L-bar lookback.
// signal_definitions_v0.4 §1.3 [LOCKED: L=15, ~25% swing]. PURE.
//
// Mirrored (logic) in tradovate/ccReadsT2B-* — keep in sync.
//
// Method: compare price change and CVD change over the last L bars.
//   - same sign            -> confirm
//   - opposite signs AND |CVD change| > swingPct * (CVD swing in window) -> divergence
//   - otherwise            -> flat (no strong read)
// "CVD swing" = max(CVD) - min(CVD) over the window. swingPct default 0.25 (§1.3).

export const CVD_TOKEN = { confirm: 'confirm', divergence: 'div', flat: 'flat' }

// The core classification, from already-derived deltas. Used by cvdState() (series
// form, for the indicator) AND directly by the cockpit's manual raw entry (Phase C),
// which reads the price/CVD changes + swing off the chart rather than a full series.
//   priceChange : close[now] - close[now-L]
//   cvdChange   : cvd[now]   - cvd[now-L]
//   cvdSwing    : max(cvd) - min(cvd) over the lookback window
export function cvdStateFromDeltas(priceChange, cvdChange, cvdSwing, swingPct = 0.25) {
  const slopeSign = cvdChange > 0 ? 'up' : cvdChange < 0 ? 'down' : 'flat'
  const sameSign = (priceChange > 0 && cvdChange > 0) || (priceChange < 0 && cvdChange < 0)

  if (sameSign) {
    return { slopeSign, confirm: true, divergence: false, state: 'confirm' }
  }
  if (priceChange !== 0 && cvdChange !== 0 && cvdSwing > 0 && Math.abs(cvdChange) > swingPct * cvdSwing) {
    return { slopeSign, confirm: false, divergence: true, state: 'divergence' }
  }
  return { slopeSign, confirm: false, divergence: false, state: 'flat' }
}

// Series form: closes, cvds arrays oldest -> newest (same length). Derives the deltas
// + swing, then delegates to cvdStateFromDeltas. Returns
// { slopeSign:'up'|'down'|'flat', confirm:bool, divergence:bool, state }.
export function cvdState(closes, cvds, lookback = 15, swingPct = 0.25) {
  const n = cvds.length
  if (n < 2) return { slopeSign: 'flat', confirm: false, divergence: false, state: 'flat' }

  const L = Math.min(lookback, n - 1)
  const priceChange = closes[n - 1] - closes[n - 1 - L]
  const cvdChange = cvds[n - 1] - cvds[n - 1 - L]

  const window = cvds.slice(n - 1 - L)
  const cvdSwing = Math.max(...window) - Math.min(...window)

  return cvdStateFromDeltas(priceChange, cvdChange, cvdSwing, swingPct)
}

// ── Swing (structural) divergence — S4's thesis read ────────────────────────
// Classic tradeable CVD divergence is STRUCTURAL, not endpoint: price makes a higher
// high while CVD makes a lower high (bearish → fade short), or price a lower low while
// CVD makes a higher low (bullish → fade long). This is stricter than cvdState's
// endpoint check (which can fire on mid-window noise) and is what S4 gates on.
//
// Mirrored EXACTLY in tradovate/ccReadsT2B-signals.js — keep in sync. PURE.

// 1-bar pivots (local extrema, one bar either side). Returns index lists {hi, lo}.
export function pivots(arr) {
  const hi = []
  const lo = []
  for (let i = 1; i < arr.length - 1; ++i) {
    if (arr[i] > arr[i - 1] && arr[i] >= arr[i + 1]) hi.push(i)
    if (arr[i] < arr[i - 1] && arr[i] <= arr[i + 1]) lo.push(i)
  }
  return { hi, lo }
}

// closes, cvds oldest -> newest (same length). Compares the two most recent PRICE pivots
// against CVD AT those same bars. Returns 'bearish' | 'bullish' | 'none'.
export function swingDivergence(closes, cvds) {
  const n = closes.length
  if (n < 5 || cvds.length !== n) return 'none'
  const pc = pivots(closes)
  if (pc.hi.length >= 2) {
    const a = pc.hi[pc.hi.length - 2]
    const b = pc.hi[pc.hi.length - 1]
    if (closes[b] > closes[a] && cvds[b] < cvds[a]) return 'bearish' // HH price / LH CVD
  }
  if (pc.lo.length >= 2) {
    const a = pc.lo[pc.lo.length - 2]
    const b = pc.lo[pc.lo.length - 1]
    if (closes[b] < closes[a] && cvds[b] > cvds[a]) return 'bullish' // LL price / HL CVD
  }
  return 'none'
}

export default cvdState
