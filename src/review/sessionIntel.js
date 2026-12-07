// Trade Review Lab — V1.2 SESSION PATTERNS. PURE, deterministic. Describes what happened in each session; predicts
// nothing, recommends nothing, never touches goNoGo, gates or sizing.
//
// A session = one account's ES trading day (18:00 ET roll — the same grouping as lossStreaks / afterResult). Built only
// from the existing engines: realizedPath (the closed-trade P&L path), resultStats (every money / win-loss figure) and
// lossStreaks. Consecutive-trade pairs follow afterResult's rule exactly (nextTradePairs below; equivalence is tested —
// analytics.js itself stays byte-identical to the accepted base). Same honesty rules as analytics.js:
//   * GROSS (prices) only — fees are per day and never spread across trades;
//   * PROVISIONAL round trips (same-second fills, order unproven) break sequences: a session holding one has no
//     realized path (its giveback is withheld and counted), re-entry pairs never bridge one, streaks stop at one;
//   * every figure carries its sample; below MIN_SAMPLE a figure is "building".
//
// Giveback: the drop from the session's best CLOSED-trade P&L (its realized peak, above 0) to where it closed. It is not
// an open-trade or account drawdown, and a session whose path never went above 0 has no peak to give back.

import { realizedPath, resultStats, lossStreaks, isBuilding } from './analytics.js'
import { RAPID_REENTRY_MIN, GIVEBACK_SHARE, LONG_STREAK } from './sessionConfig.js'
import { REENTRY_METRICS, reentryWhen } from './reentryMetrics.js'

const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const byExit = (a, b) => a.exitMs - b.exitMs || (a.tripKey < b.tripKey ? -1 : a.tripKey > b.tripKey ? 1 : 0)

// afterResult's pairs (analytics.js): consecutive round trips in ENTRY order within one account + trading day; a pair
// with a provisional trade on either side is skipped (never bridged). -> [{ prev, t, gapMin, qtyChange }]
export function nextTradePairs(trips) {
  const groups = new Map()
  for (const t of [...trips].sort((a, b) => a.entryMs - b.entryMs)) {
    const k = `${t.accountLabel}::${t.tradingDay}`
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(t)
  }
  const pairs = []
  for (const list of groups.values()) {
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1], t = list[i]
      if (prev.provisional || t.provisional) continue
      pairs.push({ prev, t, gapMin: (t.entryMs - prev.exitMs) / 60000, qtyChange: t.qty - prev.qty })
    }
  }
  return pairs
}

function sessionsOf(trips) {
  const m = new Map()
  for (const t of [...trips].sort(byExit)) {
    const k = `${t.accountLabel}::${t.tradingDay}`
    if (!m.has(k)) m.set(k, { account: t.accountLabel, day: t.tradingDay, trips: [] })
    m.get(k).trips.push(t)
  }
  return [...m.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.account < b.account ? -1 : 1))
}

// One session's realized path and giveback. -> row (pathUnavailable when it holds a provisional trade)
export function sessionGiveback(s) {
  const provisional = s.trips.filter((t) => t.provisional).length
  const base = { account: s.account, day: s.day, trades: s.trips.length, grossCents: sum(s.trips.map((t) => t.grossCents)), provisional }
  if (provisional) return { ...base, pathUnavailable: true, peakCents: null, closeCents: null, givebackCents: null, givebackShare: null, peakAfterTrade: null, tradesAfterPeak: null, afterPeakTripKeys: [] }
  const p = realizedPath(s.trips)
  const peak = p.highCents // >= 0 (the path starts at 0)
  const peakIdx = peak > 0 ? p.points.findIndex((x) => x.cumCents === peak) : -1
  return {
    ...base,
    pathUnavailable: false,
    peakCents: peak,
    closeCents: p.closeCents,
    givebackCents: peak > 0 ? peak - p.closeCents : null,
    givebackShare: peak > 0 ? (peak - p.closeCents) / peak : null,
    peakAfterTrade: peakIdx >= 0 ? peakIdx + 1 : null,
    tradesAfterPeak: peakIdx >= 0 ? s.trips.length - peakIdx - 1 : null,
    afterPeakTripKeys: peakIdx >= 0 ? s.trips.slice(peakIdx + 1).map((t) => t.tripKey) : [],
  }
}

