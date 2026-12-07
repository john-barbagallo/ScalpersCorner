// V2.4 TRADING INTELLIGENCE — SESSIONS: one account label's round trips on one ES trading day (18:00 ET roll, the trip's
// tradingDay from review/time.js tradingDayOf). PURE. Built ONLY from the execution snapshot (review/executionSnapshot.js),
// so every figure equals what Insights › Execution and the Lab say for the same account and day.
//
//   * a session belongs to ONE account label of ONE account history: labels are never combined;
//   * gross is exact (prices × point value of every row, not-counted trips included); a session is COMPLETE only when
//     every round trip in it is counted (boundary proven by the files, or by the owner's flat check) — only complete
//     sessions enter a comparison;
//   * net is per day and only from a supplied figure: the owner's typed day fees, or a one-day broker summary. An
//     estimate (commission rate) is kept apart; a multi-day summary is never split to days; nothing is split to trades.

import { isCounted } from '../review/executionSnapshot.js'
import { symbolRoot } from '../review/performance.js'
import { etMinutesOfMs } from '../review/time.js'
import { GIVEBACK_SHARE } from '../review/sessionConfig.js'

const sum = (xs) => xs.reduce((a, b) => a + b, 0)

export function sessionsOf(block) {
  if (!block || !Array.isArray(block.list)) return []
  const dayRow = new Map((block.days || []).map((d) => [d.day, d]))
  const feeDay = new Map(((block.feeLedger && block.feeLedger.days) || []).map((d) => [d.day, d]))
  const byDay = new Map()
  for (const t of block.list) {
    if (!byDay.has(t.day)) byDay.set(t.day, [])
    byDay.get(t.day).push(t)
  }
  const out = []
  for (const [day, trips] of byDay) {
    trips.sort((a, b) => a.exitMs - b.exitMs || (a.tripKey < b.tripKey ? -1 : 1))
    const counted = trips.filter((t) => isCounted(t.status))
    const roots = [...new Set(trips.map((t) => symbolRoot(t.symbol)))].sort()
    const d = dayRow.get(day) || null
    const f = feeDay.get(day) || null
    const firstEntryMs = Math.min(...trips.map((t) => t.entryMs))
    // net: supplied only. 'net' = typed day fees the snapshot itself accepts; 'summary-day' = a one-day broker summary;
    // 'estimated' = a commission-rate estimate (shown apart, never as net); 'period' = a multi-day summary (not per day)
    let net = { kind: 'unknown', cents: null }
    if (d && d.netCents != null) net = { kind: 'net', cents: d.netCents }
    else if (f && f.provenance === 'actual-period' && f.summaryDayNetCents != null) net = { kind: 'summary-day', cents: f.summaryDayNetCents }
    else if (f && f.provenance === 'actual-period') net = { kind: 'period', cents: null }
    else if (f && f.provenance === 'estimated' && f.estimatedNetCents != null) net = { kind: 'estimated', cents: f.estimatedNetCents }
    const high = d && !d.pathUnavailable ? d.highCents : null
    const giveback = d && !d.pathUnavailable ? d.givebackCents : null
    out.push({
      key: `${block.account}|${day}`,
      account: block.account,
      day,
      trips: trips.map((t) => t.tripKey),
      n: trips.length,
      counted: counted.length,
      complete: counted.length === trips.length,
      notCounted: trips.length - counted.length,
      grossCents: sum(trips.map((t) => t.grossCents)),
      wins: counted.filter((t) => t.grossCents > 0).length,
      losses: counted.filter((t) => t.grossCents < 0).length,
      scratches: counted.filter((t) => t.grossCents === 0).length,
      firstEntryMs,
      lastExitMs: Math.max(...trips.map((t) => t.exitMs)),
      firstEntryEtMin: etMinutesOfMs(firstEntryMs),
      roots,
      net,
      path: high == null ? null : { highCents: high, givebackCents: giveback, gaveBackMost: high > 0 && giveback != null && giveback >= high * GIVEBACK_SHARE, tradesAfterPeak: d.tradesAfterPeak },
      syncIds: trips.map((t) => t.syncId).filter(Boolean),
    })
  }
  return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
}
