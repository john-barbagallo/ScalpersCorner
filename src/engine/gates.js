// Gates — HARD, outside the grade. signal_definitions_v0.3.md §6 (window: policy SW-3, docs/cockpit2/SESSION_WINDOW_POLICY.md).
//
//   goNoGo = AND of all gates. Grade irrelevant.
//
// PURE. No React.

import config from './config.js'

// time helpers -- minutes from midnight ET
export function hhmmToMinutes(hhmm) {
  // accepts 'HH:MM' or a number (already minutes)
  if (typeof hhmm === 'number') return hhmm
  const [h, m] = String(hhmm).split(':').map(Number)
  return h * 60 + m
}

// SINGLE source of ET wall-clock parts (DST-safe). The IANA zone 'America/New_York' carries its own DST
// rules, so Intl applies the correct UTC offset (EST -5 / EDT -4) for THAT date — callers never see a UTC
// offset and never need to know whether DST is in effect. PURE given `date` (no ambient clock read here;
// callers supply `new Date()`), which is what makes conversions unit-testable across a DST transition.
// Everything that needs ET (the window gate, the session-day roll) routes through THIS one helper — there is
// no second timezone implementation.
export function etParts(date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date)
  const g = (t) => Number(parts.find((p) => p.type === t).value)
  return { year: g('year'), month: g('month'), day: g('day'), minutes: (g('hour') % 24) * 60 + g('minute') }
}

// DST-safe wall-clock ET minutes-from-midnight for a given instant.
export function etMinutesOf(date) {
  return etParts(date).minutes
}

