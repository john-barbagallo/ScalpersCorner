// Market calendar for the trading window (policy SW-3, docs/cockpit2/SESSION_WINDOW_POLICY.md) — PURE (no React, no
// network, no clock read: callers pass the instant).
//
// Question answered: is this ET calendar date a REGULAR FULL U.S. equity-index trading day, so that the 10:00–15:00 ET
// window can be open? Anything else is NO-GO for the whole day:
//   - weekend                       -> closed
//   - no-session holiday            -> closed (New Year's Day, Good Friday, Christmas)
//   - market holiday                -> closed (NYSE closed; ES runs only a shortened Globex session — no regular hours)
//   - early-close session           -> closed ALL day (SW-3 does not use a shortened day; no early-close time is guessed)
//   - unscheduled closure (listed)  -> closed
//   - a date outside COVERAGE       -> unavailable (fail closed: the calendar cannot say)
//
// The dated lists are the hand-maintained, source-verified ones in feed/vixCalendar.js (Cboe U.S. options schedule
// and the VIX_History.csv rows, 2025–2026; 2027: the NYSE and Cboe schedules — the same days as the NYSE holiday / early-close schedule).
// They are imported, never copied, so the two calendars cannot drift. COVERAGE ends 2027-12-31: before any 2028 trade
// date the lists MUST be extended from a published exchange schedule, or the window stays closed ("calendar
// unavailable") — it is never assumed open.
//
// Unexpected closures (an exchange outage, a national day of mourning announced at short notice) cannot be known by a
// static calendar: a known one is added to UNSCHEDULED_CLOSURES and released; until then the trader's own platform is
// the authority (the cockpit never places orders).

import { COVERAGE, NO_RECORD, HOLIDAY_GTH, EARLY_CLOSE, covered } from '../feed/vixCalendar.js'
import { etParts, TRADING_WINDOW } from '../engine/gates.js'

export { COVERAGE }

// Announced closures outside the regular holiday schedule (ET calendar dates). 2025-01-09: NYSE closed, national day
// of mourning (President Carter) — historical, listed so the mechanism is exercised; it changes no past result.
export const UNSCHEDULED_CLOSURES = new Set(['2025-01-09'])

const DAY = 86400000
const pad = (n) => String(n).padStart(2, '0')
const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10)
const weekday = (iso) => new Date(iso + 'T00:00:00Z').getUTCDay()

// ET calendar date (YYYY-MM-DD) of an instant (DST-safe, the engine's one ET helper).
export function etDateOf(ms) {
  const p = etParts(new Date(ms))
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`
}

// -> { date, status: 'open' | 'closed' | 'unavailable', kind, reason }
//    kind: 'regular' | 'weekend' | 'holiday' | 'market-holiday' | 'early-close' | 'unscheduled' | 'uncovered' | 'invalid'
export function marketDay(iso) {
  const real = typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso) && !Number.isNaN(Date.parse(iso + 'T00:00:00Z'))
    && new Date(Date.parse(iso + 'T00:00:00Z')).toISOString().slice(0, 10) === iso // 2026-02-30 is refused, not rolled over
  if (!real) {
    return { date: iso ?? null, status: 'unavailable', kind: 'invalid', reason: 'the date could not be read' }
  }
  const w = weekday(iso)
  if (w === 0 || w === 6) return { date: iso, status: 'closed', kind: 'weekend', reason: 'weekend' }
  if (!covered(iso)) return { date: iso, status: 'unavailable', kind: 'uncovered', reason: `the market calendar covers ${COVERAGE.from} to ${COVERAGE.to} only` }
  if (UNSCHEDULED_CLOSURES.has(iso)) return { date: iso, status: 'closed', kind: 'unscheduled', reason: 'market closure' }
  if (NO_RECORD.has(iso)) return { date: iso, status: 'closed', kind: 'holiday', reason: 'market holiday (no session)' }
  if (HOLIDAY_GTH.has(iso)) return { date: iso, status: 'closed', kind: 'market-holiday', reason: 'U.S. market holiday (no regular-hours session)' }
  if (EARLY_CLOSE.has(iso)) return { date: iso, status: 'closed', kind: 'early-close', reason: 'early-close session (the window is not used on a shortened day)' }
  return { date: iso, status: 'open', kind: 'regular', reason: '' }
}

// The market-calendar verdict for the ET date of an instant.
export function marketDayAt(ms) {
  return marketDay(etDateOf(ms))
}

// Was this instant inside the SW-3 trading window (a regular trading day, 10:00 <= ET minute < 15:00)? true / false, or
// null when the calendar cannot say. For retrospective comparison (in vs out of the window) only: trades before
// 2026-10-21 were taken under SW-1 / SW-2, and this never filters, relabels or rewrites a record.
export function inTradingWindow(ms) {
  if (!Number.isFinite(ms)) return null
  const m = marketDayAt(ms)
  if (m.status === 'unavailable') return null
  if (m.status !== 'open') return false
  const t = etParts(new Date(ms)).minutes
  return t >= TRADING_WINDOW.open && t < TRADING_WINDOW.close
}

// The next regular trading day strictly after iso (for "next window"), or null when the walk leaves the calendar.
export function nextTradingDay(iso) {
  let d = iso
  for (let i = 0; i < 15; i++) {
    d = addDays(d, 1)
    const m = marketDay(d)
    if (m.status === 'open') return d
    if (m.status === 'unavailable') return null
  }
  return null
}
