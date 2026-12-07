// SC-015 (SC-R3, owner ruling D2 = A, 2026-12-03): what a round trip came "after" — ONE predicate for every Review
// module, the Discipline Guard's (guard/detect.js lastClosed): the trip of the same account and trading day that CLOSED
// most recently at or before this entry (a close in the same second as the entry counts: a reversal's one fill closes
// and opens; of closes in the same second a loss is kept last, as the guard does). A trip still open at this entry is
// not a result yet, so a trade entered before a loss closed is never "after" it. A trip entered while another position
// of the group was open is still after the latest close; `overlap` marks it so it can be counted apart.
// A pair with a provisional trip on either side is skipped — never bridged to an earlier close. PURE.
// Split ruling (owner, 2026-12-03): the registered "Next trade (entry order)" metric (reentryMetrics.js, V1.6) keeps its
// own rule on Execution › Sequence; every other "after a loss" figure uses this one.
import { resultStats } from './analytics.js'

const median = (xs) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

const byClose = (a, b) => a.exitMs - b.exitMs || (a.grossCents < 0) - (b.grossCents < 0) || (a.tripKey < b.tripKey ? -1 : a.tripKey > b.tripKey ? 1 : 0)

// t: a trip; pool: the trips it may come after (any order; t itself ignored) -> the latest close at or before its entry
export function lastClosedBefore(t, pool) {
  let last = null
  for (const x of pool) if (x !== t && x.exitMs <= t.entryMs && (!last || byClose(last, x) < 0)) last = x
  return last
}
// another position of the pool was open at this entry
export const openAt = (t, pool) => pool.some((x) => x !== t && x.entryMs < t.entryMs && x.exitMs > t.entryMs)

// trips -> [{ prev, t, gapMin, qtyChange, overlap }] in entry order, per account + trading day
export function afterPairs(trips) {
  const groups = new Map()
  for (const t of [...trips].sort((a, b) => a.entryMs - b.entryMs)) {
    const k = `${t.accountLabel}::${t.tradingDay}`
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(t)
  }
  const pairs = []
  for (const list of groups.values()) {
    for (const t of list) {
      const prev = lastClosedBefore(t, list)
      if (!prev || prev.provisional || t.provisional) continue
      pairs.push({ prev, t, gapMin: (t.entryMs - prev.exitMs) / 60000, qtyChange: t.qty - prev.qty, overlap: openAt(t, list) })
    }
  }
  return pairs
}

// Findings' "After a loss vs after a win" rows on this rule (SC-015 Split ruling, 2026-12-03): the same row shape as
// analytics.afterResult — which stays the registered "Next trade (entry order)" pairs (reentryMetrics.js, V1.6) and is
// frozen with the accepted v0.1 pipeline — plus `overlapping`, the pairs entered while another position was open.
export function afterResultClosed(trips) {
  const after = { loss: [], win: [] }
  for (const p of afterPairs(trips)) {
    if (p.prev.grossCents === 0) continue
    after[p.prev.grossCents < 0 ? 'loss' : 'win'].push(p)
  }
  const row = (key, label, xs) => ({
    key, label,
    medianGapMin: median(xs.map((x) => x.gapMin)),
    avgQty: xs.length ? xs.reduce((a, x) => a + x.t.qty, 0) / xs.length : null,
    sizedUp: xs.filter((x) => x.qtyChange > 0).length,
    overlapping: xs.filter((x) => x.overlap).length,
    ...resultStats(xs.map((x) => x.t.grossCents)),
  })
  return [row('loss', 'Next trade after a losing trade', after.loss), row('win', 'Next trade after a winning trade', after.win)]
}
