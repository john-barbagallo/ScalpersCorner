// Trade Review Lab — V1.6 PATTERNS: what the imported Performance CSV shows about HOW the trader traded, per account label.
// PURE, deterministic: no React, storage, network or clock. Describes what happened; predicts nothing, recommends nothing,
// never touches goNoGo, gates or sizing. Every group carries the round trips it was built from (tripKeys), so the owner
// can open exactly those trades — a figure is never a dead end.
//
// Inputs come from executionSnapshot's account block, so the rules are the ones Insights already applies:
//   * `trips` — every rebuilt round trip of the account; a trip whose start or end is NOT proven (flat check missing,
//     file edge, same-second fills, unreadable ids) arrives marked `provisional`. It keeps its exact gross in money
//     figures and is left out of every count, rate and group here;
//   * a SESSION = one account's ES trading day (18:00 ET roll — exit trading day, as sessionIntel / the Lab). Figures that
//     depend on the ORDER of trades (trade number, after losses, session comparisons, trades per session) use only
//     sessions in which every round trip is proven; the others are counted and left out, never guessed;
//   * money is GROSS (prices) per trade. Fees exist only per trading day (typed by the owner) or per broker summary
//     range: fee figures use exactly those days / that range and are never spread across individual trades;
//   * a group below SHOW_MIN_N trades shows its count only (no values); below MIN_SAMPLE it is "building".

import { resultStats, MIN_SAMPLE } from './analytics.js'
import { symbolRoot } from './performance.js'
import { RAPID_REENTRY_MIN } from './sessionConfig.js'
import { REENTRY_METRICS, reentryWhen } from './reentryMetrics.js'
import { PERF_RULES, DURATION_BUCKETS } from './perfConfig.js'
import { etEntryMinutes } from './performanceAnalytics.js'
import { SESSION_WINDOWS } from '../engine/gates.js'
import { TRADE_NUMBER_GROUPS, SESSION_SIZE_GROUPS, LOSS_RUN, SESSION_SHOW_MIN_N } from './patternConfig.js'

export const PATTERNS_VERSION = 'PATTERNS-1'
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const mean = (xs) => (xs.length ? sum(xs) / xs.length : null)
const median = (xs) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const h = Math.floor(s.length / 2)
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2
}
const byExit = (a, b) => a.exitMs - b.exitMs || (a.tripKey < b.tripKey ? -1 : a.tripKey > b.tripKey ? 1 : 0)
const byEntry = (a, b) => a.entryMs - b.entryMs || a.exitMs - b.exitMs || (a.tripKey < b.tripKey ? -1 : a.tripKey > b.tripKey ? 1 : 0)
const status = (n, showMin = PERF_RULES.SHOW_MIN_N) => (n === 0 ? 'empty' : n < showMin ? 'hidden' : n < MIN_SAMPLE ? 'building' : 'ok')

// A group of round trips -> its figures (values withheld when hidden) + the trips it holds.
export function tripGroup(key, label, trips) {
  const n = trips.length
  const st = status(n)
  const rs = resultStats(trips.map((t) => t.grossCents))
  const shown = st === 'building' || st === 'ok'
  return {
    key, label, n, status: st,
    wins: shown ? rs.wins : null, losses: shown ? rs.losses : null, scratches: shown ? rs.scratches : null,
    winRate: shown ? rs.winRate : null, totalCents: shown ? rs.totalCents : null, avgCents: shown ? rs.avgCents : null,
    tripKeys: trips.map((t) => t.tripKey),
  }
}

// One account's sessions in exit-day order; trips inside each in ENTRY order. proven = every trip in it is proven.
export function sessionsOf(trips) {
  const m = new Map()
  for (const t of trips) {
    const k = `${t.accountLabel}::${t.tradingDay}`
    if (!m.has(k)) m.set(k, { account: t.accountLabel, day: t.tradingDay, trips: [] })
    m.get(k).trips.push(t)
  }
  return [...m.values()]
    .map((s) => {
      const list = [...s.trips].sort(byEntry)
      return { ...s, trips: list, proven: list.every((t) => !t.provisional), grossCents: sum(list.map((t) => t.grossCents)) }
    })
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.account < b.account ? -1 : 1))
}

