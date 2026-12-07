// The trading window's ONE status line (policy SW-3) — PURE, DISPLAY ONLY. Built from the window gate's own result
// (engine/gates.js windowGate), so the status, the countdown and the check can never disagree: there is no second
// clock comparison here.
//
// gate: result.gates.window · nextDay: the next regular trading day after today's ET date (marketCalendar.js), or null
// -> { state, headline, detail, countdown }
//    state: 'before' | 'open' | 'after' | 'market-closed' | 'unavailable' (the gate's status)

import { fmtEtClock } from '../engine/gates.js'

const dayName = (iso) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })

// whole minutes to the next change -> "in 1 h 05 min" / "in 12 min" / "in 1 min" (the clock re-reads at each minute
// boundary, so the count is exact when it is drawn)
export function fmtCountdown(mins) {
  if (mins == null || !Number.isFinite(mins) || mins <= 0) return null
  if (mins < 60) return `in ${mins} min`
  return `in ${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, '0')} min`
}

const nextLine = (gate, nextDay) => (nextDay
  ? `Next window: ${dayName(nextDay)}, ${fmtEtClock(gate.opensAt).replace(' ET', '')}–${fmtEtClock(gate.closesAt)}.`
  : 'Next window: not known — the market calendar does not cover the next trading day yet.')

export function windowStatus(gate, nextDay = null) {
  const s = gate && gate.status
  if (s === 'open') {
    return { state: s, headline: 'Open now', detail: `Closes at ${fmtEtClock(gate.closesAt)}.`, countdown: fmtCountdown(gate.minutesToChange) && `Closes ${fmtCountdown(gate.minutesToChange)}` }
  }
  if (s === 'before') {
    return { state: s, headline: `Opens at ${fmtEtClock(gate.opensAt)}`, detail: `Open ${fmtEtClock(gate.opensAt)} to ${fmtEtClock(gate.closesAt)}.`, countdown: fmtCountdown(gate.minutesToChange) && `Opens ${fmtCountdown(gate.minutesToChange)}` }
  }
  if (s === 'after') return { state: s, headline: 'Closed for today', detail: `Closed at ${fmtEtClock(gate.closesAt)}. ${nextLine(gate, nextDay)}`, countdown: null }
  if (s === 'market-closed') {
    const why = String(gate.reason || '').replace(/^market closed — /, '').replace(/; no window today$/, '')
    return { state: s, headline: 'Market closed', detail: `${why ? `${why[0].toUpperCase()}${why.slice(1)}: no` : 'No'} window today. ${nextLine(gate, nextDay)}`, countdown: null }
  }
  const why = String((gate && gate.reason) || '').replace(/^market calendar unavailable — /, '').replace(/; no window today$/, '')
  return { state: 'unavailable', headline: 'Market status unavailable', detail: why && !/^market calendar unavailable/.test(why) ? `${why[0].toUpperCase()}${why.slice(1)} — the window stays closed until the calendar can confirm a regular trading day.` : 'The window stays closed until the calendar can confirm a regular trading day.', countdown: null }
}

export default windowStatus
