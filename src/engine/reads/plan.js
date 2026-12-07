// Trade PLAN — stop, target, R:R — computed and FROZEN at fire (Phase 2 / P2.2). PURE,
// no framework. Mirrored EXACTLY in tradovate/ccReadsT2B-signals.js — keep in sync.
//
// The R:R floor is applied by the CALLER (a below-floor plan suppresses the fire); this
// module just prices the plan.

// Nearest structure-set level strictly BEYOND entry in the trade direction (S3 target).
export function nextLevelBeyond(entry, dir, levels) {
  let best = null
  for (const lv of levels || []) {
    if (lv == null || isNaN(lv)) continue
    if (dir === 'long' && lv > entry) { if (best == null || lv < best) best = lv }
    if (dir === 'short' && lv < entry) { if (best == null || lv > best) best = lv }
  }
  return best
}

// key: 'S2'|'S3'|'S4'; dir: 'long'|'short'; entry: trigger close; pullbackExt: tracked
// pullback extreme (structure stop anchor; null -> fixed). ctx carries params + reads:
//   { tickSize, stopMode(0 struct|1 fixed), stopPadTicks, stopMaxTicks, stopFixedTicks,
//     targetRFallback, stretchPrice(S2), sigma(S3 fallback), levels(S3) }
export function tradePlan(key, dir, entry, pullbackExt, ctx) {
  const ts = ctx.tickSize > 0 ? ctx.tickSize : 0.25
  const long = dir === 'long'

  // ---- STOP ----
  let stop
  let capped = false
  if (ctx.stopMode === 0 && pullbackExt != null) {
    // structure: pullback extreme -/+ pad
    stop = long ? pullbackExt - ctx.stopPadTicks * ts : pullbackExt + ctx.stopPadTicks * ts
    if (Math.abs(entry - stop) / ts > ctx.stopMaxTicks) {
      // cap: a clamped stop no longer sits behind structure — flag it (~).
      stop = long ? entry - ctx.stopMaxTicks * ts : entry + ctx.stopMaxTicks * ts
      capped = true
    }
  } else {
    // fixed (mode 1, or no structure anchor)
    stop = long ? entry - ctx.stopFixedTicks * ts : entry + ctx.stopFixedTicks * ts
  }
  const risk = Math.abs(entry - stop)

  // ---- TARGET ----
  let target = null
  if (key === 'S2') {
    if (ctx.stretchPrice != null && (long ? ctx.stretchPrice > entry : ctx.stretchPrice < entry)) {
      target = ctx.stretchPrice // the prior extension's price
    }
  } else {
    // S1 (drive) / S3 (continuation) / S4 (fade) — the next structure level in dir, else 1sigma.
    const nl = nextLevelBeyond(entry, dir, ctx.levels)
    if (nl != null) target = nl
    else if (ctx.sigma > 0) target = long ? entry + ctx.sigma : entry - ctx.sigma
  }
  // fallback / sanity: target must be beyond entry in dir
  if (target == null || (long ? target <= entry : target >= entry)) {
    target = long ? entry + ctx.targetRFallback * risk : entry - ctx.targetRFallback * risk
  }

  const reward = Math.abs(target - entry)
  const rr = risk > 0 ? reward / risk : 0
  return { stop, target, rr, risk, capped }
}

// P2.3 — grade a fired setup against its FROZEN plan. First touch from trigger+1 forward
// (bar high/low vs plan prices): target first = W (+plan R), stop first = L (-1R), BOTH in
// one bar = L (conservative — assume worst), neither within `horizon` = O (open) with the
// current signed R (from the last seen close). Returns null if the setup has no plan.
// ZERO FORWARD BARS -> null (NOT gradeable). Mirrors the excursion study's convention. Previously
// this fell through to the open branch and returned { grade: 'O', r: 0 } — because lastClose is still
// seeded to entry, a fire with NO forward data at all scored a perfect 0.0R "open" and counted toward
// N in every consumer. An ungraded fire is an absence of evidence, not a flat trade. R totals are
// unaffected (those rows contributed exactly 0.0R); N and the O count are what move.
// Kept in EXACT sync with tradovate/ccReadsT2B-signals.js planOutcome — that mirror is a contract.
export function planOutcome(setup, barEx, horizon) {
  if (setup == null || setup.entry == null || setup.stop == null || setup.target == null) return null
  const long = setup.dir === 'long'
  const risk = Math.abs(setup.entry - setup.stop)
  if (!(risk > 0)) return null
  const planR = Math.abs(setup.target - setup.entry) / risk
  let lastClose = setup.entry
  let seen = 0
  for (const b of barEx || []) {
    if (b.index <= setup.index || b.index > setup.index + horizon) continue
    seen += 1
    if (b.close != null) lastClose = b.close
    const hitTarget = long ? b.high >= setup.target : b.low <= setup.target
    const hitStop = long ? b.low <= setup.stop : b.high >= setup.stop
    if (hitTarget && hitStop) return { grade: 'L', r: -1 }
    if (hitStop) return { grade: 'L', r: -1 }
    if (hitTarget) return { grade: 'W', r: planR }
  }
  if (seen === 0) return null // no forward bars in the window (right-edge fire) — not measurable
  const signedR = (long ? (lastClose - setup.entry) : (setup.entry - lastClose)) / risk
  return { grade: 'O', r: signedR }
}

export default tradePlan