// -> { sessions: [row], summary, reentry, streaks }
export function sessionIntel(trips, { rapidMin = RAPID_REENTRY_MIN, givebackShare = GIVEBACK_SHARE, longStreak = LONG_STREAK } = {}) {
  const sessions = sessionsOf(trips).map(sessionGiveback)
  const withPath = sessions.filter((s) => !s.pathUnavailable)
  const peaked = withPath.filter((s) => s.peakCents > 0)
  const tripsByKey = new Map(trips.map((t) => [t.tripKey, t]))
  const afterPeak = peaked.flatMap((s) => s.afterPeakTripKeys.map((k) => tripsByKey.get(k)))
  const summary = {
    sessions: sessions.length,
    pathUnavailable: sessions.length - withPath.length,
    peakedAboveZero: peaked.length,
    gaveBackMost: peaked.filter((s) => s.givebackShare >= givebackShare).length, // closed >= givebackShare below the peak
    peakedThenRed: peaked.filter((s) => s.closeCents < 0).length, // was up on closed trades, finished below 0
    givebackCents: sum(peaked.map((s) => s.givebackCents)),
    closedAtPeak: peaked.filter((s) => s.givebackCents === 0).length,
    // the round trips taken after each session's best point (what they added or gave back, together)
    afterPeak: resultStats(afterPeak.map((t) => t.grossCents)),
    givebackShareRule: givebackShare,
    building: isBuilding(withPath.length),
  }

  // Re-entry: the next round trip in the same session, by the minutes from the previous exit to its entry.
  const pairs = nextTradePairs(trips)
  const group = (key, label, test) => {
    const xs = pairs.filter(test)
    return { key, label, ...resultStats(xs.map((p) => p.t.grossCents)), sizedUp: xs.filter((p) => p.qtyChange > 0).length }
  }
  const afterLoss = (p) => p.prev.grossCents < 0
  const afterWin = (p) => p.prev.grossCents > 0
  const rapid = (p) => p.gapMin < rapidMin
  // The 'next-trade' metric (reentryMetrics.js): a different metric from Patterns' 'after-close', named apart.
  const L = REENTRY_METRICS['next-trade'].group
  const reentry = {
    metric: 'next-trade',
    rapidMin,
    pairs: pairs.length,
    enteredBeforePrevClosed: pairs.filter((p) => p.gapMin < 0).length, // counted here, left out of 'after-close'
    groups: [
      group('loss-rapid', L('loss', reentryWhen(true, rapidMin)), (p) => afterLoss(p) && rapid(p)),
      group('loss-later', L('loss', reentryWhen(false, rapidMin)), (p) => afterLoss(p) && !rapid(p)),
      group('win-rapid', L('win', reentryWhen(true, rapidMin)), (p) => afterWin(p) && rapid(p)),
      group('win-later', L('win', reentryWhen(false, rapidMin)), (p) => afterWin(p) && !rapid(p)),
    ],
    afterScratch: pairs.filter((p) => p.prev.grossCents === 0).length, // a 0 gross trade is neither (counted only)
  }

  // Loss streaks (lossStreaks: 2+ losing round trips in a row in one session). No "trade after a streak" figure: a run
  // ends, by definition, at a trade that did not lose (or at the session's end), so it could only ever read as a win —
  // a figure that looks like a pattern and is not one (financial review 2026-10-31).
  const ls = lossStreaks(trips)
  const sessionTrips = new Map(sessionsOf(trips).map((s) => [`${s.account}::${s.day}`, s.trips]))
  const endedSession = ls.streaks.filter((st) => {
    const lastKey = st.tripKeys[st.tripKeys.length - 1]
    const list = sessionTrips.get(`${tripsByKey.get(lastKey).accountLabel}::${st.day}`)
    return list[list.length - 1].tripKey === lastKey
  }).length
  const streaks = {
    maxLength: ls.maxLength,
    count: ls.streaks.length,
    long: ls.streaks.filter((s) => s.length >= longStreak).length,
    longStreak,
    lossCents: sum(ls.streaks.map((s) => s.lossCents)),
    list: ls.streaks,
    endedSession, // runs that were the session's last trades
  }
  return { sessions, summary, reentry, streaks }
}
