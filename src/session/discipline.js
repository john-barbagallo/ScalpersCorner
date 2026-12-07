// Session Check · Discipline workflow — PURE (no React/network). Presentation only: it never decides a gate.
//
// The loss-limit check is still computed by the engine (lossLimitGate) and the completion layer (check.js) from
// exactly the same inputs as before. This module only answers "where is the trader in the session, and what does
// the Session Check need from them next?" so the step can read as Before trading -> Trading -> Limit reached, not
// as an end-of-day form.
//
// phase:
//   unknown     — no usable count for this trade date (no verified broker count, no self-report for both):
//                 the trader is asked to say "Not started trading" or enter counts. Missing is NEVER read as 0.
//   not-started — both counts are known and zero (an explicit "Not started trading" tap, or a verified broker 0)
//   trading     — at least one trade, below both limits
//   limit       — a limit is reached (tradeCount >= maxTrades or dayLosses >= maxLosses): done for the trade date
//   conflict    — a self-report differs from the broker's own count: the check stays incomplete until resolved
// source: 'broker' (both counts live and verified per account and contract) | 'self' (both self-reported for this
//         trade date) | 'mixed' (one self-reported, one from the broker — not fully verified) | 'stale' | 'none'
// attention: why another trade needs something first — 'need-counts' | 'conflict' | 'stale' | null

// input: {
//   self: { trades: number|null, losses: number|null }       — this trade date's self-report (null = not entered)
//   broker: { trades: { value, status }, losses: { value, status } } — status 'ok' (live, verified)|'stale'|'unavailable' (account/tradeCount.js)
//   conflict: boolean                                         — a self-report differs from the broker's own count
//   limits: { maxTrades, maxLosses }                          — config.gates.lossLimit (frozen)
// }
// csvToday: the Lab's CSV counts for THIS trade date ({ trades, provisional }) or null — used only to keep "Not started
// trading" from being offered when imported evidence already shows trades; never a count, never a gate input.
// resetToday: an owner reset of the trading data started (or was sealed) in THIS trade date, or the reset state is unknown (F-M1, fin L6): the
// one-tap "no trades yet" is never offered — the trader must enter the real counts; the reset never makes the limits
// look clear.
// V1.3 (fail closed, never a count): journalToday — how many Journal records this trade date already holds; restoreProblem
// — why this device's record of today could not be restored (session/entryStore.js), or null; latched — a limit was
// already reached on this trade date (the latch; its counts are already in `self` as a floor). Each one only keeps the
// one-tap "no trades yet" from being offered, so a reload, a lost record or a Journal trade never reads as a fresh start.
import { declarationFeeOffer } from './declaration.js'

// invalid (2026-11-13): the counts in force are impossible under one definition (losing > trades, session/countSources.js
// countIntegrity) — phase 'invalid' (below a limit) asks for reconciliation; a reached limit still reads as the limit.
export function disciplineState({ self = {}, broker = {}, conflict = false, limits, csvToday = null, resetToday = false, journalToday = 0, restoreProblem = null, latched = false, invalid = false }) {
  const known = (v) => v != null && Number.isFinite(Number(v))
  const b = (k) => broker[k] || { status: 'unavailable', value: null }
  // Each count as the gate's resolvers read it (account/tradeCount.js, dayLosses.js): the trader's self-report when
  // entered, else the broker's value (live 'ok', or 'stale' — which the check treats as incomplete). Never 0 by default.
  // a self-report counts under EXACTLY the resolvers' override rule (account/tradeCount.js, dayLosses.js):
  // v != null && v !== '' && finite -> max(0, trunc(n))
  const selfOf = (v) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Math.max(0, Math.trunc(Number(v))) : null)
  const eff = (k) => {
    if (selfOf(self[k]) != null) return { v: selfOf(self[k]), from: 'self' }
    const x = b(k)
    if (known(x.value) && (x.status === 'ok' || x.status === 'stale')) return { v: Number(x.value), from: x.status === 'ok' ? 'broker' : 'stale' }
    return { v: null, from: null }
  }
  const T = eff('trades'), L = eff('losses')
  const froms = [T.from, L.from]
  const source = froms.every((f) => f === 'self') ? 'self'
    : froms.every((f) => f === 'broker') ? 'broker'
      : froms.includes('self') ? 'mixed'
        : froms.includes('stale') ? 'stale' : 'none'

  const { maxTrades, maxLosses } = limits
  // any count the gate would read that already reaches a limit -> the card shows the limit (never a fresh session)
  const hitT = T.v != null && T.v >= maxTrades, hitL = L.v != null && L.v >= maxLosses
  const limitHit = hitT || hitL
  const staleLimit = limitHit && ((hitT && T.from === 'stale') || (hitL && L.from === 'stale'))
  // a count is USABLE for the card's tally only when it is known and not stale (the check treats stale as incomplete)
  const usable = T.v != null && L.v != null && T.from !== 'stale' && L.from !== 'stale'
  const trades = usable || limitHit ? T.v : null
  const losses = usable || limitHit ? L.v : null
  let phase
  if (limitHit) phase = 'limit'
  else if (invalid) phase = 'invalid' // impossible counts: never "trading", never the +1 buttons, until corrected
  else if (conflict) phase = 'conflict' // a self-report that differs from the broker: never "ready" until resolved
  else if (!usable) phase = 'unknown'
  else if (trades === 0 && losses === 0) phase = 'not-started'
  else phase = 'trading'
  // "Not started trading" only on a clean slate: nothing self-reported yet, and no broker read (live or stale) that
  // already shows a trade or a loss — it never overwrites a half-entered count or contradicts the broker
  const brokerShowsActivity = [b('trades'), b('losses')].some((x) => known(x.value) && Number(x.value) > 0)
  const csvActivity = Boolean(csvToday) && (Number(csvToday.trades) || 0) + (Number(csvToday.provisional) || 0) > 0
  const journalActivity = Number(journalToday) > 0
  const canNotStart = !resetToday && phase === 'unknown' && selfOf(self.trades) == null && selfOf(self.losses) == null && !brokerShowsActivity && !csvActivity
    && !journalActivity && !restoreProblem && !latched

  const attention = phase === 'limit' ? (staleLimit ? 'stale' : invalid ? 'invalid' : null)
    : phase === 'invalid' ? 'invalid'
    : conflict ? 'conflict'
      : (T.from === 'stale' || L.from === 'stale') ? 'stale'
        : phase === 'unknown' ? 'need-counts' : null

  return {
    phase, source, trades, losses, attention, staleLimit, canNotStart, csvActivity, resetToday: Boolean(resetToday),
    invalid: Boolean(invalid), journalActivity, journalRecords: journalActivity ? Math.trunc(Number(journalToday)) : 0, restoreProblem: restoreProblem || null, latched: Boolean(latched),
    tradesLeft: trades == null ? null : Math.max(0, maxTrades - trades),
    lossesLeft: losses == null ? null : Math.max(0, maxLosses - losses),
    hit: limitHit ? (hitT ? 'trades' : 'losses') : null,
    // the quick "+1" buttons only adjust a self-report the trader already made — never a broker count, never a
    // missing count (that would be a silent 0)
    canRecord: source === 'self' && (phase === 'not-started' || phase === 'trading'),
    canAddLoss: source === 'self' && (phase === 'not-started' || phase === 'trading') && losses < trades,
  }
}

