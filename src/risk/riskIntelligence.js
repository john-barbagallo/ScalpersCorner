// RISK INTELLIGENCE — discipline and risk read from the evidence the owner has (Session Management & Risk Intelligence
// V1, Insights). PURE: no React, no network. DESCRIBES what happened; no forecasts, no advice, no "edge", no enforcement.
//
// Evidence, and what each figure may claim:
//   * DECLARATIONS (sessions/{tradeDate}, confirmed by the owner) are the only source of a session's full trade and loss
//     counts: limit figures come from them alone ("your declarations");
//   * the JOURNAL may be incomplete: figures read from its records (trades past a limit, streaks, drawdowns) describe the
//     RECORDED trades — a lower bound of what happened, said so;
//   * money and R figures use the same trusted records as Performance and Calibration (trustedEntries): unverified broker
//     records and CSV round trips stay out and are counted;
//   * planned risk exists only where a stop was recorded (a manual trade's stop -> riskUsd and R from the stop); the risk
//     slice and budget exist only for sessions whose plan states a balance (user-entered, illustrative — never a firm's
//     drawdown limit);
//   * rule adherence is read from MANUAL trades and CONFIRMED CSV trips, where the Yes/No answer is required; a Log trade
//     outcome's answer may be the form's default, so those are counted and left out;
//   * a CSV round trip counts only once the owner confirmed it (journal/csvConfirmState.js); its stop is planned risk too;
//   * below MIN_SAMPLE every block is flagged "building". Reps before judgment.
// Nothing here decides or changes a gate, a count or a size.

import { trustedEntries, gradedTrades, MIN_SAMPLE } from '../journal/calibration.js'
import { point, chrono, rangeBounds, streaks, rBlock } from '../journal/performance.js'
import { tradeDateOf, recordKind } from '../journal/journalView.js'
import { toCents } from '../journal/manualTrade.js'
import { isCountableCsv, hasRequiredAdherence, plannedRiskUsdOf, csvAwaiting } from '../journal/csvConfirmState.js'
import { sourceMix } from '../journal/sourceMix.js'
import { outcomeSign } from '../journal/outcomeSign.js'
import { sessionRows, journalDayOf } from '../session/sessionReconcile.js'

export { MIN_SAMPLE }
// a loss beyond the planned 1R by more than this share of R (slippage, a moved or missing stop) is flagged
export const BEYOND_PLAN_TOLERANCE_R = 0.1
// a trade's stop risk above the session's risk slice by more than this share is flagged as above the slice
export const SLICE_TOLERANCE = 0.1

const inBounds = (d, b) => Boolean(d) && (!b.from || d >= b.from) && (!b.to || d <= b.to)
const sum = (xs) => xs.reduce((a, x) => a + x, 0)

// a record's ENTRY time where it is known (a manual trade's ts is its exit), else its timestamp
const entryMs = (p) => { const e = p.entry || {}; const t = Date.parse((e.manual && e.manual.entryTs) || (e.roundTrip && e.roundTrip.entryTs) || p.ts || ''); return Number.isFinite(t) ? t : null }
const byEntry = (a, b) => { const x = entryMs(a), y = entryMs(b); return x != null && y != null && x !== y ? x - y : chrono(a, b) }
// trades of one date in ENTRY order -> those past the trade limit and those after the loss limit
function pastLimits(rows, limits) {
  const ordered = rows.slice().sort(byEntry)
  const pastTrade = [], afterLoss = []
  let losses = 0
  ordered.forEach((p, i) => {
    if (i >= limits.maxTrades) pastTrade.push(p)
    if (losses >= limits.maxLosses) afterLoss.push(p)
    if (outcomeSign(p).sign < 0) losses++ // SC-014: the recorded P&L decides, else R
  })
  return { pastTrade, afterLoss }
}

