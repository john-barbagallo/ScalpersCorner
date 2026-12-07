// Fill-derived TODAY'S-TRADES count for the 3-trade cap, with safe degradation. PURE (no React/network).
//
// Source of truth = the live round-trips the account panel already derives under the read-only wall
// (buildRoundTripDrafts), NOT journal docs: journal entries can double-count (an orphaned single-fill record
// whose id also lives inside a round-trip's importedFillIds), whereas FIFO pairing already collapses
// scale-ins/scale-outs into one round-trip — the correct unit. Confirmation state is irrelevant: a trade you
// took counts whether or not you've written it up.

import { etParts } from '../engine/gates.js'

// Same staleness threshold as the balance read (account auto-polls every 5 min → >10 min = ~2 missed cycles).
// §25: the server's broker-import policy is OFF (functions/import-policy.js) — counts always come from the trader
export const IMPORT_OFF_REASON = 'broker import is off — enter your real counts'

export const TRADECOUNT_STALE_MS = 10 * 60 * 1000

// Futures session-day boundary: the CME/Globex roll at 6:00pm ET. A trade at/after 18:00 ET belongs to the
// NEXT trade date; before 18:00 ET it belongs to the current one. This is where a naive calendar-day count
// miscounts — the owner's 6–8pm evening window sits directly on the seam.
export const SESSION_ROLL_MIN = 18 * 60

// The session-day KEY (a 'YYYY-MM-DD' trade date) for an instant, DST-safe via the shared ET helper. Uses
// Date.UTC only for calendar arithmetic (advancing one day, with month/year rollover) — it is a stable
// comparison key, not a real instant, so no timezone is implied by the UTC construction.
export function etSessionDayKey(date) {
  const { year, month, day, minutes } = etParts(date)
  let key = Date.UTC(year, month - 1, day)
  if (minutes >= SESSION_ROLL_MIN) key += 86400000 // 18:00 ET rolls into the next trade date
  return new Date(key).toISOString().slice(0, 10)
}

// Completed round-trips whose EXIT falls in the same session-day as `now`.
export function completedTripsToday(roundTrips, nowMs) {
  const todayKey = etSessionDayKey(new Date(nowMs))
  let n = 0
  for (const t of roundTrips || []) {
    const exitMs = Date.parse(t && t.exitTs)
    if (Number.isFinite(exitMs) && etSessionDayKey(new Date(exitMs)) === todayKey) n++
  }
  return n
}

// Open-position contribution. The fills read yields at most ONE dangling open cycle (FIFO over the
// single-instrument MES stream), which is the consistent partner to the round-trips from the same pass — so
// a currently-open position counts as 1 in-progress trade. (If multi-instrument trading ever makes multiple
// concurrent opens possible, the fills pairing itself would need per-contract segmentation; revisit then.)
export function openTradeCount(fills) {
  // version 2 (per account + contract): every open position counts; an older response had at most one
  if (fills && Array.isArray(fills.openPositions)) return fills.openPositions.length
  return fills && fills.openPosition ? 1 : 0
}

