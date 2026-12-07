// §1.2 Profile location — value area (POC/VAH/VAL) + classification.
// signal_definitions_v0.4 §1.2. PURE — no React, no framework.
//
// Mirrored (logic) in tradovate/ccRawReadsT2A.js — keep in sync.
//
// NOTE (T2_OPEN_ITEMS): value area uses a simplified one-level-at-a-time 70%
// expansion from POC (vs the strict two-row-at-a-time TPO method). at-HVN / at-LVN
// are NOT auto-classified yet (need a node-volume threshold def) — deferred.

export const PROFILE_LOCATIONS = ['inside-value', 'above-VAH', 'below-VAL', 'at-POC', 'at-HVN', 'at-LVN']

export const PROFILE_TOKEN = {
  'inside-value': 'inVA',
  'above-VAH': 'aboveVAH',
  'below-VAL': 'belowVAL',
  'at-POC': 'atPOC',
  'at-HVN': 'atHVN',
  'at-LVN': 'atLVN',
}

// profileMap: { [price:number]: volume:number }. Returns { poc, vah, val, total } or null.
export function valueArea(profileMap, valueAreaPct = 0.7) {
  const levels = Object.keys(profileMap)
    .map(Number)
    .sort((a, b) => a - b)
  if (!levels.length) return null

  const volAt = (idx) => profileMap[levels[idx]] || 0

  // POC = highest-volume level; total volume.
  let pocIdx = 0
  let pocVol = -Infinity
  let total = 0
  for (let i = 0; i < levels.length; ++i) {
    const v = profileMap[levels[i]]
    total += v
    if (v > pocVol) {
      pocVol = v
      pocIdx = i
    }
  }

  // Expand outward from POC until included volume >= pct of total.
  const target = total * valueAreaPct
  let included = pocVol
  let lo = pocIdx
  let hi = pocIdx
  while (included < target && (lo > 0 || hi < levels.length - 1)) {
    const below = lo > 0 ? volAt(lo - 1) : -1
    const above = hi < levels.length - 1 ? volAt(hi + 1) : -1
    if (above >= below) {
      hi += 1
      included += above
    } else {
      lo -= 1
      included += below
    }
  }

  return { poc: levels[pocIdx], vah: levels[hi], val: levels[lo], total }
}

// Classify close vs the value area. atPocTol = price tolerance for "at-POC" (≈ 1 tick).
export function profileLocation(close, va, atPocTol = 0) {
  if (!va) return 'inside-value' // degenerate
  if (Math.abs(close - va.poc) <= atPocTol) return 'at-POC'
  if (close > va.vah) return 'above-VAH'
  if (close < va.val) return 'below-VAL'
  return 'inside-value'
  // at-HVN / at-LVN: deferred (needs node-threshold definition) — see T2_OPEN_ITEMS.
}

export default profileLocation
