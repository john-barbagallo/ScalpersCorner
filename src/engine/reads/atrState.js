// §1.4 ATR state — bucket current ATR vs its baseline.
// signal_definitions_v0.4 §1.4 [LOCKED]. PURE.
//
// Mirrored (logic) in tradovate/ccRawReadsT2A.js — keep in sync.
//
//   LOW < 0.7x | NORMAL 0.7-1.3x | HIGH 1.3-2.0x | EXTREME > 2.0x
// of the baseline (spec: 20-session rolling avg of 5m ATR(14)).
//
// NOTE (T2_OPEN_ITEMS): inside Tradovate the 20-session baseline needs enough
// loaded history; until ~20 sessions accumulate it is provisional.

export const ATR_STATES = ['LOW', 'NORMAL', 'HIGH', 'EXTREME']

// Default thresholds mirror config.atrBuckets (the frozen engine constants).
export const ATR_BUCKETS = { lowBelow: 0.7, normalUpTo: 1.3, highUpTo: 2.0 }

export function atrState(atr, baseline, buckets = ATR_BUCKETS) {
  if (!(baseline > 0)) return 'NORMAL' // cannot classify without a baseline — flagged
  const r = atr / baseline
  if (r < buckets.lowBelow) return 'LOW'
  if (r <= buckets.normalUpTo) return 'NORMAL'
  if (r <= buckets.highUpTo) return 'HIGH'
  return 'EXTREME'
}

export default atrState