// sessions: { [tradeDate]: sessionDoc } · limits: config.gates.lossLimit · riskPct: config.sizing.riskPct
export function riskIntelligence({ entries = [], sessions = {}, csvDays = null, limits, riskPct, range = { preset: 'all' }, today } = {}) {
  const bounds = rangeBounds(range, today)
  const { trusted, unverified, csvExcluded } = trustedEntries(entries)
  const pts = gradedTrades(trusted).map(point).filter((p) => !(bounds.from || bounds.to) || inBounds(p.date, bounds)).sort(chrono)
  // every recorded trade except CSV round trips the owner has not confirmed (an unconfirmed one may duplicate a trade
  // also entered by hand — fin L4; a confirmation is checked against the manual trades, journal/csvConfirm.js)
  const allGraded = gradedTrades(entries).filter((e) => recordKind(e) !== 'csv' || isCountableCsv(e, entries)).map(point).filter((p) => !(bounds.from || bounds.to) || inBounds(p.date, bounds))

  // --- 1. completeness: every trade date with activity, and whether the owner declared it ------------------------------
  const rows = sessionRows({ entries, sessions, csvDays, from: bounds.from, to: bounds.to, limit: 10000 })
  const declared = rows.filter((r) => r.status === 'complete' || r.status === 'attention')
  const completeness = {
    dates: rows.length, declared: declared.length, attention: rows.filter((r) => r.status === 'attention').length,
    notDeclared: rows.filter((r) => r.status === 'not-declared' || r.status === 'reopened').length,
    share: rows.length ? declared.length / rows.length : null,
  }

  // --- 2. limits: from the DECLARATIONS only (the full counts) ----------------------------------------------------------
  const decl = declared.map((r) => ({ date: r.date, ...r.session.declaration }))
  const limitsBlock = {
    declared: decl.length,
    atTradeLimit: decl.filter((d) => d.trades === limits.maxTrades).length,
    overTradeLimit: decl.filter((d) => d.trades > limits.maxTrades).map((d) => ({ date: d.date, trades: d.trades })),
    stoppedByLosses: decl.filter((d) => d.losses === limits.maxLosses).length,
    overLossLimit: decl.filter((d) => d.losses > limits.maxLosses).map((d) => ({ date: d.date, losses: d.losses })),
    withinLimits: decl.filter((d) => d.trades <= limits.maxTrades && d.losses <= limits.maxLosses).length,
    building: decl.length < MIN_SAMPLE,
  }

  // --- 3. trades RECORDED past a limit (Journal, every provenance; a lower bound) --------------------------------------
  const byDate = new Map()
  for (const p of allGraded) { if (!p.date) continue; if (!byDate.has(p.date)) byDate.set(p.date, []); byDate.get(p.date).push(p) }
  const past = { pastTradeLimit: [], afterLossLimit: [] }
  for (const [date, g] of byDate) {
    const { pastTrade, afterLoss } = pastLimits(g, limits)
    for (const p of pastTrade) past.pastTradeLimit.push({ date, p })
    for (const p of afterLoss) past.afterLossLimit.push({ date, p })
  }
  const trustedSet = new Set(trusted)
  const outcomeOf = (xs) => {
    const tr = xs.filter((x) => trustedSet.has(x.p.entry))
    const rs = tr.map((x) => x.p.r).filter((r) => r != null), us = tr.map((x) => x.p.pnl).filter((v) => v != null)
    return { n: xs.length, dates: [...new Set(xs.map((x) => x.date))].sort(), nR: rs.length, totalR: rs.length ? Math.round(sum(rs) * 100) / 100 : null, nUsd: us.length, netCents: us.length ? sum(us.map(toCents)) : null }
  }
  const recordedPastLimits = { pastTradeLimit: outcomeOf(past.pastTradeLimit), afterLossLimit: outcomeOf(past.afterLossLimit) }

  // --- 4. rule adherence (manual trades and confirmed CSV trips: a required Yes/No) ------------------------------------
  const manual = pts.filter((p) => hasRequiredAdherence(p.entry))
  const followed = manual.filter((p) => p.entry.outcome.ruleAdherence === true), broke = manual.filter((p) => p.entry.outcome.ruleAdherence === false)
  const adherence = {
    n: followed.length + broke.length, followed: followed.length, broke: broke.length,
    share: followed.length + broke.length ? followed.length / (followed.length + broke.length) : null,
    followedR: rBlock(followed), brokeR: rBlock(broke),
    loggedLeftOut: pts.length - manual.length, building: followed.length + broke.length < MIN_SAMPLE,
  }

  // --- 5. streaks: trades (recorded) and sessions (net of the recorded trusted trades) ---------------------------------
  const dayNet = new Map()
  for (const p of pts) if (p.date && p.pnl != null) dayNet.set(p.date, (dayNet.get(p.date) || 0) + toCents(p.pnl))
  const days = [...dayNet.keys()].sort()
  let curLoseDays = 0, longestLoseDays = 0
  for (const d of days) { curLoseDays = dayNet.get(d) < 0 ? curLoseDays + 1 : 0; longestLoseDays = Math.max(longestLoseDays, curLoseDays) }
  const tradeStreaks = streaks(pts)
  const streakBlock = { longestLosingTrades: tradeStreaks.longestLoss, current: tradeStreaks.current, longestLosingSessions: longestLoseDays, currentLosingSessions: curLoseDays, sessions: days.length }

  // --- 6. drawdowns: session close-to-close ($) and trade-by-trade (R) --------------------------------------------------
  let cum = 0, peak = 0, dd = 0, ddFrom = null, ddTo = null, peakDate = null, worst = null
  for (const d of days) {
    const c = dayNet.get(d)
    if (!worst || c < worst.cents) worst = { date: d, cents: c }
    cum += c
    if (cum > peak) { peak = cum; peakDate = d }
    if (peak - cum > dd) { dd = peak - cum; ddFrom = peakDate; ddTo = d }
  }
  let rc = 0, rPeak = 0, rDd = 0
  const rPts = pts.filter((p) => p.r != null)
  for (const p of rPts) { rc += p.r; if (rc > rPeak) rPeak = rc; if (rPeak - rc > rDd) rDd = rPeak - rc }
  const drawdown = {
    sessions: days.length, maxCents: days.length ? dd : null, from: ddFrom, to: ddTo, currentCents: days.length ? peak - cum : null,
    worstSession: worst && worst.cents < 0 ? worst : null,
    nR: rPts.length, maxR: rPts.length ? Math.round(rDd * 100) / 100 : null, currentR: rPts.length ? Math.round((rPeak - rc) * 100) / 100 : null,
    grossOnly: pts.filter((p) => p.pnl != null && p.gross).length,
    building: days.length < MIN_SAMPLE,
  }

  // --- 7. planned vs realized: trades with a recorded stop (planned risk = 1R) ------------------------------------------
  const planned = manual.filter((p) => plannedRiskUsdOf(p.entry) != null && p.r != null)
  const beyond = planned.filter((p) => p.r < -1 - BEYOND_PLAN_TOLERANCE_R)
  const losers = planned.filter((p) => outcomeSign(p).sign < 0) // SC-014: lost money (else R < 0 when no P&L)
  const plannedVsRealized = {
    n: planned.length,
    plannedRiskCents: planned.length ? sum(planned.map((p) => toCents(plannedRiskUsdOf(p.entry)))) : null,
    // realized money only on the NET basis: a gross-only trade (fees not entered) is left out and counted (fin M2)
    realizedCents: planned.filter((p) => p.pnl != null && !p.gross).length ? sum(planned.filter((p) => p.pnl != null && !p.gross).map((p) => toCents(p.pnl))) : null,
    realizedN: planned.filter((p) => p.pnl != null && !p.gross).length,
    grossOnlyLeftOut: planned.filter((p) => p.pnl != null && p.gross).length,
    r: rBlock(planned),
    losers: losers.length, beyondPlan: beyond.map((p) => ({ date: p.date, r: p.r, id: p.id })),
    avgLoserR: losers.length ? Math.round((sum(losers.map((p) => p.r)) / losers.length) * 100) / 100 : null,
    withoutStop: pts.length - planned.length,
    building: planned.length < MIN_SAMPLE,
  }

  // --- 8. risk use: sessions whose PLAN states a balance -> slice per trade, budget per session -------------------------
  const sliceRows = []
  for (const r of rows) {
    const bal = r.session && r.session.plan && Number.isSafeInteger(r.session.plan.balanceCents) && r.session.plan.balanceCents > 0 ? r.session.plan.balanceCents : null
    if (bal == null) continue
    const slice = Math.round(bal * riskPct)
    const budget = slice * limits.maxLosses
    const trades = pts.filter((p) => p.date === r.date)
    // the Journal's figure only when EVERY trusted trade of the date has a NET P&L (never gross / unknown basis mixed in)
    // every TRUSTED record of the date, graded or not: a record still waiting for its outcome keeps the day not-net
    const jd = journalDayOf(trusted, r.date)
    const netCents = jd.netComplete && jd.pending === 0 ? jd.netCents : null
    const declaredNet = r.session.declaration && r.session.declaration.status === 'complete' ? r.session.declaration.netCents : null
    const realized = declaredNet != null ? declaredNet : netCents
    const aboveSlice = trades.filter((p) => plannedRiskUsdOf(p.entry) != null && toCents(plannedRiskUsdOf(p.entry)) > slice * (1 + SLICE_TOLERANCE))
    sliceRows.push({
      date: r.date, balanceCents: bal, sliceCents: slice, budgetCents: budget,
      realizedCents: realized, realizedFrom: declaredNet != null ? 'declared' : netCents != null ? 'journal' : trades.length ? 'not-net' : null,
      used: realized == null ? null : realized < 0 ? -realized / budget : 0,
      overBudget: realized == null ? null : realized < -budget, aboveSlice: aboveSlice.length,
    })
  }
  const riskUse = { sessions: sliceRows.length, rows: sliceRows, overBudget: sliceRows.filter((x) => x.overBudget).length, tradesAboveSlice: sum(sliceRows.map((x) => x.aboveSlice)), building: sliceRows.length < MIN_SAMPLE }

  return {
    bounds, minSample: MIN_SAMPLE, limits: { ...limits }, riskPct,
    scope: { trades: pts.length, unverified: gradedTrades(unverified).length, csvExcluded: csvAwaiting(csvExcluded, entries).length, mix: sourceMix(pts.map((p) => p.entry)), allRecorded: allGraded.length },
    completeness, limitsBlock, recordedPastLimits, adherence, streaks: streakBlock, drawdown, plannedVsRealized, riskUse,
    rows,
  }
}

// trade date of a record (re-exported for the panel's links)
export { tradeDateOf }