// Within one proven session (entry order): what came right before each trip. A trip entered BEFORE the previous one
// exited (overlapping positions) has no "before" — its previous result was not known yet.
// "Before" = the round trip that CLOSED most recently before this one was entered; a trip entered while ANY earlier trip
// of the session was still open has no "before". run = losing round trips in a row, counted back over the earlier trips
// in EXIT order (the results as they became known). gapMin = minutes from that exit to this entry (never negative).
// (Financial review 2026-11-02, M2: an overlap is judged against every earlier trip, not only the previous by entry.)
function priors(list) {
  return list.map((t, i) => {
    if (i === 0) return { t, kind: 'first', run: 0, prev: null, gapMin: null }
    const earlier = list.slice(0, i)
    if (earlier.some((e) => e.exitMs > t.entryMs)) return { t, kind: 'overlap', run: 0, prev: null, gapMin: null }
    const closed = [...earlier].sort(byExit)
    const prev = closed[closed.length - 1]
    let run = 0
    for (let j = closed.length - 1; j >= 0 && closed[j].grossCents < 0; j--) run++
    return { t, kind: prev.grossCents > 0 ? 'win' : prev.grossCents < 0 ? 'loss' : 'scratch', run, prev, gapMin: (t.entryMs - prev.exitMs) / 60000 }
  })
}

function sessionGroup(key, label, sessions) {
  const n = sessions.length
  const st = status(n, SESSION_SHOW_MIN_N)
  const shown = st === 'building' || st === 'ok'
  const trips = sessions.flatMap((s) => s.trips)
  return {
    key, label, n, status: st,
    trades: trips.length,
    green: shown ? sessions.filter((s) => s.grossCents > 0).length : null,
    red: shown ? sessions.filter((s) => s.grossCents < 0).length : null,
    totalCents: shown ? sum(sessions.map((s) => s.grossCents)) : null,
    avgCents: shown && n ? sum(sessions.map((s) => s.grossCents)) / n : null,
    days: sessions.map((s) => s.day),
    tripKeys: trips.map((t) => t.tripKey),
  }
}

// Winning vs losing sessions, side by side: what the sessions looked like, never why.
function sessionProfile(key, label, sessions, rapidMin) {
  const n = sessions.length
  const st = status(n, SESSION_SHOW_MIN_N)
  const shown = st === 'building' || st === 'ok'
  const trips = sessions.flatMap((s) => s.trips)
  const pr = sessions.map((s) => ({ s, p: priors(s.trips) }))
  return {
    key, label, n, status: st,
    trades: trips.length,
    avgTrades: shown ? mean(sessions.map((s) => s.trips.length)) : null,
    medianFirstEntryMin: shown ? sessionMedianMin(sessions.map((s) => etEntryMinutes(s.trips[0].entryMs))) : null,
    medianHoldMin: shown ? median(trips.map((t) => (t.exitMs - t.entryMs) / 60000)) : null,
    withRapidAfterLoss: shown ? pr.filter(({ p }) => p.some((x) => x.kind === 'loss' && x.gapMin < rapidMin)).length : null,
    withLossRun: shown ? sessions.filter((s) => hasLossRun(s.trips)).length : null,
    avgCents: shown && n ? sum(sessions.map((s) => s.grossCents)) / n : null,
    days: sessions.map((s) => s.day),
    tripKeys: trips.map((t) => t.tripKey),
  }
}
// LOSS_RUN or more losing round trips in a row somewhere in the session (exit order: the results as they became known)
function hasLossRun(list) {
  let run = 0
  for (const t of [...list].sort(byExit)) {
    run = t.grossCents < 0 ? run + 1 : 0
    if (run >= LOSS_RUN) return true
  }
  return false
}
// median clock time of first entries, counted from the 18:00 ET session start (so 23:00 sorts before 01:00)
function sessionMedianMin(mins) {
  const m = median(mins.map((x) => (x - 18 * 60 + 1440) % 1440))
  return m == null ? null : (m + 18 * 60) % 1440
}

const hhmm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

