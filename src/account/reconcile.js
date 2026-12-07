// Broker P&L reconciliation (Commit 3, v1). PURE. Compares today's journal-recorded realized $ P&L against
// the broker's session realized P&L, so trades that happened but were never confirmed into the journal (or a
// double-count) show up as a non-zero delta. ADVISORY — a nudge to reconcile, not a precise audit.
//
// KNOWN v1 CAVEAT: whether Tradovate's cashBalance.realizedPnL is gross or NET of commission is not verified
// here (see report). A small delta may therefore be commission, not a missing trade — hence the tolerance and
// the "or commission" framing in the UI. Pinning that down (and per-trade matching) is the v2 refinement.

import { etSessionDayKey } from './tradeCount.js'
import { optionalNumber } from '../journal/outcome.js'
import { isCountableCsv } from '../journal/csvConfirmState.js'
import { isCsvSourceValue } from '../journal/csvSources.js'

export const RECONCILE_TOLERANCE_USD = 0.5

// Realized $ P&L across journal entries whose exit falls in today's ET session (confirmed round-trips + any
// manually-logged outcomes). Uses outcome.pnl (net of commission for round-trips). Same session boundary as
// the trade count — reuses etSessionDayKey, no second implementation.
// A MISSING P&L (null / blank / unreadable — journal/outcome.js) is never counted as $0: it is left out of the sum and
// counted in `missing`, so the caller can withhold or qualify the comparison. A genuine $0 is a real result and counts.
// -> { sum, counted, missing }
export function journalPnlToday(journal, nowMs) {
  const today = etSessionDayKey(new Date(nowMs))
  let sum = 0, counted = 0, missing = 0
  for (const e of journal || []) {
    if (!e || !e.outcomeRecorded) continue
    // a CSV trip counts only as Insights counts it: confirmed, and not possibly the same trade as a manual one (V1.1)
    if (isCsvSourceValue(e.source) && !isCountableCsv(e, journal)) continue
    const ts = e.ts
    if (!ts || !Number.isFinite(Date.parse(ts)) || etSessionDayKey(new Date(ts)) !== today) continue // unreadable time: not today's
    const p = optionalNumber(e.outcome ? e.outcome.pnl : null)
    if (p == null) { missing++; continue }
    sum += p
    counted++
  }
  return { sum, counted, missing }
}
// The sum alone (kept for existing callers): the trades with a recorded P&L only.
export function journalRealizedToday(journal, nowMs) {
  return journalPnlToday(journal, nowMs).sum
}

// Broker session realized P&L (Tradovate cashBalance.realizedPnL, summed across accounts), or null when the
// snapshot isn't available (so the caller degrades rather than reconciling against a phantom 0).
export function brokerRealizedToday(snapshot) {
  if (!snapshot || !snapshot.connected) return null
  const vals = (snapshot.balances || []).map((b) => Number(b && b.realizedPnL)).filter(Number.isFinite)
  return vals.length ? vals.reduce((a, b) => a + b, 0) : null
}

// Reconcile journal vs broker for today. delta = broker - journal:
//   |delta| <= tolerance -> matched (the journal reflects the account)
//   delta > 0            -> broker shows more realized than the journal -> likely UNCONFIRMED trips (confirm them)
//   delta < 0            -> journal shows more than the broker -> possible double-count / manual-log error
//   'incomplete'         -> some of today's recorded trades have NO P&L: the journal total is partial, so no verdict
//                           (matched / diverged) and no delta is given — `missingPnl` says how many; `partialDelta` is
//                           the gap against the trades that do have one, for information only
export function reconcile({ journal, snapshot, nowMs, tolerance = RECONCILE_TOLERANCE_USD } = {}) {
  const broker = brokerRealizedToday(snapshot)
  const j = journalPnlToday(journal, nowMs)
  if (broker == null) return { status: 'unavailable', journal: j.sum, broker: null, delta: null, matched: null, missingPnl: j.missing }
  if (j.missing > 0) return { status: 'incomplete', journal: j.sum, broker, delta: null, matched: null, missingPnl: j.missing, counted: j.counted, partialDelta: broker - j.sum }
  const delta = broker - j.sum
  const matched = Math.abs(delta) <= tolerance
  return { status: matched ? 'matched' : 'diverged', journal: j.sum, broker, delta, matched, missingPnl: 0 }
}