// Post-session: compare this trade date's counts with the Lab's CSV evidence for the same trade date. Retrospective
// only — the result is shown beside the session, never fed back into the check, the journal or an earlier verdict.
// csv: { trades, losersGross, provisional, accounts } for the trade date (labBridge), or null
// session: disciplineState(...) for the SAME trade date, or null when that trade date has rolled (entries expired)
export function reconcileWithCsv(csv, session) {
  if (!csv) return null
  const sessionKnown = Boolean(session) && session.trades != null
  // no match/mismatch verdict while the CSV holds provisional trips (not counted) or several accounts (the live count
  // may cover fewer): the counts are shown side by side, the comparison is left to the trader
  const comparable = sessionKnown && !csv.provisional && (csv.accounts || 0) <= 1
  const tradesMatch = comparable ? csv.trades === session.trades : null
  return {
    csvTrades: csv.trades,
    csvLosersGross: csv.losersGross,
    // S6 completed-session review (labBridge; undefined -> "not known", never 0)
    breakEvenGross: csv.breakEvenGross ?? null,
    // EOD review: gross winners and the day's gross P&L before fees (undefined -> not known, never 0)
    winnersGross: csv.winnersGross ?? null,
    grossCents: csv.grossCents ?? null,
    unproven: csv.unproven ?? null,
    ownerConfirmed: csv.ownerConfirmed ?? 0,
    feesEntered: csv.feesEntered == null ? null : csv.feesEntered === 1,
    // 2026-11-12: the date's fees across its account labels (review/tradeDateFees.js), for the after-session line
    // ...resolved by the declaration's own rule, so the after-session line and the declaration never disagree (review LOW)
    feeOffer: ((x) => (x ? { kind: x.kind, prefillCents: x.prefillCents, estimateCents: x.estimateCents, part: x.accounts.some((a) => a.state === 'supplied') } : null))(declarationFeeOffer(csv)),
    provisional: csv.provisional || 0,
    accounts: csv.accounts || 0,
    sessionTrades: sessionKnown ? session.trades : null,
    sessionLosses: sessionKnown ? session.losses : null,
    sessionSource: sessionKnown ? session.source : null,
    tradesMatch, // null = not compared (no session counts, provisional trips, or several accounts)
    notComparedWhy: !sessionKnown ? null : csv.provisional ? 'provisional' : (csv.accounts || 0) > 1 ? 'accounts' : null,
    // A CSV loser here is BEFORE commission (the Lab holds fees per day, not per trade); the live count is after
    // commission. Commission only lowers a result, so a gross loser is always a net loser: the CSV proves AT LEAST
    // csv.losersGross losing trades (a gross scratch or small winner may still be a net loss). Losses are therefore
    // never shown as matching — only as "the session recorded fewer than the CSV proves".
    lossesUnderRecorded: comparable && session.losses != null ? session.losses < csv.losersGross : null, // unknown losses: no claim
  }
}