// Format ET minutes-from-midnight as a friendly clock, e.g. 600 -> "10:00 AM ET".
export function fmtEtClock(mins) {
  const h = Math.floor(mins / 60)
  const m = mins % 60
  const ap = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${String(m).padStart(2, '0')} ${ap} ET`
}

// The trading window (policy SW-3, config.gates.window): open INCLUSIVE, close EXCLUSIVE, ET minutes-from-midnight.
export const TRADING_WINDOW = config.gates.window

// HISTORICAL time-of-day buckets (SW-2 A/B/C, config.timeOfDayBuckets) — analytics only, never a gate input. The name
// is kept so the Journal / Lab / Performance Analytics buckets are byte-for-byte the ones they always used.
export const SESSION_WINDOWS = config.timeOfDayBuckets.windows

// window (SW-3): GO only when the market calendar says the ET date is a regular full trading day AND
// open <= time < close. timeET = ET minutes (or 'HH:MM') of the instant, floored to the minute — so 14:59:59 is
// minute 899 (in) and 15:00:00 is minute 900 (out). opts.market = the calendar verdict for the SAME instant's ET date
// ({ status: 'open' | 'closed' | 'unavailable', reason }, session/marketCalendar.js); missing or not 'open' = NO-GO
// (fail closed: the window is never open on a day the market is closed or the calendar cannot say).
// -> { pass, window, status: 'open' | 'before' | 'after' | 'market-closed' | 'unavailable', opensAt, closesAt, reason, detail }
export function windowGate(timeET, opts = {}) {
  const t = hhmmToMinutes(timeET)
  const { open, close, policy } = TRADING_WINDOW
  const base = { window: null, policy, opensAt: open, closesAt: close, minutesToChange: null }
  const no = (status, reason) => ({ ...base, pass: false, status, reason, detail: reason })
  const m = opts.market
  if (!Number.isFinite(t) || t < 0 || t >= 1440) return no('unavailable', 'time unavailable — the window cannot be checked')
  if (!m || (m.status !== 'open' && m.status !== 'closed')) return no('unavailable', `market calendar unavailable${m && m.reason ? ` — ${m.reason}` : ''}; no window today`)
  if (m.status === 'closed') return no('market-closed', `market closed${m.reason ? ` — ${m.reason}` : ''}; no window today`)
  if (t < open) return { ...no('before', `window opens at ${fmtEtClock(open)}`), minutesToChange: open - t }
  if (t >= close) return no('after', `window closed for today (closed at ${fmtEtClock(close)})`)
  const detail = `window open · closes at ${fmtEtClock(close)}`
  return { ...base, pass: true, window: policy, status: 'open', reason: '', detail, minutesToChange: close - t }
}

// lossLimit: dayLosses < maxLosses AND tradeCount < maxTrades (the hard 3-trade daily cap). The detail
// string always shows progress ("1 of 3 trades used · 0 of 2 losses") so the discipline is visible before
// the cap is hit, per §3.
//
// SAFE DEGRADATION: when the fill-derived discipline counts are UNAVAILABLE (opts.countsUnavailable — trade
// count and/or day losses, which share the one fills read), the gate FAILS CLOSED. A cap that can't verify
// how many trades/losses were taken must not fail open (a silent zero reads as "you may trade / you have
// losses to spare", the dangerous direction). ONE reason, not two stacked rows — both counts live on this
// single gate. GO is restored by connecting the account or setting a visible manual override.
export function lossLimitGate(dayLosses = 0, tradeCount = 0, opts = {}) {
  const { maxLosses, maxTrades } = config.gates.lossLimit
  if (opts.countsUnavailable) {
    const reason = 'trade/loss count unavailable — cap enforced conservatively (connect the account or set an override)'
    return { pass: false, reason, detail: reason }
  }
  const lossesOk = dayLosses < maxLosses
  const tradesOk = tradeCount < maxTrades
  const pass = lossesOk && tradesOk
  const progress = `${tradeCount} of ${maxTrades} trades used · ${dayLosses} of ${maxLosses} losses`
  let reason = ''
  if (!tradesOk) reason = `trade cap reached (${tradeCount} of ${maxTrades}) — done for the day`
  else if (!lossesOk) reason = `day loss limit hit (${dayLosses} of ${maxLosses}) — platform down`
  return { pass, reason, detail: pass ? progress : reason }
}

// readiness: WORST-OF (any factor below floor = FAIL), never an average.
// Focus/Sleep: higher is better (floor). Stress: lower is better (ceiling).
// DEFINED in signal_definitions_v0.4 §6 (fixes the v0.3 §8 wording bug).
export function readinessGate({ focus, stress, sleep } = {}) {
  const { factorFloor, stressCeiling } = config.gates.readiness
  const fails = []
  if (focus != null && focus <= factorFloor) fails.push(`Focus ${focus} <= ${factorFloor}`)
  if (sleep != null && sleep <= factorFloor) fails.push(`Sleep ${sleep} <= ${factorFloor}`)
  if (stress != null && stress >= stressCeiling) fails.push(`Stress ${stress} >= ${stressCeiling}`)
  const pass = fails.length === 0
  return { pass, reason: pass ? '' : `readiness floor breached (worst-of): ${fails.join(', ')}` }
}

// volatility: ATR != EXTREME AND VIX != extreme bucket.
export function volatilityGate(atrState, vixBucket) {
  const atrExtreme = atrState === 'EXTREME'
  const vixExtreme = vixBucket === config.gates.volatility.vixFailBucket
  const pass = !atrExtreme && !vixExtreme
  const parts = []
  if (atrExtreme) parts.push('ATR EXTREME')
  if (vixExtreme) parts.push(`VIX ${vixBucket} (extreme bucket)`)
  return { pass, reason: pass ? '' : `volatility out of bounds: ${parts.join(' + ')}` }
}

// Evaluate all gates and the combined go/no-go.
export function evaluateGates(ctx) {
  const gates = {
    window: windowGate(ctx.timeET, { market: ctx.market }),
    lossLimit: lossLimitGate(ctx.dayLosses, ctx.tradeCount, { countsUnavailable: ctx.countsUnavailable }),
    readiness: readinessGate(ctx.readiness),
    volatility: volatilityGate(ctx.atr?.state, ctx.regimeSignals?.vixBucket),
  }
  // goNoGo = AND of all gates. Grade NEVER touches this.
  const goNoGo = Object.values(gates).every((g) => g.pass) ? 'GO' : 'NO-GO'
  const reasons = Object.entries(gates)
    .filter(([, g]) => !g.pass)
    .map(([name, g]) => `${name}: ${g.reason}`)
  return { gates, goNoGo, reasons }
}

export default evaluateGates
