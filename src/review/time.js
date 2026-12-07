// Trade Review Lab — report timestamps -> instants, with the time zone EXPLICIT. PURE.
//
// A Tradovate Performance export writes wall-clock times ("10/07/2026 18:37:42") with no zone. The importer
// is told which zone to read them in (never the computer's own zone). Converting a wall clock in a DST zone
// can be ambiguous (the repeated hour in November) or impossible (the skipped hour in March); both are
// reported, never silently resolved.
//
// Trading-day and ET display reuse the cockpit's single ET implementation (engine/gates.js etParts and
// account/tradeCount.js etSessionDayKey, the 18:00 ET CME roll) — no second timezone implementation.

import { etParts } from '../engine/gates.js'
import { etSessionDayKey } from '../account/tradeCount.js'

const TS_RE = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})$/

// 'MM/DD/YYYY HH:MM:SS' -> { y, mo, d, h, mi, s } or null (strict: 24h clock, zero-padded, real calendar date).
export function parseWallClock(str) {
  const m = TS_RE.exec(String(str ?? '').trim())
  if (!m) return null
  const [mo, d, y, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6]].map(Number)
  if (mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || s > 59) return null
  const probe = new Date(Date.UTC(y, mo - 1, d))
  if (probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null // e.g. 02/30
  return { y, mo, d, h, mi, s }
}

const fmtCache = new Map()
function zoneFormatter(timeZone) {
  if (!fmtCache.has(timeZone)) {
    fmtCache.set(timeZone, new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }))
  }
  return fmtCache.get(timeZone)
}

// Is `timeZone` a zone this runtime knows? (Intl throws a RangeError on an unknown zone.)
export function isValidTimeZone(timeZone) {
  try { zoneFormatter(String(timeZone)); return true } catch { return false }
}

// UTC offset (ms) of `timeZone` at instant `ms`: wall clock as if UTC minus the instant.
function offsetAt(ms, timeZone) {
  const p = Object.fromEntries(zoneFormatter(timeZone).formatToParts(new Date(ms)).map((x) => [x.type, x.value]))
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second)
  return asUtc - Math.floor(ms / 1000) * 1000
}

// Wall clock in `timeZone` -> { ms, ambiguous, nonexistent }.
//   ambiguous   : the wall clock happened twice (DST fall-back); ms = the EARLIER instant, flagged.
//   nonexistent : the wall clock never happened (DST spring-forward); ms = null.
export function wallClockToInstant(wc, timeZone) {
  const wall = Date.UTC(wc.y, wc.mo - 1, wc.d, wc.h, wc.mi, wc.s)
  const offsets = new Set([offsetAt(wall - 86400000, timeZone), offsetAt(wall, timeZone), offsetAt(wall + 86400000, timeZone)])
  const valid = []
  for (const o of offsets) {
    const ms = wall - o
    if (offsetAt(ms, timeZone) === o) valid.push(ms)
  }
  valid.sort((a, b) => a - b)
  if (!valid.length) return { ms: null, ambiguous: false, nonexistent: true }
  return { ms: valid[0], ambiguous: valid.length > 1, nonexistent: false }
}

// Futures trading day (YYYY-MM-DD) of an instant: 18:00 ET rolls into the next trade date. Same function the
// live trade-count / day-loss gates use.
export function tradingDayOf(ms) {
  return etSessionDayKey(new Date(ms))
}

// ET calendar date (YYYY-MM-DD) of an instant — kept distinct from the trading day.
export function etCalendarDayOf(ms) {
  const p = etParts(new Date(ms))
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
}

// ET minutes from midnight of an instant (time-of-day buckets, session windows).
export function etMinutesOfMs(ms) {
  return etParts(new Date(ms)).minutes
}

// 'HH:MM:SS ET' for display.
export function fmtEtTime(ms) {
  if (ms == null || !Number.isFinite(ms)) return '—'
  const p = Object.fromEntries(zoneFormatter('America/New_York').formatToParts(new Date(ms)).map((x) => [x.type, x.value]))
  return `${p.hour}:${p.minute}:${p.second}`
}

// 'YYYY-MM-DD HH:MM:SS' ET for display.
export function fmtEtDateTime(ms) {
  if (ms == null || !Number.isFinite(ms)) return '—'
  return `${etCalendarDayOf(ms)} ${fmtEtTime(ms)}`
}
