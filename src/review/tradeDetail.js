// Trade Review Lab — TRADE DETAIL (read-only). PURE. Gathers what the Lab ALREADY knows about one reconstructed round
// trip into one record for the detail panel. Nothing here pairs fills, prices a trade or splits a fee: every figure is
// an existing field of the accepted reconstruction (reconstruct.js), an existing per-trip measure
// (performanceAnalytics.js tripMeasures: points per contract, holding time) or an existing daily figure (analytics.js
// dailyStats). Net per trade is never computed: fees are typed per trading day. The one case where a trade's net is
// known without splitting anything — the only trade of its trading day, with that day's fee typed — reuses the day's
// own net, and says so.

import { tripMeasures, ideaIndex } from './performanceAnalytics.js'
import { TRIP_TEXT_FIELDS, TRIP_TRISTATE_FIELDS } from './ideas.js'
import { tradingDayOf, etCalendarDayOf } from './time.js'
import { contractMonthOf } from '../instruments/registry.js'

// 'ESZ6' -> { root: 'ES', month: 'December', year: 2026 } — any registry root, in a month the exchange lists for it
// (instruments/registry.js contractMonthOf: one-digit year = the first year ending in that digit whose contract month is
// not before the trade's ET month). Anything else -> null (the symbol is still shown exactly as the CSV wrote it).
export function contractOf(symbol, tradeMs) {
  if (!Number.isFinite(tradeMs)) return null
  return contractMonthOf(symbol, etCalendarDayOf(tradeMs))
}

const NOTE_LABELS = {
  entryReason: 'Entry reason', screenshotRef: 'Screenshot reference', note: 'Note',
  plannedStop: 'Planned stop',
  waitedForConfirmation: 'Waited for confirmation', stopMoved: 'Stop moved', reentryPlanned: 'Re-entry planned', followedRules: 'Followed rules',
}

// Does any OTHER trip of the history (any account label: fees are typed per day, not per account) have a fill on this
// trip's exit trading day? (A trip entered before the 18:00 roll, or with an early partial exit, pays fees that day.)
function fillsOnDayFromOthers(trips, trip) {
  return trips.some((t) => t !== trip && t.legs.some((l) => tradingDayOf(l.ms) === trip.tradingDay))
}

