// DISCIPLINE GUARD V1 — the trader's VOLUNTARY pause. PURE (the clock is passed in).
//
// A pause is a self-chosen, advisory timer with a persisted start and end INSTANT (wall clock), so a reload, a tab
// switch or navigation never resets it. It does NOT block orders, lock an account or reach the broker (there is no
// broker connection), and its end is never a GO or an approval to trade. If the browser was closed, nothing is assumed
// about whether the trader traded.
//
// kinds: 'pause'    — a voluntary pause of the trader's chosen length
//        'loss'     — "I just closed a losing trade": USER-REPORTED; it never changes imported P&L, the Journal, the
//                     Session Declaration or the day's loss count
//        'stop-day' — "I have reached my personal stop for the day": until the next trading day (18:00 ET)
// record: { id, kind, startAt, endAt, minutes|null, h, e, source: 'user-reported', endedAt?, endedNote? }

import { tradingDayOf } from '../review/time.js'

export const PAUSE_KINDS = ['pause', 'loss', 'stop-day']
export const PAUSE_MIN = 1
export const PAUSE_MAX = 480
const SKEW_MS = 2 * 60000 // the device clock may move a little; more than this backwards is said

// the next 18:00 ET roll after `now` (DST-safe: searched with the same trading-day function the gates use)
export function nextRoll(now) {
  const day = tradingDayOf(now)
  // first hour step whose trading day differs (at most 4 days: weekends and holidays included), then to the second
  let lo = now, hi = null
  for (let t = now + 3600000; t <= now + 96 * 3600000; t += 3600000) { if (tradingDayOf(t) !== day) { hi = t; break } lo = t }
  if (hi == null) return now + 24 * 3600000
  while (hi - lo > 1000) { const mid = Math.floor((lo + hi) / 2); if (tradingDayOf(mid) === day) lo = mid; else hi = mid }
  return hi
}

const okId = (id) => typeof id === 'string' && /^gp-[0-9a-z]{6,40}$/.test(id)
const fin = (v) => Number.isFinite(v) && v > 0

export function pauseError(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return 'a pause is malformed'
  if (!okId(p.id) || !PAUSE_KINDS.includes(p.kind) || !fin(p.startAt) || !fin(p.endAt) || p.endAt <= p.startAt) return 'a pause is malformed'
  if (p.source !== 'user-reported') return 'a pause is malformed'
  if (p.kind !== 'stop-day' && !(Number.isInteger(p.minutes) && p.minutes >= PAUSE_MIN && p.minutes <= PAUSE_MAX)) return 'a pause is malformed'
  if (p.endedAt != null && !(fin(p.endedAt) && p.endedAt >= p.startAt)) return 'a pause is malformed'
  if (!(p.h == null || typeof p.h === 'string') || !(p.e == null || typeof p.e === 'string')) return 'a pause is malformed'
  if (p.endedNote != null && (typeof p.endedNote !== 'string' || p.endedNote.length > 300)) return 'a pause is malformed'
  // security review L1: only known fields, bounded ids, and an end that matches the chosen length (stop-day: at most 4 days)
  if (!Object.keys(p).every((k) => ['id', 'kind', 'startAt', 'endAt', 'minutes', 'h', 'e', 'source', 'endedAt', 'endedNote'].includes(k))) return 'a pause is malformed'
  if ((p.h != null && p.h.length > 80) || (p.e != null && p.e.length > 80)) return 'a pause is malformed'
  if (p.kind === 'stop-day' ? p.endAt - p.startAt > 4 * 24 * 3600000 : p.endAt - p.startAt !== p.minutes * 60000) return 'a pause is malformed'
  return null
}

// -> { pause } | { error }
export function startPause(kind, { minutes = null, now, id, h = null, e = null }) {
  if (!PAUSE_KINDS.includes(kind)) return { error: 'unknown pause' }
  if (kind !== 'stop-day' && !(Number.isInteger(minutes) && minutes >= PAUSE_MIN && minutes <= PAUSE_MAX)) return { error: `choose ${PAUSE_MIN} to ${PAUSE_MAX} minutes` }
  const endAt = kind === 'stop-day' ? nextRoll(now) : now + minutes * 60000
  const p = { id, kind, startAt: now, endAt, minutes: kind === 'stop-day' ? null : minutes, h, e, source: 'user-reported' }
  const err = pauseError(p)
  return err ? { error: err } : { pause: p }
}

export const inScope = (p, { historyId = null, evalId = null, mode = 'legacy' } = {}) =>
  (p.h != null && p.h === historyId) || (p.h == null && mode === 'workspace' && p.e != null && p.e === evalId) || (p.h == null && historyId == null && mode === 'legacy' && p.e == null)

// -> { active: pause|null, remainingMs, clockBehind, lastEnded: pause|null }
// active: started, not ended early, and its end instant not reached. A device clock moved BACK before the pause's start
// keeps the pause active (it is never silently cleared) and is said (clockBehind); the remaining time is then unknown.
export function pauseState(pauses, now, scope) {
  const mine = (pauses || []).filter((p) => inScope(p, scope)).sort((a, b) => a.startAt - b.startAt)
  let active = null
  for (const p of mine) if (p.endedAt == null && now < p.endAt) active = !active || p.endAt > active.endAt ? p : active
  const clockBehind = Boolean(active && now < active.startAt - SKEW_MS)
  const ended = mine.filter((p) => p !== active && (p.endedAt != null || now >= p.endAt))
  const lastEnded = ended.length ? ended.reduce((a, b) => ((b.endedAt || b.endAt) > (a.endedAt || a.endAt) ? b : a)) : null
  return { active, remainingMs: active && !clockBehind ? active.endAt - now : null, clockBehind, lastEnded }
}

// Ending a pause before its time is a deliberate act: it needs `confirmed` (the UI asks first) and keeps the record.
export function endEarly(p, { now, confirmed, note = '' }) {
  if (!confirmed) return { error: 'ending a pause early needs your confirmation' }
  if (p.endedAt != null || now >= p.endAt) return { error: 'this pause has already ended' }
  const q = { ...p, endedAt: Math.max(now, p.startAt), ...(note ? { endedNote: String(note).slice(0, 300) } : {}) }
  return { pause: q }
}

export function fmtRemaining(ms) {
  if (ms == null) return null
  const s = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m}:${String(sec).padStart(2, '0')}`
}

export const PAUSE_LABEL = { pause: 'Voluntary pause', loss: 'Pause after a loss you reported', 'stop-day': 'Stopped for the day (your decision)' }
