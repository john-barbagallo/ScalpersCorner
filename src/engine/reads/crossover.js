// S5 — EMA CROSSOVER strategy (11-GO). A fifth, STANDALONE advisory strategy: fires on the bar
// the 20/50/100 EMA stack COMPLETES proper order (an event, not a confluence). Advisory only,
// graded by the harness. PURE, no framework. Mirrored in tradovate/ccReadsT2B-signals.js — keep
// in sync. Reuses regime.js EMAs (20/50/100 close, continuous, SMA-seed) — no EMA duplication.
//
// HONEST EXPECTATION: crossover systems are trend-followers — they pay for confirmation with late
// entries and get whipsawed in ranging tape. The grades will show BOTH faces; that is the point.
//
// Entry: first bar where 20>50>100 (long) having NOT been so on the prior bar, AND |20-50| >=
// s5_min_sep_ticks (anti-flutter) — else wait for the first bar that satisfies the floor while
// order holds. Mirror short. No fire during EMA warmup (<100 bars). Exit of record: stop touch
// (L -1R) OR EMA20 crossing back through EMA50 (signed R at the exit close). NOT a fixed target.

import { regimeOf } from './regime.js'

// Full-stack order from seeded EMAs: 'up' (20>50>100), 'down' (20<50<100), 'mixed', 'warmup'.
// (Reuses regimeOf's regA — regA is the fan, independent of close.)
export function stackOrder(e20, e50, e100) {
  return regimeOf(e20, e50, e100, 0).regA
}

export function s5Init() {
  return {
    order: 'warmup', pendingDir: null, completionBar: null,
    crossBarUp: null, crossBarDown: null, prevE20: null, prevE50: null, prevSep: null,
  }
}

// Per-bar reducer. bar = { idx, e20, e50, e100, sep, minSep } (e's are {value,seeded} from makeEma;
// sep = |EMA20-EMA50| in PRICE; minSep = the same floor in price). Returns { state, fire } where
// fire is null or { dir, crossBar, expanding, completionBar }. crossBar = the earlier 20x50 cross
// (capture-only aggressive variant); expanding = the 20-50 gap widened into the fire bar.
export function s5Reduce(prev, bar) {
  const s = {
    order: prev.order, pendingDir: prev.pendingDir, completionBar: prev.completionBar,
    crossBarUp: prev.crossBarUp, crossBarDown: prev.crossBarDown,
    prevE20: prev.prevE20, prevE50: prev.prevE50, prevSep: prev.prevSep,
  }
  const order = stackOrder(bar.e20, bar.e50, bar.e100)
  const seeded = order !== 'warmup'
  let fire = null
  if (seeded) {
    // track the 20x50 cross bars (the capture-only crossBar field)
    if (s.prevE20 != null) {
      const prevAbove = s.prevE20 > s.prevE50
      const nowAbove = bar.e20.value > bar.e50.value
      if (nowAbove && !prevAbove) s.crossBarUp = bar.idx
      if (!nowAbove && prevAbove) s.crossBarDown = bar.idx
    }
    // open a pending episode the bar the stack COMPLETES (order changes into up/down)
    if (order === 'up' && prev.order !== 'up') { s.pendingDir = 'long'; s.completionBar = bar.idx }
    else if (order === 'down' && prev.order !== 'down') { s.pendingDir = 'short'; s.completionBar = bar.idx }
    // cancel a pending episode if order no longer matches (fluttered back to mixed/opposite)
    if (s.pendingDir === 'long' && order !== 'up') s.pendingDir = null
    if (s.pendingDir === 'short' && order !== 'down') s.pendingDir = null
    // fire on the FIRST bar that satisfies the separation floor while order still holds
    if (s.pendingDir && bar.sep >= bar.minSep) {
      const dir = s.pendingDir
      const crossBar = dir === 'long' ? s.crossBarUp : s.crossBarDown
      const expanding = prev.prevSep != null ? bar.sep > prev.prevSep : false
      fire = { dir, crossBar: crossBar != null ? crossBar : s.completionBar, expanding, completionBar: s.completionBar }
      s.pendingDir = null
    }
    s.prevE20 = bar.e20.value
    s.prevE50 = bar.e50.value
    s.prevSep = bar.sep
  } else {
    s.pendingDir = null
    s.prevE20 = null
    s.prevE50 = null
    s.prevSep = null
  }
  s.order = order
  return { state: s, fire }
}

// Cross-exit grade: signed R from the exit close vs entry, measured in stop-distance (1R) units.
// W if positive, L otherwise (a whipsaw round-trip). NOT the fixed-target grader S2/S3 use.
export function s5CrossGrade(dir, entry, exitClose, stopDist) {
  const move = dir === 'long' ? exitClose - entry : entry - exitClose
  const r = stopDist > 0 ? move / stopDist : 0
  return { grade: r > 0 ? 'W' : 'L', r }
}
