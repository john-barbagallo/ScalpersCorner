// VIX freshness — PURE (no React/network). Decides what the Session Check may do with the VIX feed's reading.
//
// The feed (functions/index.js -> /api/vix) returns the LAST ROW of Cboe's daily VIX history file: one session's
// CLOSING value and its date. It is never a live or delayed intraday quote, so it is never labelled "live" or
// "current VIX". The spec (signal_definitions_v0.4 §2, "VIX bucket | CBOE free CSV | daily") defines exactly this
// input: the previous session's close.
//
// REFERENCE CONTRACT (proposed, docs/cockpit2/SESSION_WORKFLOW_AND_VIX.md §8): for ES trade date T (18:00 ET roll),
// the reference is Cboe's daily VIX row for the LAST CALENDAR DAY BEFORE T THAT HAS A ROW (vixCalendar.js). Trade date
// Tue needs Mon's row; Mon (and Sat/Sun keys) need Fri's; the day after a no-session holiday (New Year, Good Friday,
// Christmas) needs the day before it; after a Monday holiday the reference is that holiday's row, which is a
// holiday-session value (regular hours closed, overnight session to 11:30 ET) and is labelled so. The reference is
// never a row of T itself (that is the NEXT trade date's) and never older than the reference (that is a stale source).
// Outside the calendar's coverage the reference is unknown: never confirmable.
//
// status:
//   off         — no feed in this build
//   checking    — a request is in flight (nothing is claimed yet)
//   latest      — the close for this trade date: the only status whose bucket may be confirmed for the session
//   not-updated — an OLDER close than this trade date needs (publication lag after 18:00 ET, a holiday, or a
//                 source that stopped updating): shown, never confirmable
//   early       — this trade date's OWN close (published before the 18:00 ET roll): it is for the next trade date
//   invalid     — unreadable date, implausible value, or a close dated after this trade date
//   mismatch    — a row NEWER than the reference but before the trade date: the calendar is wrong (fail closed)
//   unverifiable— the calendar does not cover this trade date: the reference cannot be determined (fail closed)
//   unavailable — the request failed (network, rate limit, source error): nothing shown as a value
// Thresholds are NOT here: the bucket comes from bucketForVix (config.vixCutoffs, frozen).

import { lastVixDayBefore, vixDaysBetween, sessionKind, covered } from './vixCalendar.js'

// Plausibility bounds for a VIX close. The index has closed between ~9 and ~83 since 1990; anything outside 5–150
// is treated as a corrupt reading, not a market condition.
export const VIX_PLAUSIBLE = { min: 5, max: 150 }

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/
const US = /^(\d{2})\/(\d{2})\/(\d{4})$/

// 'MM/DD/YYYY' (Cboe) or 'YYYY-MM-DD' -> 'YYYY-MM-DD', or null when not a real calendar date.
export function parseCloseDate(s) {
  const str = String(s == null ? '' : s).trim()
  let y, m, d
  let r = ISO.exec(str)
  if (r) { y = +r[1]; m = +r[2]; d = +r[3] } else if ((r = US.exec(str))) { m = +r[1]; d = +r[2]; y = +r[3] } else return null
  const t = Date.UTC(y, m - 1, d)
  const back = new Date(t)
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) return null
  return back.toISOString().slice(0, 10)
}

// The reference row a trade date needs (see the contract above), or null when the calendar does not cover it.
export function expectedCloseFor(tradeDate) {
  if (!ISO.test(String(tradeDate))) return null
  return lastVixDayBefore(tradeDate)
}

// feed: { status: 'off'|'loading'|'ok'|'error', data?: { value, date, asOf }, error?: string }
// tradeDate: 'YYYY-MM-DD' (the ES trade date now, 18:00 ET roll)
export function vixReading(feed, tradeDate) {
  const f = feed || { status: 'off' }
  if (f.status === 'off') return { status: 'off' }
  if (f.status === 'loading') return { status: 'checking' }
  if (f.status !== 'ok') {
    const e = String(f.error || '')
    const reason = /rate-limited|http-429/.test(e) ? 'rate-limited'
      : /bad-payload/.test(e) ? 'bad-response'
        : /http-5\d\d/.test(e) ? 'source-error'
          : /not-configured/.test(e) ? 'off' : 'network'
    return { status: 'unavailable', reason }
  }
  const d = f.data || {}
  const value = Number(d.value)
  const closeDate = parseCloseDate(d.date)
  const expected = expectedCloseFor(tradeDate)
  const fetchedAtMs = Number.isFinite(Date.parse(d.asOf)) ? Date.parse(d.asOf) : null
  const base = { value: Number.isFinite(value) ? value : null, closeDate, expected, fetchedAtMs, kind: closeDate && covered(closeDate) ? sessionKind(closeDate) : null }
  if (!Number.isFinite(value) || value < VIX_PLAUSIBLE.min || value > VIX_PLAUSIBLE.max) return { ...base, status: 'invalid', reason: 'value' }
  if (!closeDate) return { ...base, status: 'invalid', reason: 'date' }
  if (!ISO.test(String(tradeDate))) return { ...base, status: 'invalid', reason: 'trade-date' }
  if (!expected) return { ...base, status: 'unverifiable' }
  // this trade date's own close (published between the 16:15 close and the 18:00 ET roll): it belongs to the NEXT
  // trade date — not usable yet, and not an error
  if (closeDate === tradeDate) return { ...base, status: 'early' }
  if (closeDate > tradeDate) return { ...base, status: 'invalid', reason: 'future' }
  if (closeDate > expected) return { ...base, status: 'mismatch' }
  if (closeDate < expected) return { ...base, status: 'not-updated', behind: covered(closeDate) ? vixDaysBetween(closeDate, expected) : null }
  return { ...base, status: 'latest' }
}

// Only the close for THIS trade date may be confirmed into the session's VIX bucket.
export const canConfirm = (reading) => Boolean(reading) && reading.status === 'latest'
