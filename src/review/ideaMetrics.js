// Trade Review Lab — idea-level figures and the repeated-attempt study (S7). PURE. Describes what happened; predicts
// and recommends nothing.
//
// Built ONLY on analytics.ideaStats (the accepted per-idea reconstruction): no second P&L engine, no new money
// arithmetic beyond sums / counts of the attempt gross figures it already returns. Definitions are FROZEN as
// IDEA_METRICS_VERSION and registered in docs/cockpit2/TRADE_IDEAS_S7.md — change them only with a new version.
//
// Rules carried over from analytics.js: money is integer gross cents (prices); fees are typed per TRADING DAY and are
// never split across trades or ideas, so idea net P&L is unavailable (null + reason), never estimated; per-attempt R
// values are never added up into an "idea R" (no accepted risk-normalisation contract); an idea holding a provisional
// round trip has no established attempt order and is left out of every attempt-sensitive figure; every group carries
// its count of distinct IDEAS (the unit of evidence here) and a "building" flag below MIN_SAMPLE.
//
// Discipline: nothing here is read by the Session Check. Three attempts in one idea remain three trades there.

import { isBuilding } from './analytics.js'
import { etMinutesOfMs } from './time.js'
import { inTradingWindow } from '../session/marketCalendar.js'
import { REENTRY_GAP_BUCKETS } from './config.js'
import { setupFoldKey } from '../journal/setupKey.js'

export const IDEA_METRICS_VERSION = 'IDEA-METRICS-1'
export const NET_UNAVAILABLE = 'fees are typed per trading day, not per trade — a day’s fee is never split across trades or ideas'
export const IDEA_R_UNAVAILABLE = 'no accepted definition of risk for an idea — per-attempt R values are not added up'
export const WAITING_FOR_TRADES = 'some of its trades are not imported yet — the attempt order cannot be established'
// "Rapid" re-entry = the first re-entry gap bucket (config.REENTRY_GAP_BUCKETS, < 2 min). Frozen with the version.
export const RAPID_REENTRY_MIN = REENTRY_GAP_BUCKETS[0].max

const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const median = (xs) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

// One confirmed idea, from its ideaStats. tripsByKey supplies maxPosition (reconstruct.js). -> IdeaDetail
export function ideaDetail(stats, tripsByKey) {
  const trips = stats.attempts.map((a) => tripsByKey[a.tripKey]).filter(Boolean)
  const largest = trips.length ? Math.max(...trips.map((t) => t.maxPosition ?? t.qty)) : null
  const base = {
    id: stats.id,
    direction: stats.direction,
    symbol: stats.symbol,
    tradingDay: stats.tradingDay,
    firstEntryMs: stats.attempts.length ? Math.min(...stats.attempts.map((a) => a.entryMs)) : null,
    attempts: stats.attemptCount,
    sessionCheckTrades: stats.attemptCount, // every attempt is its own trade for the 3-trade / 2-loss limits
    grossCents: stats.grossCents,
    knownFeesCents: null,
    netCents: null,
    netUnavailable: NET_UNAVAILABLE,
    ideaR: null,
    ideaRUnavailable: IDEA_R_UNAVAILABLE,
    largestPosition: largest,
    // an attempt order exists only when every trade is imported and none is provisional
    sequenced: !stats.sequenceUnavailable && !stats.missingTrips,
  }
  if (!base.sequenced) {
    return { ...base, winningAttempts: null, losingAttempts: null, scratchAttempts: null, firstResultCents: null, laterResultsCents: null, cumulativeCents: null, lossesBeforeFinalCents: null, unsuccessfulCostCents: null, gapsMin: null, elapsedMin: null, reason: stats.sequenceUnavailable || WAITING_FOR_TRADES }
  }
  const g = stats.attempts.map((a) => a.grossCents)
  let run = 0
  const cumulativeCents = g.map((x) => (run += x))
  const lastExit = Math.max(...stats.attempts.map((a) => a.exitMs))
  return {
    ...base,
    winningAttempts: g.filter((x) => x > 0).length,
    losingAttempts: g.filter((x) => x < 0).length,
    scratchAttempts: g.filter((x) => x === 0).length,
    firstResultCents: g[0],
    laterResultsCents: g.slice(1),
    cumulativeCents,
    lossesBeforeFinalCents: sum(g.slice(0, -1).filter((x) => x < 0)), // gross losses of every attempt before the last
    unsuccessfulCostCents: sum(g.filter((x) => x < 0)), // gross; the fee-adjusted cost is unavailable (NET_UNAVAILABLE)
    gapsMin: stats.attempts.slice(1).map((a) => a.gapMinFromPrev),
    elapsedMin: (lastExit - base.firstEntryMs) / 60000,
    reason: null,
  }
}