// lab = deriveLab(state); state = the Lab state. -> null when the trade is not in THIS history.
export function tradeDetail(lab, state, tripKey) {
  const trip = lab.tripsByKey[tripKey]
  if (!trip) return null
  const decisions = state.decisions
  const m = tripMeasures(trip, decisions.tripNotes, ideaIndex(decisions))
  const long = trip.direction === 'long'

  // fills of this trip in time order (a fill crossing flat appears as its leg inside this trip only)
  const fills = trip.legs.map((l) => ({ id: l.id, side: l.side, qty: l.qty, price: l.price, ms: l.ms, opening: (l.side === 'buy') === long }))

  // idea: only a CONFIRMED idea is an association; attempt number from the existing idea statistics
  let idea = null
  if (m.ideaId) {
    const s = lab.analytics ? lab.analytics.ideas.find((x) => x.id === m.ideaId) : null
    const a = s && !s.sequenceUnavailable ? s.attempts.find((x) => x.tripKey === tripKey) : null
    const raw = decisions.ideas[m.ideaId]
    idea = { id: m.ideaId, attempt: a ? a.n : null, attempts: raw ? raw.tripKeys.length : null, sequenceUnavailable: Boolean(s && s.sequenceUnavailable) }
  }

  // the trader's own notes on this trade, exactly as typed (empty fields left out)
  const n = decisions.tripNotes[tripKey] || {}
  const notes = [...TRIP_TEXT_FIELDS, 'plannedStop', ...TRIP_TRISTATE_FIELDS].filter((f) => n[f] != null && n[f] !== '').map((f) => ({ field: f, label: NOTE_LABELS[f], value: n[f] }))

  // fees / net: per trading day only. The day's own figures (dailyStats, unchanged) — reconciled histories only.
  let net
  if (!lab.analytics) net = { state: 'unreconciled', text: 'withheld: reconciliation has not passed' }
  else {
    const day = lab.analytics.daily.find((d) => d.day === trip.tradingDay)
    if (!day || day.feesCents == null) net = { state: 'no-fee', text: `fees are typed per trading day; none typed for ${trip.tradingDay}` }
    else if (day.roundTrips === 1 && !fillsOnDayFromOthers(lab.trips, trip) && trip.entryTradingDay === trip.tradingDay && !trip.exitsSpanDays) {
      // the day's fee can only belong to this trade when EVERY fill on that trading day is this trade's and all of its
      // fills are on that day (financial review 2026-10-18)
      net = { state: 'only-trade', netCents: day.netCents, feesCents: day.feesCents, text: `every fill of trading day ${trip.tradingDay} belongs to this trade, so the day's net is this trade's${trip.provisional ? ' (a provisional trade: its gross is exact, the order of its fills is not proven)' : ''}` }
    } else if (new Set(lab.trips.filter((t) => t.legs.some((l) => tradingDayOf(l.ms) === trip.tradingDay)).map((t) => t.accountLabel)).size > 1) {
      // the day's fee and net cover EVERY account of this history (dailyStats is per day, not per account): never shown
      // as this account's figure (combined financial review 2026-10-18)
      net = { state: 'shared', dayNetCents: null, feesCents: day.feesCents, trades: day.roundTrips, crossAccount: true, text: `fees are typed per trading day and never split across trades; ${trip.tradingDay} has trades in more than one account, and that day's net covers all of them, so it is not shown here` }
    } else if (day.roundTrips === 1) {
      net = { state: 'shared', dayNetCents: day.netCents, feesCents: day.feesCents, trades: 1, text: `fees are typed per trading day and never split across trades; ${trip.entryTradingDay !== trip.tradingDay || trip.exitsSpanDays ? 'this trade has fills on another trading day' : `another trade has fills on ${trip.tradingDay}`}` }
    } else net = { state: 'shared', dayNetCents: day.netCents, feesCents: day.feesCents, trades: day.roundTrips, text: `fees are typed per trading day and never split across trades; ${trip.tradingDay} had ${day.roundTrips} trades` }
  }

  const importsById = Object.fromEntries(state.imports.map((i) => [i.importId, i]))
  const files = [...new Set(trip.sourceLines.map((s) => s.importId))].map((id) => {
    const i = importsById[id] || {}
    return { importId: id, fileName: i.fileName || trip.sourceLines.find((s) => s.importId === id).fileName, timeZone: i.timeZone || null, lines: trip.sourceLines.filter((s) => s.importId === id).map((s) => s.line) }
  })

  return {
    tripKey,
    account: trip.accountLabel,
    symbol: trip.symbol,
    root: m.root,
    contract: contractOf(trip.symbol, trip.entryMs),
    tick: trip.tick,
    tickValueCents: trip.tickValueCents,
    direction: trip.direction,
    qty: trip.qty,
    maxPosition: trip.maxPosition,
    entryMs: trip.entryMs,
    exitMs: trip.exitMs,
    entryTradingDay: trip.entryTradingDay,
    exitTradingDay: trip.tradingDay,
    entryAvg: trip.entryAvg,
    exitAvg: trip.exitAvg,
    fills,
    openingFills: trip.openingFills,
    closingFills: trip.closingFills,
    grossCents: trip.grossCents,
    reportedPnlCents: trip.reportedPnlCents,
    // points per contract: the registered measure; needs the contract's tick economics from the CSV
    pointsPerContract: trip.tick > 0 && trip.tickValueCents > 0 ? m.pointsPerContract : null,
    durationMin: m.durationMin,
    net,
    idea,
    notes,
    provisional: trip.provisional,
    flags: trip.flags,
    disclosures: trip.notes,
    reversalIn: trip.reversalIn,
    reversalOut: trip.reversalOut,
    crossesSession: trip.crossesSession,
    files,
    rows: trip.lotUids.length,
    // honest availability: the Lab has no market data. Nothing is drawn, estimated or fetched.
    chart: { status: 'not-connected' },
  }
}
