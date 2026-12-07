// The ctx handed to the frozen engine (evaluate: gates + sizing). PURE (no React/network).
//
// ATR UNIFICATION (Cockpit 2.0, S3c). The cockpit used to have TWO unlinked ATR inputs: the reads-panel ATR
// (with its baseline -> ATR state -> volatility gate) and a separate "ATR (points)" for the stop and size. The
// spec defines one ATR — signal_definitions_v0.4 §1.4: the 5-minute ATR(14) whose state "feeds sizing, target
// scaling, volatility gate". Now the ONE ATR the trader enters for the session feeds both:
//   atr.state  = atrState(atr, atrBaseline)  (unchanged formula, unchanged buckets)
//   atrPoints  = atr                         (unchanged sizing formula: stop = round(1.25 × ATR) to a tick)
// The baseline stays a separate input. When the ATR is not entered, atrPoints is '' and the engine's size is 0
// contracts with no stop width; the size card does NOT show that as a size — it reads "Sizing unavailable" with
// the reason, as the journal records it (session/sizeAvailability.js). The volatility check is incomplete
// (session/check.js).
//
// SIZING SAFETY (boundary guard, engine unchanged): the engine only ever receives a balance that is a finite
// number above 0 (else 0) and an ATR that is a finite number above 0 (else ''), so no input reaching it can
// produce a negative or non-finite contract count or stop. Valid inputs pass through unchanged. The balance
// resolver (account/balance.js) has already marked an unusable balance 'invalid', so no count is rendered.
//
// Equivalence (proved in engineInputs.test.js): whenever the old two inputs held the SAME number, the engine
// output is identical. When they DIFFERED, the old cockpit sized off the second input; now there is no second
// input — the size follows the ATR that also drives the volatility check.

import config from '../engine/config.js'

const positiveFinite = (v) => v != null && v !== '' && typeof v !== 'boolean' && Number.isFinite(Number(v)) && Number(v) > 0
// an ATR whose stop width (k × ATR, in ticks) is still a finite number — an absurdly large ATR would make it Infinity
const usableAtr = (v) => positiveFinite(v) && Number.isFinite((config.sizing.k * Number(v)) / config.sizing.tickSize)

// market: the market-calendar verdict for the ET date of the same instant as timeET (session/marketCalendar.js); absent =
// the window gate fails closed.
export function buildEngineCtx({ ctx, readiness, vixBucket, atrState, atr, timeET, market = null, sizing, tradeCount, dayLosses }) {
  return {
    instrument: ctx.instrument,
    atrPoints: usableAtr(atr) ? atr : '', // the one session ATR (S3c); 0 / negative / unreadable -> no stop width
    readiness, // null factors = not entered (the gate ignores them; the completion layer marks them incomplete)
    regimeSignals: { vixBucket },
    atr: { state: atrState },
    timeET,
    market, // window policy SW-3: GO only on a regular full trading day
    balance: positiveFinite(sizing.balance) ? sizing.balance : 0, // never negative or non-finite (sizing safety)
    tradeCount: tradeCount.count ?? 0,
    dayLosses: dayLosses.count ?? 0,
    // both counts share the one fills read -> one unavailable flag -> one gate reason (not two stacked rows)
    countsUnavailable: tradeCount.status === 'unavailable' || dayLosses.status === 'unavailable',
  }
}

export default buildEngineCtx