// Fee drag from the fees that exist: typed per trading day, or ONE figure for the account's whole range (a broker summary,
// or the report total typed for the whole history). A fee is never split to single trades.
// days: executionSnapshot day rows ({ day, grossCents, feesCents|null, netCents|null, feeWithheld, trips });
// money: the block's money ({ netBasis, fees, grossCents, netCents }).
// Fees per contract round turn = fees ÷ contracts round-turned (trip.qty: the contracts entered = exited in one
// flat-to-flat cycle, reconstruct.js); shown only when every trip is one instrument (ES and MES fees differ).
export function feeDrag(trips, days, money) {
  const contractsOn = new Map()
  for (const t of trips) contractsOn.set(t.tradingDay, (contractsOn.get(t.tradingDay) || 0) + t.qty)
  const contracts = sum([...contractsOn.values()])
  const mixedRoots = new Set(trips.map((t) => symbolRoot(t.symbol))).size > 1
  const perContract = (fees, n) => (!mixedRoots && n ? fees / n : null)
  if (money.netBasis === 'broker-summary' || money.netBasis === 'report') {
    return {
      basis: money.netBasis, available: true, mixedRoots,
      days: days.length, daysWithFees: null, grossCents: money.grossCents, feesCents: money.fees.feesCents, netCents: money.netCents,
      contracts, feePerContractCents: perContract(money.fees.feesCents, contracts),
      shareOfGross: money.grossCents > 0 ? money.fees.feesCents / money.grossCents : null,
      greenToRed: [], missingDays: [], sharedDays: [],
    }
  }
  const known = days.filter((d) => d.feesCents != null && !d.feeWithheld)
  const missingDays = days.filter((d) => d.feesCents == null && !d.feeWithheld).map((d) => d.day)
  const sharedDays = days.filter((d) => d.feeWithheld).map((d) => d.day) // a fee was typed, but it also covers another label
  if (!known.length) return { basis: null, available: false, reason: sharedDays.length && !missingDays.length ? 'shared-fee' : 'no-fees', days: days.length, daysWithFees: 0, missingDays, sharedDays }
  const gross = sum(known.map((d) => d.grossCents))
  const fees = sum(known.map((d) => d.feesCents))
  const kc = sum(known.map((d) => contractsOn.get(d.day) || 0))
  return {
    basis: 'day-fees', available: true, mixedRoots,
    days: days.length, daysWithFees: known.length, grossCents: gross, feesCents: fees, netCents: gross - fees,
    contracts: kc, feePerContractCents: perContract(fees, kc),
    shareOfGross: gross > 0 ? fees / gross : null,
    // trading days that made money before fees and lost (or broke even) after them
    greenToRed: known.filter((d) => d.grossCents > 0 && d.grossCents - d.feesCents <= 0).map((d) => ({ day: d.day, grossCents: d.grossCents, feesCents: d.feesCents })),
    missingDays, sharedDays,
  }
}

// What each kind of figure can and cannot tell, for THIS account's data. status: reliable | building | unavailable.
export function reliability({ counted, sessions, provenSessions, fee, timeZones }) {
  const tz = timeZones.length === 1 ? timeZones[0] : null
  return [
    { key: 'gross', label: 'Gross P&L per trade and per day', status: 'reliable', why: 'Exact from the CSV prices and quantities, before fees.' },
    { key: 'net', label: 'Fees and net P&L', status: fee.available ? 'reliable' : 'unavailable',
      why: fee.available ? (fee.basis === 'broker-summary' ? 'From the broker summary you typed, for its whole range only (not per day or per trade).'
        : fee.basis === 'report' ? 'From the report total you typed for the whole history, for its whole range only (not per day or per trade).'
          : `From the fees you typed for ${fee.daysWithFees} of ${fee.days} trading days.${fee.missingDays.length || fee.sharedDays.length ? ' Days without a fee of their own have no net.' : ''}`)
        : 'The Performance CSV has no fees. Type day fees or a broker summary in the Trade Review Lab.' },
    { key: 'time', label: 'Time of day and hold time', status: counted ? (counted < MIN_SAMPLE ? 'building' : 'reliable') : 'unavailable',
      why: `From the fill timestamps (seconds)${tz ? `, read as ${tz}` : timeZones.length > 1 ? ', files read in different time zones' : ''}. Counted round trips only.` },
    { key: 'sequence', label: 'Order within a session (trade number, after losses, re-entries)', status: provenSessions ? (provenSessions < MIN_SAMPLE ? 'building' : 'reliable') : 'unavailable',
      why: `${provenSessions} of ${sessions} sessions have every round trip proven; only those are used.${sessions - provenSessions ? ' The others wait for a flat check or hold fills the CSV cannot order.' : ''}` },
    { key: 'risk', label: 'Planned risk, R, setups and rule-following', status: 'unavailable', why: 'Not in the CSV. They come from your own notes: Trade Ideas and stops in the Lab, or Enrich in the Journal (Insights › Discipline).' },
    { key: 'excursion', label: 'How far a trade went for or against you', status: 'unavailable', why: 'Needs price candles for every trade; the CSV has entry and exit prices only.' },
    { key: 'broker', label: 'Broker-verified account and balances', status: 'unavailable', why: 'Broker import is off. The account is your own label for the file.' },
  ]
}