// Resolve today's trade count for the cap.
//   { count, source: 'override'|'live'|null, status: 'ok'|'stale'|'unavailable', ageMs, completed, open, reason }
// - status 'unavailable' <=> count null: caller MUST fail the gate closed (never a silent zero).
// - source 'override'    <=> a manual number is in play (caller MUST render the override marker).
export function resolveTradeCount({ fills, override = null, nowMs = null, staleMs = TRADECOUNT_STALE_MS } = {}) {
  // Manual override wins and is always marked. Clamp to a non-negative integer.
  if (override != null && override !== '' && Number.isFinite(Number(override))) {
    return { count: Math.max(0, Math.trunc(Number(override))), source: 'override', status: 'ok', ageMs: null, completed: null, open: null, reason: '' }
  }

  const hasData = fills && fills.connected && Array.isArray(fills.roundTrips)
  if (!hasData) {
    // SAFE DEGRADATION: never invent a zero. Report unavailable; the gate fails closed on this.
    // §25 import-off: the broker is never read — an explicit reason, never a zero; the gate asks for the self-report
    return { count: null, source: null, status: 'unavailable', ageMs: null, completed: null, open: null, reason: fills && fills.importOff ? 'trade count unavailable — ' + IMPORT_OFF_REASON : 'trade count unavailable — fills not loaded' }
  }

  // only VERIFIED data (account + contract separated) may count for the cap — otherwise fail closed (fillsVerification below)
  const v = fillsVerification(fills, nowMs)
  if (!v.ok) return { count: null, source: null, status: 'unavailable', ageMs: null, completed: null, open: null, reason: `trade count unavailable — ${v.reason}` }
  const completed = completedTripsToday(fills.roundTrips, nowMs)
  const open = openTradeCount(fills)
  const asOfMs = fills.asOf ? Date.parse(fills.asOf) : NaN
  const ageMs = Number.isFinite(asOfMs) && nowMs != null ? Math.max(0, nowMs - asOfMs) : null
  const stale = ageMs != null && ageMs > staleMs
  return { count: completed + open, source: 'live', status: stale ? 'stale' : 'ok', ageMs, completed, open, reason: '' }
}

// ---- Can today's broker-derived trade / loss counts be trusted as DISCIPLINE data? (fill-pairing repair) ----
// The server pairs fills into round trips per (verified account, exact contract) since response version 2
// (functions/tradovate-core.js). Anything else must not feed the trade cap or the loss limit as if verified:
//   - a response that is not version 2 (an older server paired fills across accounts and contracts),
//   - any fill in TODAY's session whose account could not be verified (unattributedFills),
//   - an open position whose account could not be verified.
// Then the counts are UNAVAILABLE: the gate fails closed and asks for the self-report, exactly as when the broker is not
// connected. Older days' unattributed fills do not affect today. (Kept in this module: it is in the Trade Review Lab's
// pinned import graph — src/test/review-privacy.test.js — so no new module joins it.)
export const FILLS_RESPONSE_VERSION = 2

// SERVER RESET (financial review F-H1): after an owner reset the server holds back every fill before the reset's seal
// band, so the trade date(s) of the reset would read as fewer trades / losses than really happened (fail-OPEN). The
// trade date containing the reset start AND the one containing the seal (heldUntil) can never have verified broker
// counts. An unreadable reset time blocks too. reset: { cutoffAt, heldUntil } from the fills response (or meta/reset).
// Doc §22 (the reviewer 2026-10-23): fills of the reset's SEAL SESSION are never imported automatically (they cannot be proven
// to be after the reset), so every trade date from the reset start up to the seal session's trade date (sealSession.
// tradeDate — the broker's label, possibly later than the naive one) is blocked too.
const TRADE_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
export function resetBlocksTradeDate(reset, nowMs) {
  if (!reset) return false
  if (!Number.isFinite(nowMs)) return true
  const today = etSessionDayKey(new Date(nowMs))
  const times = [reset.cutoffAt, reset.heldUntil ?? reset.cutoffAt].map((t) => Date.parse(t))
  if (times.some((t) => !Number.isFinite(t))) return true
  if (times.some((t) => etSessionDayKey(new Date(t)) === today)) return true
  const sealDate = reset.sealSession && reset.sealSession.tradeDate
  if (sealDate != null && !TRADE_DATE_RE.test(String(sealDate))) return true
  const from = etSessionDayKey(new Date(times[0]))
  return sealDate != null && today >= from && today <= sealDate
}
export const RESET_TODAY_REASON = 'today’s broker fills are not imported after the reset — enter your real counts'

