// Trade Review Lab — retrospective analytics. PURE. Describes what happened; predicts nothing.
//
// Honesty rules (shared with the journal's calibration): every figure carries its sample size; below
// MIN_SAMPLE a comparison is flagged "building"; attempts inside one idea are CORRELATED (one thesis, one
// market move), so attempt comparisons also report how many distinct ideas they come from. P&L is GROSS
// (prices) unless the owner supplied fees; "realized drawdown" is the drop in CLOSED-trade P&L only — never an
// account or intratrade drawdown. Risk in $ / R exists only where the owner typed a planned stop.
// All money is integer cents.
//
// PROVISIONAL round trips (reconstruct.js: same-second opposite-side fills ordered by fill id) have boundaries
// the source cannot prove: two trades may really be one, or one two. Their GROSS stays in every money total
// (it is exact, row by row), but they are left out of everything that counts, orders or sequences round trips:
// win/loss counts and rates, daily realized paths, time of day, losing streaks, after-a-loss, and the attempt
// sequence of any idea that contains one. The Performance report carries nothing that can resolve the order
// (second-resolution timestamps, no sequence numbers), so v0.1 has no way to clear the flag.

import { MIN_SAMPLE } from '../journal/calibration.js'
import { SESSION_WINDOWS } from '../engine/gates.js'
import { REENTRY_GAP_BUCKETS } from './config.js'
import { etMinutesOfMs, etCalendarDayOf } from './time.js'
import { indexTrips } from './reconstruct.js'
import { inconsistentIdeas } from './ideas.js'

export { MIN_SAMPLE }
export const isBuilding = (n) => n < MIN_SAMPLE

const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const median = (xs) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const byExit = (a, b) => a.exitMs - b.exitMs || (a.tripKey < b.tripKey ? -1 : a.tripKey > b.tripKey ? 1 : 0)
const settled = (trips) => trips.filter((t) => !t.provisional)
export const SEQUENCE_UNAVAILABLE = 'contains a provisional round trip (same-second fills ordered by fill id) — attempt order, count and recovery cannot be established'

// Win / loss counts and money stats over gross cents. Scratch (exactly 0) is neither a win nor a loss.
export function resultStats(grossList) {
  const wins = grossList.filter((g) => g > 0)
  const losses = grossList.filter((g) => g < 0)
  const n = grossList.length
  const sumWins = sum(wins)
  const sumLosses = sum(losses)
  const avgWin = wins.length ? sumWins / wins.length : null
  const avgLoss = losses.length ? sumLosses / losses.length : null
  return {
    n,
    wins: wins.length,
    losses: losses.length,
    scratches: n - wins.length - losses.length,
    winRate: n ? wins.length / n : null,
    totalCents: sum(grossList),
    avgCents: n ? sum(grossList) / n : null,
    sumWinsCents: sumWins,
    sumLossesCents: sumLosses,
    avgWinCents: avgWin,
    avgLossCents: avgLoss,
    winLossRatio: avgWin != null && avgLoss != null ? avgWin / Math.abs(avgLoss) : null,
    profitFactor: losses.length ? sumWins / Math.abs(sumLosses) : null, // null = no losing trades (undefined, not infinite)
    largestWinCents: wins.length ? Math.max(...wins) : null,
    largestLossCents: losses.length ? Math.min(...losses) : null,
    building: isBuilding(n),
  }
}

// Realized equity path over CLOSED trades, starting at 0. -> { points, highCents, lowCents, drawdownCents,
// recoveryFromLowCents, closeCents }. drawdown = largest drop from a running peak (the peak starts at 0).
export function realizedPath(tripsInExitOrder) {
  let cum = 0, peak = 0, high = 0, low = 0, dd = 0
  const points = []
  for (const t of tripsInExitOrder) {
    cum += t.grossCents
    points.push({ ms: t.exitMs, cumCents: cum, tripKey: t.tripKey })
    if (cum > peak) peak = cum
    if (cum > high) high = cum
    if (cum < low) low = cum
    if (peak - cum > dd) dd = peak - cum
  }
  return { points, highCents: high, lowCents: low, drawdownCents: dd, recoveryFromLowCents: cum - low, closeCents: cum }
}