// -> the account's patterns. trips: the block's round trips (not-proven ones marked provisional); days, money and
// timeZones: from the same block.
export function patternsFor(trips, days, money, { timeZones = [], rapidMin = RAPID_REENTRY_MIN } = {}) {
  const counted = trips.filter((t) => !t.provisional)
  const sessions = sessionsOf(trips)
  const proven = sessions.filter((s) => s.proven)

  // trade number in the session (proven sessions)
  const numbered = proven.flatMap((s) => s.trips.map((t, i) => ({ t, no: i + 1 })))
  const tradeNumber = TRADE_NUMBER_GROUPS.map((g) => tripGroup(g.key, g.label, numbered.filter((x) => x.no >= g.min && x.no <= g.max).map((x) => x.t)))

  // what came before (proven sessions)
  const before = proven.flatMap((s) => priors(s.trips))
  const afterLosses = {
    run: LOSS_RUN,
    overlapping: before.filter((x) => x.kind === 'overlap').length,
    groups: [
      tripGroup('first', 'First trade of the session', before.filter((x) => x.kind === 'first').map((x) => x.t)),
      tripGroup('after-win', 'Right after a win', before.filter((x) => x.kind === 'win').map((x) => x.t)),
      tripGroup('after-loss', 'Right after a single loss', before.filter((x) => x.kind === 'loss' && x.run < LOSS_RUN).map((x) => x.t)),
      tripGroup('after-run', `Right after ${LOSS_RUN} or more losses in a row`, before.filter((x) => x.kind === 'loss' && x.run >= LOSS_RUN).map((x) => x.t)),
    ],
  }

  // re-entry: the next round trip after a closed one, same PROVEN session, by the minutes from that exit to this entry
  // (financial review 2026-11-02, M1: never from a session left out, never a trade entered before the other closed)
  const pairs = before.filter((x) => x.prev)
  const rapid = (p) => p.gapMin < rapidMin
  // the 'after-close' metric (reentryMetrics.js) — not Execution's 'next-trade' (entry order), so named apart
  const L = REENTRY_METRICS['after-close'].group
  const reentry = {
    metric: 'after-close',
    rapidMin,
    pairs: pairs.length,
    provenSessions: proven.length,
    sessions: sessions.length,
    groups: [
      tripGroup('loss-rapid', L('loss', reentryWhen(true, rapidMin)), pairs.filter((p) => p.prev.grossCents < 0 && rapid(p)).map((p) => p.t)),
      tripGroup('loss-later', L('loss', reentryWhen(false, rapidMin)), pairs.filter((p) => p.prev.grossCents < 0 && !rapid(p)).map((p) => p.t)),
      tripGroup('win-rapid', L('win', reentryWhen(true, rapidMin)), pairs.filter((p) => p.prev.grossCents > 0 && rapid(p)).map((p) => p.t)),
      tripGroup('win-later', L('win', reentryWhen(false, rapidMin)), pairs.filter((p) => p.prev.grossCents > 0 && !rapid(p)).map((p) => p.t)),
    ],
    sizedUpAfterLoss: pairs.filter((p) => p.prev.grossCents < 0 && p.t.qty > p.prev.qty).map((p) => p.t.tripKey),
  }

  // how busy sessions were, and winning vs losing sessions (proven sessions)
  const sessionSize = SESSION_SIZE_GROUPS.map((g) => sessionGroup(g.key, g.label, proven.filter((s) => s.trips.length >= g.min && s.trips.length <= g.max)))
  const compare = [
    sessionProfile('green', 'Sessions that finished up (gross)', proven.filter((s) => s.grossCents > 0), rapidMin),
    sessionProfile('red', 'Sessions that finished down (gross)', proven.filter((s) => s.grossCents < 0), rapidMin),
  ]

  // time: session windows and hours (counted trips), and hold time
  const withMin = counted.map((t) => ({ t, min: etEntryMinutes(t.entryMs), hold: (t.exitMs - t.entryMs) / 60000 }))
  const windowOf = (min) => { const w = SESSION_WINDOWS.find((x) => min >= x.open && min <= x.close); return w ? w.key : 'outside' }
  const windows = [...SESSION_WINDOWS.map((w) => ({ key: w.key, label: `${w.key} · ${w.label}` })), { key: 'outside', label: 'Outside named windows' }]
    .map((w) => tripGroup(w.key, w.label, withMin.filter((x) => windowOf(x.min) === w.key).map((x) => x.t)))
    .filter((g) => g.n)
  const hourKeys = [...new Set(withMin.map((x) => Math.floor(x.min / 60) * 60))].sort((a, b) => a - b)
  const hours = hourKeys.map((h) => tripGroup(String(h), `${hhmm(h)}–${hhmm(h + 60)} ET`, withMin.filter((x) => Math.floor(x.min / 60) * 60 === h).map((x) => x.t)))
  let lo = 0
  const hold = DURATION_BUCKETS.map((b) => {
    const from = lo; lo = b.max
    return tripGroup(b.key, b.label, withMin.filter((x) => x.hold >= from && x.hold < b.max).map((x) => x.t))
  }).filter((g) => g.n)

  const fee = feeDrag(trips, days, money)
  return {
    v: PATTERNS_VERSION,
    counted: counted.length,
    notCounted: trips.length - counted.length,
    sessions: sessions.length,
    provenSessions: proven.length,
    leftOutSessions: sessions.filter((s) => !s.proven).map((s) => s.day),
    tradeNumber, afterLosses, reentry, sessionSize, compare,
    time: { windows, hours, hold },
    fee,
    reliability: reliability({ counted: counted.length, sessions: sessions.length, provenSessions: proven.length, fee, timeZones }),
  }
}