// A group of ideas (details) -> the descriptive row every study table uses.
function groupRow(key, label, details) {
  const n = details.length
  const firstWins = details.filter((d) => d.firstResultCents > 0).length
  const multi = details.filter((d) => d.attempts >= 2)
  const total = sum(details.map((d) => d.grossCents))
  return {
    key, label,
    ideas: n,
    attempts: sum(details.map((d) => d.attempts)),
    multiAttemptIdeas: multi.length,
    avgAttempts: n ? sum(details.map((d) => d.attempts)) / n : null,
    firstAttemptWinRate: n ? firstWins / n : null,
    ideaWinRate: n ? details.filter((d) => d.grossCents > 0).length / n : null,
    totalCents: total,
    avgCents: n ? total / n : null,
    building: isBuilding(n),
  }
}

// The repeated-attempt study over CONFIRMED, sequenced ideas (allIdeaStats = analytics.confirmedIdeaStats).
export function reentryStudy(allIdeaStats, tripsByKey) {
  const all = allIdeaStats.map((s) => ideaDetail(s, tripsByKey))
  const ds = all.filter((d) => d.sequenced)
  const seqIds = new Set(ds.map((d) => d.id))
  const seqStats = allIdeaStats.filter((s) => seqIds.has(s.id))
  const multi = ds.filter((d) => d.attempts >= 2)

  // Q1 first-attempt success
  const q1 = { ideas: ds.length, firstAttemptWins: ds.filter((d) => d.firstResultCents > 0).length, rate: ds.length ? ds.filter((d) => d.firstResultCents > 0).length / ds.length : null, building: isBuilding(ds.length) }

  // Q2 did the SECOND attempt raise the idea's running total? (= attempt 2 gross > 0)
  const second = multi.map((d) => d.cumulativeCents[1] - d.cumulativeCents[0])
  const q2 = { ideas: multi.length, improved: second.filter((x) => x > 0).length, worsened: second.filter((x) => x < 0).length, unchanged: second.filter((x) => x === 0).length, building: isBuilding(multi.length) }

  // Q3 running idea total after attempt 1, 2, 3 — among ideas that reached that attempt
  const q3 = [1, 2, 3].map((k) => {
    const reached = ds.filter((d) => d.attempts >= k).map((d) => d.cumulativeCents[k - 1])
    return { key: String(k), label: `After attempt ${k}`, ideas: reached.length, aboveZero: reached.filter((x) => x > 0).length, totalCents: sum(reached), avgCents: reached.length ? sum(reached) / reached.length : null, building: isBuilding(reached.length) }
  })
  // ... and whether continuing past the first attempt left the idea better or worse than stopping there
  const continued = multi.map((d) => d.grossCents - d.firstResultCents)
  const q3b = { ideas: multi.length, better: continued.filter((x) => x > 0).length, worse: continued.filter((x) => x < 0).length, same: continued.filter((x) => x === 0).length, totalLaterCents: sum(continued), building: isBuilding(multi.length) }

  // Q4 gross loss taken before the attempt that finally won (ideas whose first winner was attempt 2 or later)
  // ... and, so the line cannot read as "re-entering pays off", the re-entered ideas that never won at all
  const lateWin = seqStats.filter((s) => s.firstWinAttempt >= 2)
  const neverWon = multi.filter((d) => d.winningAttempts === 0)
  const q4 = { ideas: lateWin.length, totalCents: sum(lateWin.map((s) => s.lossesBeforeFirstWinCents)), medianCents: median(lateWin.map((s) => s.lossesBeforeFirstWinCents)), building: isBuilding(lateWin.length), neverWonIdeas: neverWon.length, neverWonCents: sum(neverWon.map((d) => d.grossCents)) }

  // Q5 / Q6 time from a LOSING exit to the re-entry; rapid (< RAPID_REENTRY_MIN) vs later, by the re-entry's result
  // and by the whole idea's result (an idea counts as "rapid" if ANY re-entry after a loss in it was rapid)
  const afterLoss = seqStats.flatMap((s) => s.attempts.filter((a) => a.n >= 2 && a.prevWasLoss).map((a) => ({ id: s.id, a })))
  const rapid = afterLoss.filter((h) => h.a.gapMinFromPrev < RAPID_REENTRY_MIN)
  const later = afterLoss.filter((h) => h.a.gapMinFromPrev >= RAPID_REENTRY_MIN)
  const reRow = (key, label, hits) => {
    const g = hits.map((h) => h.a.grossCents)
    return { key, label, reentries: hits.length, ideas: new Set(hits.map((h) => h.id)).size, wins: g.filter((x) => x > 0).length, totalCents: sum(g), avgCents: g.length ? sum(g) / g.length : null, building: isBuilding(new Set(hits.map((h) => h.id)).size) }
  }
  const rapidIds = new Set(rapid.map((h) => h.id))
  const lossReentryIds = new Set(afterLoss.map((h) => h.id))
  const q5 = { reentries: afterLoss.length, medianGapMin: median(afterLoss.map((h) => h.a.gapMinFromPrev)) }
  const q6 = {
    byReentry: [reRow('rapid', `Re-entered in under ${RAPID_REENTRY_MIN} min`, rapid), reRow('later', `Re-entered after ${RAPID_REENTRY_MIN} min or more`, later)],
    byIdea: [
      groupRow('rapid', 'Ideas with a rapid re-entry after a loss', ds.filter((d) => rapidIds.has(d.id))),
      groupRow('later', 'Ideas whose re-entries after a loss were all slower', ds.filter((d) => lossReentryIds.has(d.id) && !rapidIds.has(d.id))),
    ],
  }

  // Q7 long vs short
  const q7 = ['long', 'short'].map((dir) => groupRow(dir, dir === 'long' ? 'Long ideas' : 'Short ideas', ds.filter((d) => String(d.direction).toLowerCase() === dir)))

  // Q8 time of day of the idea's FIRST entry: the current session window (SW-3, owner-selected — not optimized) on the
  // market calendar, and the ET clock hour
  const win = (d) => inTradingWindow(d.firstEntryMs)
  const q8 = {
    window: [
      groupRow('in', 'Started inside the session window', ds.filter((d) => win(d) === true)),
      groupRow('out', 'Started outside it', ds.filter((d) => win(d) === false)),
      groupRow('unknown', 'Calendar cannot say', ds.filter((d) => win(d) === null)),
    ].filter((r) => r.key !== 'unknown' || r.ideas),
    hour: [...new Set(ds.map((d) => Math.floor(etMinutesOfMs(d.firstEntryMs) / 60)))].sort((a, b) => a - b)
      .map((h) => groupRow(String(h), `${String(h).padStart(2, '0')}:00–${String(h).padStart(2, '0')}:59`, ds.filter((d) => Math.floor(etMinutesOfMs(d.firstEntryMs) / 60) === h))),
  }

  // Q9 by the setup tag the owner typed (trimmed, case-insensitive; the first spelling seen is shown). Blank = not recorded.
  const tagOf = (s) => String(s.idea.setupTag ?? '').trim().replace(/\s+/g, ' ')
  const tags = new Map()
  for (const s of seqStats) {
    const t = tagOf(s), k = setupFoldKey(t) // SC-035: the one fold (same result as before: trimmed, spaces collapsed, lower case)
    if (!tags.has(k)) tags.set(k, { label: t || 'Not recorded', ids: new Set() })
    tags.get(k).ids.add(s.id)
  }
  const q9 = [...tags.entries()].sort((a, b) => (a[0] === '') - (b[0] === '') || (a[0] < b[0] ? -1 : 1))
    .map(([k, v]) => groupRow(k ? `tag:${k}` : 'none', v.label, ds.filter((d) => v.ids.has(d.id))))

  // Q10 over time: calendar month of the idea's trading day
  const months = [...new Set(ds.map((d) => String(d.tradingDay).slice(0, 7)))].sort()
  const q10 = months.map((m) => groupRow(m, m, ds.filter((d) => String(d.tradingDay).slice(0, 7) === m)))

  return {
    version: IDEA_METRICS_VERSION,
    ideas: ds.length,
    excludedIdeas: all.length - ds.length, // provisional round trip or a trade not imported: no attempt order
    building: isBuilding(ds.length),
    q1, q2, q3, q3b, q4, q5, q6, q7, q8, q9, q10,
  }
}