// Which fee figures exist. 'report' = a whole-report total the owner supplied; 'days' = every trading day has a
// supplied figure; 'partial' / 'none' otherwise. Fees are never spread across trades.
export function feeCoverage(days, external) {
  const known = days.filter((d) => external.dayFeesCents[d] != null)
  if (external.reportFeesCents != null) return { mode: 'report', feesCents: external.reportFeesCents, knownDays: known.length, days: days.length }
  if (days.length && known.length === days.length) return { mode: 'days', feesCents: sum(known.map((d) => external.dayFeesCents[d])), knownDays: known.length, days: days.length }
  return { mode: known.length ? 'partial' : 'none', feesCents: null, knownDays: known.length, days: days.length }
}

// ---- A. daily performance ----
export function dailyStats(trips, decisions, external) {
  const days = [...new Set(trips.map((t) => t.tradingDay))].sort()
  const firstDayOfIdea = {}
  const tripsByKey = indexTrips(trips)
  for (const idea of Object.values(decisions.ideas)) {
    const first = idea.tripKeys.map((k) => tripsByKey[k]).filter(Boolean).sort((a, b) => a.entryMs - b.entryMs)[0]
    if (first) firstDayOfIdea[idea.id] = first.tradingDay
  }
  return days.map((day) => {
    const dayTrips = trips.filter((t) => t.tradingDay === day).sort(byExit)
    const provisionalTrips = dayTrips.length - settled(dayTrips).length
    const rs = resultStats(settled(dayTrips).map((t) => t.grossCents))
    const grossCents = sum(dayTrips.map((t) => t.grossCents)) // every trade, provisional included (exact source P&L)
    // the realized path is a sequence of closed trades: with a provisional trade in the day it is unknown
    const path = provisionalTrips
      ? { points: [], highCents: null, lowCents: null, drawdownCents: null, recoveryFromLowCents: null, closeCents: null, pathUnavailable: true }
      : { ...realizedPath(dayTrips), pathUnavailable: false }
    const fee = external.dayFeesCents[day]
    const feesCents = fee != null ? fee : null
    return {
      day,
      calendarDaysEt: [...new Set(dayTrips.flatMap((t) => [etCalendarDayOf(t.entryMs), t.calendarDayEt]))].sort(), // ET calendar dates touched
      grossCents,
      feesCents,
      netCents: feesCents != null ? grossCents - feesCents : null,
      sourceRows: sum(dayTrips.map((t) => t.lotUids.length)),
      roundTrips: dayTrips.length,
      provisionalTrips,
      confirmedIdeas: Object.values(firstDayOfIdea).filter((d) => d === day).length,
      wins: rs.wins,
      losses: rs.losses,
      scratches: rs.scratches,
      ...path,
      trips: dayTrips,
    }
  })
}

// ---- D. overview / risk review ----
export function overview(trips, decisions, external) {
  // counts and rates over settled trades only; the money total over every trade
  const rs = { ...resultStats(settled(trips).map((t) => t.grossCents)), totalCents: sum(trips.map((t) => t.grossCents)) }
  const days = [...new Set(trips.map((t) => t.tradingDay))]
  const fees = feeCoverage(days, external)
  const netCents = fees.feesCents != null ? rs.totalCents - fees.feesCents : null

  // Recovery concentration: how few winners paid back all the losses, and the top winner's share of wins.
  const winners = settled(trips).map((t) => t.grossCents).filter((g) => g > 0).sort((a, b) => b - a)
  const lossAbs = Math.abs(rs.sumLossesCents)
  let acc = 0, coverCount = null
  for (let i = 0; i < winners.length; i++) { acc += winners[i]; if (acc >= lossAbs) { coverCount = i + 1; break } }

  const ideas = confirmedIdeaStats(decisions, trips)
  const worstIdea = ideas.filter((i) => !i.sequenceUnavailable && i.grossCents < 0).sort((a, b) => a.grossCents - b.grossCents)[0] || null
  const daily = dailyStats(trips, decisions, external)
  return {
    ...rs,
    tradingDays: days.length,
    roundTrips: trips.length,
    provisionalTrips: trips.length - settled(trips).length,
    fees,
    netCents,
    feesPctOfGross: fees.feesCents != null && rs.totalCents > 0 ? fees.feesCents / rs.totalCents : null,
    winnersToCoverLosses: lossAbs === 0 ? 0 : coverCount, // null = all winners together did not cover the losses
    topWinnerShareOfWins: winners.length ? winners[0] / rs.sumWinsCents : null,
    worstDayDrawdownCents: Math.max(0, ...daily.filter((d) => !d.pathUnavailable).map((d) => d.drawdownCents)),
    drawdownDaysUnavailable: daily.filter((d) => d.pathUnavailable).length,
    confirmedIdeas: ideas.length,
    largestLosingIdea: worstIdea ? { id: worstIdea.id, grossCents: worstIdea.grossCents, attempts: worstIdea.attemptCount } : null,
    ideasWithProvisional: ideas.filter((i) => i.sequenceUnavailable).length, // left out of largestLosingIdea
    unreviewedTrips: trips.filter((t) => !Object.values(decisions.ideas).some((i) => i.tripKeys.includes(t.tripKey))).length,
  }
}

