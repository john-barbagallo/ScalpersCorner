// Trade-chart data prep. PURE (no React/SVG). Feeds hand-rolled SVG charts that COMPLEMENT the calibration
// tables (tables answer "what pays"; charts answer "what shape over time"). Same honesty spine as calibration:
// the N<MIN_SAMPLE "building" threshold is shared, and there are NO trend lines / regressions / projections
// anywhere — this module computes only what happened, never a forecast.

import { MIN_SAMPLE } from './calibration.js'
import { etMinutesOf, SESSION_WINDOWS } from '../engine/gates.js'
import { optionalNumber } from './outcome.js'

export const CHART_MIN_SAMPLE = MIN_SAMPLE
export const isBuilding = (n) => n < MIN_SAMPLE

// real number incl. 0 — the journal's own rule (journal/outcome.js): blank / whitespace / boolean R is missing
const hasR = (v) => optionalNumber(v) != null

// Every fill id that belongs to a paired round-trip (union of importedFillIds across the journal). Used to
// exclude the orphaned single-fill records whose id is ALSO inside a round-trip — the same fill recorded
// twice; they carry zero P&L and would flatten the curve with phantom points.
export function roundTripFillIds(journal = []) {
  const s = new Set()
  for (const e of journal || []) {
    const ids = e && e.importedFillIds
    if (Array.isArray(ids)) for (const id of ids) if (id != null) s.add(id)
  }
  return s
}

// Whether an entry's R was hand-entered vs inherited from stop inference. Records written since the rSource
// commit carry an EXACT flag (outcome.rSource: 'manual' | 'inferred'), set at confirm/record time — including
// the previously-undistinguishable "confirmed a proposal" vs "overrode it" case. Legacy records (no flag)
// fall back to the old HEURISTIC: a round-trip with no inferable stop (proposedR null) had its R typed; a
// non-round-trip (manual "Log trade") is always hand-entered.
export function isManualR(e) {
  const src = e && e.outcome && e.outcome.rSource
  if (src === 'manual') return true
  if (src === 'inferred') return false
  // legacy fallback (records written before rSource existed):
  if (e && e.source === 'tradovate-roundtrip') return !(e.roundTrip && e.roundTrip.proposedR != null)
  return true
}

// Graded, chart-eligible trades in CHRONOLOGICAL order. Excludes: unrecorded outcomes, null-R (calibration's
// hasR guard), and orphaned single-fill dups of a round-trip fill. Each → { r, ts, tsMin (ET minutes), manualR }.
export function chartTrades(journal = []) {
  const rtFills = roundTripFillIds(journal)
  const out = []
  for (const e of journal || []) {
    if (!e || !e.outcomeRecorded) continue
    if (e.importedFillId != null && rtFills.has(e.importedFillId)) continue // orphan dup — never a chart point
    const r = e.outcome && e.outcome.resultR
    if (!hasR(r)) continue
    const tsMin = e.ts
      ? etMinutesOf(new Date(e.ts))
      : (e.inputsSnapshot && e.inputsSnapshot.timeET != null ? e.inputsSnapshot.timeET : null)
    out.push({ r: Number(r), ts: e.ts || null, tsMin, manualR: isManualR(e) })
  }
  return out.sort((a, b) => (a.ts && b.ts ? (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0) : 0))
}

// Running total R across trades in order — the equity curve. Returns the cumulative value AFTER each trade.
export function cumulativeR(trades = []) {
  let cum = 0
  return (trades || []).map((t) => (cum += t.r))
}

// Max drawdown (in R) of a cumulative-R curve: the largest peak-to-trough drop, measured against the
// running high-water mark starting at 0 (the equity baseline before any trade). Returns a NON-NEGATIVE
// magnitude (0 = never below its prior peak / empty). A plain number, not a chart — and at small n it is
// noise, so the UI gives it the same "building" treatment. No projection; describes only what happened.
export function maxDrawdownR(cum = []) {
  let peak = 0
  let maxDD = 0
  for (const v of cum || []) {
    if (v > peak) peak = v
    const dd = peak - v
    if (dd > maxDD) maxDD = dd
  }
  return maxDD
}

// Bucket trades by the earlier SW-2 session windows (A/B/C from config.timeOfDayBuckets via SESSION_WINDOWS — analytics
// buckets, no longer the gate, which is policy SW-3) + an "outside" bucket. Uses tsMin (ET minutes) and the one ET
// helper; no second timezone implementation. Bucketing is by clock time only.
export function bySessionWindow(trades = []) {
  const buckets = {}
  for (const w of SESSION_WINDOWS) buckets[w.key] = { key: w.key, label: w.label, rs: [] }
  buckets.outside = { key: 'outside', label: 'Outside windows', rs: [] }
  for (const t of trades || []) {
    const m = t.tsMin
    const hit = m != null ? SESSION_WINDOWS.find((w) => m >= w.open && m <= w.close) : null
    ;(hit ? buckets[hit.key] : buckets.outside).rs.push(t.r)
  }
  return Object.values(buckets).map((b) => ({
    key: b.key,
    label: b.label,
    n: b.rs.length,
    avgR: b.rs.length ? b.rs.reduce((a, r) => a + r, 0) / b.rs.length : null,
  }))
}