// The session day a listed (unresolved / quarantined) fill belongs to: the broker trade date, else its time's session
// day; unreadable -> null (treated as today: never a verified count)
const listedDay = (f) => (f && typeof f.tradeDate === 'string' && TRADE_DATE_RE.test(f.tradeDate) ? f.tradeDate : Number.isFinite(Date.parse(f && f.timestamp)) ? etSessionDayKey(new Date(Date.parse(f.timestamp))) : null)
// Whether fills the server did NOT import after the reset touch today (unresolved: not proven new; quarantined: no
// account). A count without its list (an older response) is treated as touching today.
export function resetUnimportedToday(reset, nowMs) {
  if (!reset || reset.state !== 'done') return false
  const today = Number.isFinite(nowMs) ? etSessionDayKey(new Date(nowMs)) : null
  for (const [n, list] of [[reset.unresolvedCount, reset.unresolved], [reset.unresolvedBeforeCount, reset.unresolvedBefore], [reset.quarantinedCount, reset.quarantined]]) {
    if (Number(n) > 0 && !Array.isArray(list)) return true
    for (const f of Array.isArray(list) ? list : []) { const d = listedDay(f); if (d == null || today == null || d === today) return true }
  }
  return false
}

// -> { ok: true } | { ok: false, reason }   (fills: the accountFills response, already known to be connected)
export function fillsVerification(fills, nowMs) {
  if (fills && fills.reset && resetBlocksTradeDate(fills.reset, nowMs)) return { ok: false, reason: RESET_TODAY_REASON }
  // sec LOW (fail-open): after a reset the broker positions could not be read this poll -> never verified counts
  if (fills && fills.reset && fills.reset.state === 'done' && fills.reset.positionsCheck === 'unreadable') return { ok: false, reason: 'positions could not be checked since the reset — counts are not verified' }
  // the broker's live position does not match the fills since the reset on some contract — counts are not verifiable.
  // Ruling 3: with an owner-statement boundary the broker CONTRADICTS that statement (said so, never verified)
  if (fills && fills.reset && (Number(fills.reset.withheld) > 0 || Number(fills.reset.positionMismatch) > 0)) {
    return { ok: false, reason: fills.reset.boundaryVerified === false && fills.reset.state === 'done' ? 'the broker’s position does not match your no-open-position statement at the reset — broker drafts are withheld and counts are not verified' : 'the broker position does not match the fills since the reset — counts are not verified' }
  }
  // doc §22: fills of today the server did not import (not proven after the reset, or no account) — never verified
  if (fills && fills.reset && resetUnimportedToday(fills.reset, nowMs)) return { ok: false, reason: 'some of today’s broker fills were not imported after the reset (not proven to be after it, or no account) — counts are not verified' }
  if (!fills || fills.version !== FILLS_RESPONSE_VERSION) {
    return { ok: false, reason: 'the broker data is not separated by account and contract (older server) — counts are not verified' }
  }
  // a version-2 response must be complete, and "today" must be known — anything else is not verifiable
  if (!Array.isArray(fills.unattributedFills) || !Array.isArray(fills.openPositions) || !Array.isArray(fills.roundTrips) || !Number.isFinite(nowMs)) {
    return { ok: false, reason: 'the broker data is incomplete — counts are not verified' }
  }
  const today = etSessionDayKey(new Date(nowMs))
  // a trip of today whose account is unknown or whose stream may be missing a fill ('unverified') cannot count
  for (const t of fills.roundTrips) {
    const exit = Date.parse(t && t.exitTs)
    const isToday = !Number.isFinite(exit) || etSessionDayKey(new Date(exit)) === today
    if (isToday && (!t || t.accountId == null || t.attribution === 'unverified' || t.attribution === 'unattributed')) {
      return { ok: false, reason: 'one of today’s trips could not be verified for its account — counts are not verified' }
    }
  }
  for (const f of fills.unattributedFills || []) {
    const t = Date.parse(f && f.timestamp)
    if (!Number.isFinite(t) || etSessionDayKey(new Date(t)) === today) {
      return { ok: false, reason: 'some of today’s fills could not be matched to an account — counts are not verified' }
    }
  }
  if ((fills.openPositions || []).some((o) => !o || o.accountId == null)) {
    return { ok: false, reason: 'an open position could not be matched to an account — counts are not verified' }
  }
  if ((fills.openPositions || []).some((o) => o.attribution === 'unverified')) {
    return { ok: false, reason: 'an open position may be mis-paired (a fill of unknown account on its contract) — counts are not verified' }
  }
  return { ok: true }
}

export default resolveTradeCount