// ---- B. entry-attempt analysis per confirmed idea ----
// plannedRisk: only attempts with a stop the owner typed; a stop on the wrong side of entry is reported, not used.
export function ideaStats(idea, tripsByKey, tripNotes = {}) {
  const trips = idea.tripKeys.map((k) => tripsByKey[k]).filter(Boolean).sort((a, b) => a.entryMs - b.entryMs)
  if (trips.some((t) => t.provisional)) return unsequencedIdeaStats(idea, trips)
  const attempts = trips.map((t, i) => {
    const prev = trips[i - 1]
    const note = tripNotes[t.tripKey] || {}
    let riskCents = null, r = null, stopIssue = null
    if (note.plannedStop != null) {
      const wrongSide = t.direction === 'long' ? note.plannedStop >= t.entryAvg : note.plannedStop <= t.entryAvg
      if (wrongSide) stopIssue = `planned stop ${note.plannedStop} is not on the losing side of entry ${t.entryAvg.toFixed(2)}`
      else {
        riskCents = Math.round(Math.abs(t.entryAvg - note.plannedStop) / t.tick) * t.tickValueCents * t.qty
        r = riskCents > 0 ? t.grossCents / riskCents : null
      }
    }
    return {
      n: i + 1,
      tripKey: t.tripKey,
      grossCents: t.grossCents,
      entryMs: t.entryMs,
      exitMs: t.exitMs,
      qty: t.qty,
      gapMinFromPrev: prev ? (t.entryMs - prev.exitMs) / 60000 : null,
      prevWasLoss: prev ? prev.grossCents < 0 : null,
      riskCents,
      r,
      stopIssue,
    }
  })
  const g = attempts.map((a) => a.grossCents)
  const firstWin = g.findIndex((x) => x > 0)
  const before = firstWin === -1 ? g : g.slice(0, firstWin)
  const priorSum = sum(g.slice(0, -1))
  let cum = 0, worst = 0
  for (const x of g) { cum += x; worst = Math.min(worst, cum) }
  const withRisk = attempts.filter((a) => a.riskCents != null)
  return {
    id: idea.id,
    idea,
    direction: trips[0] ? trips[0].direction : null,
    symbol: trips[0] ? trips[0].symbol : null,
    tradingDay: trips[0] ? trips[0].tradingDay : null,
    attempts,
    attemptCount: attempts.length,
    missingTrips: idea.tripKeys.length - trips.length,
    firstResultCents: g.length ? g[0] : null,
    laterResultsCents: g.slice(1),
    firstWinAttempt: firstWin === -1 ? null : firstWin + 1,
    lossesBeforeFirstWinCents: sum(before.filter((x) => x < 0)),
    noWinner: firstWin === -1,
    grossCents: sum(g), // gross (prices) — fees are never attributed to ideas
    totalLossCents: sum(g.filter((x) => x < 0)),
    worstCumulativeCents: worst, // lowest running realized P&L inside the idea (<= 0)
    finalRecovered: g.length >= 2 && priorSum < 0 ? g[g.length - 1] >= -priorSum : null, // null = no prior loss to recover
    plannedRiskCents: withRisk.length ? sum(withRisk.map((a) => a.riskCents)) : null,
    attemptsWithPlannedStop: withRisk.length,
    provisionalTrips: 0,
    sequenceUnavailable: null,
  }
}

