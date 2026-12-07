// Session-scoped user entries. PURE (no React/network/storage).
//
// Anything the trader types for the Session Check — readiness ratings, VIX, ATR, self-reported trade / loss
// counts, a balance — belongs to ONE ES trade date. An entry remembers the trade date it was made for and stops
// counting at the 18:00 ET trade-date roll: after the roll it is EXPIRED (kept only so the UI can say so) and the
// value reads as "not entered". Nothing is persisted: entries live in memory and vanish on reload.
//
// The trade-date key is the same DST-safe helper the broker trade count uses (etSessionDayKey: 18:00 ET rolls to
// the next date), so a self-reported count and a broker count can never disagree about which session they cover.

import { etSessionDayKey } from '../account/tradeCount.js'

export const sessionKeyAt = (nowMs) => etSessionDayKey(new Date(nowMs))

// A new entry for the session that contains nowMs. value null/'' -> no entry (cleared).
export function makeEntry(value, nowMs) {
  if (value == null || value === '' || (typeof value === 'number' && !Number.isFinite(value))) return null
  return { value, sessionKey: sessionKeyAt(nowMs), enteredAtMs: nowMs }
}

// The entry's value if it belongs to the session that contains nowMs, else null.
export function currentValue(entry, nowMs) {
  if (!entry) return null
  return entry.sessionKey === sessionKeyAt(nowMs) ? entry.value : null
}

// true when an entry exists but was made for an earlier (or later) trade date.
export function isExpired(entry, nowMs) {
  return Boolean(entry) && entry.sessionKey !== sessionKeyAt(nowMs)
}

// The keys of every expired entry in a map of entries — for "your entry from <date> expired" notices.
export function expiredKeys(entries, nowMs) {
  return Object.entries(entries || {}).filter(([, e]) => isExpired(e, nowMs)).map(([k]) => k)
}