// An idea holding a provisional trade: its trades are listed for inspection (in entry order, NOT numbered as
// attempts), its gross is the plain sum of those trades, and every attempt-sensitive figure is null with the
// reason. Aggregates (ideaSummary, attemptBuckets, reentryAfterLoss, largest losing idea) leave it out.
function unsequencedIdeaStats(idea, trips) {
  return {
    id: idea.id,
    idea,
    direction: trips[0].direction,
    symbol: trips[0].symbol,
    tradingDay: trips[0].tradingDay,
    attempts: trips.map((t) => ({
      n: null, tripKey: t.tripKey, grossCents: t.grossCents, entryMs: t.entryMs, exitMs: t.exitMs, qty: t.qty,
      gapMinFromPrev: null, prevWasLoss: null, riskCents: null, r: null, stopIssue: null,
    })),
    attemptCount: trips.length, // trades listed in the idea, not an established attempt count
    missingTrips: idea.tripKeys.length - trips.length,
    firstResultCents: null,
    laterResultsCents: null,
    firstWinAttempt: null,
    lossesBeforeFirstWinCents: null,
    noWinner: null,
    grossCents: sum(trips.map((t) => t.grossCents)),
    totalLossCents: sum(trips.map((t) => t.grossCents).filter((x) => x < 0)),
    worstCumulativeCents: null,
    finalRecovered: null,
    plannedRiskCents: null,
    attemptsWithPlannedStop: 0,
    provisionalTrips: trips.filter((t) => t.provisional).length,
    sequenceUnavailable: SEQUENCE_UNAVAILABLE,
  }
}

export function confirmedIdeaStats(decisions, trips) {
  const tripsByKey = indexTrips(trips)
  const bad = new Set(inconsistentIdeas(decisions, tripsByKey).map((i) => i.id))
  return Object.values(decisions.ideas)
    .filter((i) => !bad.has(i.id)) // mixed account/contract/direction (loaded package) — reported, not analysed
    .map((i) => ideaStats(i, tripsByKey, decisions.tripNotes))
    .filter((s) => s.attemptCount > 0)
    .sort((a, b) => a.attempts[0].entryMs - b.attempts[0].entryMs)
}

// Answers to "what did my early entries cost?" across CONFIRMED ideas. Descriptive totals only.
export function ideaSummary(allIdeaStats) {
  const ideaStatsList = allIdeaStats.filter((s) => !s.sequenceUnavailable)
  const multi = ideaStatsList.filter((s) => s.attemptCount >= 2)
  const withWinner = ideaStatsList.filter((s) => !s.noWinner)
  const withPriorLoss = ideaStatsList.filter((s) => s.finalRecovered !== null)
  return {
    ideas: ideaStatsList.length,
    multiAttemptIdeas: multi.length,
    attempts: sum(ideaStatsList.map((s) => s.attemptCount)),
    // first attempts that lost, inside ideas the owner kept trading (re-entered)
    firstAttemptLossCents: sum(multi.map((s) => Math.min(0, s.firstResultCents))),
    lossesBeforeFirstWinCents: sum(ideaStatsList.map((s) => s.lossesBeforeFirstWinCents)),
    ideasWithWinner: withWinner.length,
    avgAttemptsToFirstWin: withWinner.length ? sum(withWinner.map((s) => s.firstWinAttempt)) / withWinner.length : null,
    ideasNeverWon: ideaStatsList.length - withWinner.length,
    ideasWithPriorLoss: withPriorLoss.length,
    ideasFinalAttemptRecovered: withPriorLoss.filter((s) => s.finalRecovered).length,
    worstIdeaDownsideCents: ideaStatsList.length ? Math.min(...ideaStatsList.map((s) => s.worstCumulativeCents)) : null,
    grossCents: sum(ideaStatsList.map((s) => s.grossCents)),
    building: isBuilding(ideaStatsList.length),
    excludedIdeas: allIdeaStats.length - ideaStatsList.length,
  }
}

// ---- C. entry timing review ----
// First / second / third-or-later attempts across CONFIRMED ideas (an independent single-trade idea counts as
// a first attempt). `ideas` = distinct ideas contributing — attempts in one idea are not independent evidence.
export function attemptBuckets(allIdeaStats) {
  const ideaStatsList = allIdeaStats.filter((s) => !s.sequenceUnavailable)
  const defs = [
    { key: '1', label: 'First attempt', test: (n) => n === 1 },
    { key: '2', label: 'Second attempt', test: (n) => n === 2 },
    { key: '3+', label: 'Third or later', test: (n) => n >= 3 },
  ]
  return defs.map((d) => {
    const hits = ideaStatsList.flatMap((s) => s.attempts.filter((a) => d.test(a.n)).map((a) => ({ a, id: s.id })))
    return { key: d.key, label: d.label, ideas: new Set(hits.map((h) => h.id)).size, ...resultStats(hits.map((h) => h.a.grossCents)) }
  })
}

// Re-entry after a LOSING attempt inside a confirmed idea, bucketed by minutes from that exit to re-entry.
export function reentryAfterLoss(allIdeaStats) {
  const ideaStatsList = allIdeaStats.filter((s) => !s.sequenceUnavailable)
  const hits = ideaStatsList.flatMap((s) => s.attempts.filter((a) => a.n >= 2 && a.prevWasLoss).map((a) => ({ a, id: s.id })))
  const buckets = REENTRY_GAP_BUCKETS.map((b, i) => {
    const min = i ? REENTRY_GAP_BUCKETS[i - 1].max : 0
    const inB = hits.filter((h) => h.a.gapMinFromPrev >= min && h.a.gapMinFromPrev < b.max)
    return { key: b.key, label: b.label, ideas: new Set(inB.map((h) => h.id)).size, ...resultStats(inB.map((h) => h.a.grossCents)) }
  })
  return { n: hits.length, medianGapMin: median(hits.map((h) => h.a.gapMinFromPrev)), buckets }
}

// Time of day by ET ENTRY time: the cockpit's named session windows (read-only use of the gate config) plus
// clock hours. All settled round trips, not just confirmed ideas (a provisional trade's entry is not known).
export function timeOfDay(trips) {
  const mins = settled(trips).map((t) => ({ t, m: etMinutesOfMs(t.entryMs) }))
  const windows = [...SESSION_WINDOWS.map((w) => ({ key: w.key, label: `${w.key} · ${w.label}`, open: w.open, close: w.close })), { key: 'outside', label: 'Outside named windows' }]
  const byWindow = windows.map((w) => {
    const inW = mins.filter(({ m }) => {
      const hit = SESSION_WINDOWS.find((x) => m >= x.open && m <= x.close)
      return w.key === 'outside' ? !hit : hit && hit.key === w.key
    })
    return { key: w.key, label: w.label, ...resultStats(inW.map(({ t }) => t.grossCents)) }
  })
  const byHour = []
  for (let h = 0; h < 24; h++) {
    const inH = mins.filter(({ m }) => Math.floor(m / 60) === h)
    if (inH.length) byHour.push({ hour: h, label: `${String(h).padStart(2, '0')}:00–${String(h).padStart(2, '0')}:59 ET`, ...resultStats(inH.map(({ t }) => t.grossCents)) })
  }
  return { byWindow, byHour, excludedProvisional: trips.length - mins.length }
}

// Consecutive LOSING round trips within one trading day (and account), in exit order. A provisional trade
// BREAKS a run (its result and its place in the order are not known): runs never join across it.
export function lossStreaks(trips) {
  const streaks = []
  const groups = new Map()
  for (const t of [...trips].sort(byExit)) {
    const k = `${t.accountLabel}::${t.tradingDay}`
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(t)
  }
  for (const list of groups.values()) {
    let run = []
    const flush = () => { if (run.length >= 2) streaks.push({ day: run[0].tradingDay, length: run.length, lossCents: sum(run.map((t) => t.grossCents)), tripKeys: run.map((t) => t.tripKey) }); run = [] }
    for (const t of list) { if (!t.provisional && t.grossCents < 0) run.push(t); else flush() }
    flush()
  }
  streaks.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
  return { maxLength: streaks.length ? Math.max(...streaks.map((s) => s.length)) : (settled(trips).some((t) => t.grossCents < 0) ? 1 : 0), streaks }
}

// Behaviour after a loss vs after a win: the NEXT round trip on the same account and trading day. A pair with a
// provisional trade on either side is skipped (never bridged to the trade after it).
export function afterResult(trips) {
  const groups = new Map()
  for (const t of [...trips].sort((a, b) => a.entryMs - b.entryMs)) {
    const k = `${t.accountLabel}::${t.tradingDay}`
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(t)
  }
  const after = { loss: [], win: [] }
  for (const list of groups.values()) {
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1], t = list[i]
      if (prev.provisional || t.provisional || prev.grossCents === 0) continue
      after[prev.grossCents < 0 ? 'loss' : 'win'].push({ t, gapMin: (t.entryMs - prev.exitMs) / 60000, qtyChange: t.qty - prev.qty })
    }
  }
  const row = (key, label, xs) => ({
    key, label,
    medianGapMin: median(xs.map((x) => x.gapMin)),
    avgQty: xs.length ? sum(xs.map((x) => x.t.qty)) / xs.length : null,
    sizedUp: xs.filter((x) => x.qtyChange > 0).length,
    ...resultStats(xs.map((x) => x.t.grossCents)),
  })
  return [row('loss', 'Next trade after a losing trade', after.loss), row('win', 'Next trade after a winning trade', after.win)]
}
