// V2.4 TRADING INTELLIGENCE — the device's READINESS & MARKET OBSERVATION LOG. PURE (storage injected by the caller).
//
// Why it exists (evidence audit 2026-11-16, docs/cockpit2/V2_4_INTELLIGENCE_LAB.md §1): the Session Check keeps focus,
// stress, sleep, ATR, ATR baseline and VIX in ONE device record for the current trade date and deletes it at the 18:00 ET
// roll (session/entryStore.js). Nothing kept a history, so no readiness could ever be compared with results. This log
// records, FROM NOW ON, each value the trader enters, with the instant it was entered — it never reconstructs the past.
//
//   * one observation per change: { f: field, v: value | null (cleared), at: entered-at ms, d: ES trade date,
//     h: the CURRENT account history id when entered | null, e: the current evaluation id | null,
//     src: 'feed' | 'user' (VIX only), close: 'value|closeDate|kind' (a confirmed VIX feed close only) }
//   * the same value for the same field, date, history and evaluation is never logged twice (a reload restores the day's
//     record: nothing new is observed); a value first logged under another history / evaluation of the same date is
//     logged for the current one at the moment of the switch, never back-dated (review H1);
//   * the caller logs only once the account list and the evaluation list are settled (review L2);
//   * stays on this device (localStorage, per signed-in user scope) — like the Session Check record, nothing here is sent
//     anywhere; it is carried by the Daily notes & discipline file (intel/observationBackup.js, since TI V1.1);
//   * sealed with a checksum; an unreadable or altered log is reported and never overwritten (fail closed).

import { sha256Hex } from '../review/sha256.js'
import { isScope } from '../review/storageScope.js'
import { INTEL_RULES } from './intelConfig.js'

export const OBS_LOG_VERSION = 1
export const OBS_FIELDS = Object.freeze(['focus', 'stress', 'sleep', 'atr', 'atrBaseline', 'vix'])
export const obsLogKey = (scope) => (isScope(scope) ? `tc-intel-obs-${scope}` : null)

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const VIX_BUCKETS = ['LOW', 'NORMAL', 'HIGH']
const isRating = (v) => Number.isInteger(v) && v >= 1 && v <= 10
const isPositive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 1e7

export function okValue(f, v) {
  if (v === null) return true
  if (f === 'focus' || f === 'stress' || f === 'sleep') return isRating(v)
  if (f === 'atr' || f === 'atrBaseline') return isPositive(v)
  if (f === 'vix') return VIX_BUCKETS.includes(v)
  return false
}

export function okObservation(o) {
  if (!o || typeof o !== 'object' || !OBS_FIELDS.includes(o.f) || !okValue(o.f, o.v)) return false
  if (!Number.isSafeInteger(o.at) || o.at <= 0 || !DAY_RE.test(String(o.d))) return false
  if (o.h !== null && !(typeof o.h === 'string' && ID_RE.test(o.h))) return false
  if (o.e !== null && !(typeof o.e === 'string' && ID_RE.test(o.e))) return false
  if (o.f === 'vix' && o.v !== null) {
    if (o.src !== 'feed' && o.src !== 'user') return false
    if (o.src === 'feed' && !(typeof o.close === 'string' && /^\d+(\.\d+)?\|\d{4}-\d{2}-\d{2}\|[a-z-]*$/.test(o.close))) return false
    if (o.src === 'user' && o.close != null) return false
  } else if (o.src != null || o.close != null) return false
  return true
}

const sealed = (body) => ({ ...body, check: sha256Hex(JSON.stringify(body)) })
export const logRecord = (obs) => JSON.stringify(sealed({ v: OBS_LOG_VERSION, obs }))

// raw stored string -> { obs, invalid }
export function readLog(raw) {
  if (raw == null) return { obs: [], invalid: false }
  try {
    const r = JSON.parse(raw)
    const { check, ...body } = r || {}
    if (typeof check !== 'string' || sha256Hex(JSON.stringify(body)) !== check || r.v !== OBS_LOG_VERSION || !Array.isArray(r.obs)) return { obs: [], invalid: true }
    if (!r.obs.every(okObservation)) return { obs: [], invalid: true }
    return { obs: r.obs, invalid: false }
  } catch { return { obs: [], invalid: true } }
}

const dayNum = (d) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) / 86400000
const num = (x) => (x == null || x === '' ? null : Number(x))

// The value the Session Check entry holds now, in the log's shape (null = not entered / cleared).
function entryValue(f, entries, tradeDate) {
  const e = entries && entries[f]
  if (!e || e.sessionKey !== tradeDate) return { v: null, at: null }
  let v = e.value
  if (f === 'focus' || f === 'stress' || f === 'sleep') v = num(v)
  else if (f === 'atr' || f === 'atrBaseline') v = num(v)
  if (!okValue(f, v)) return { v: null, at: null } // a typed 0 / unreadable value is not an observation
  return { v, at: e.enteredAtMs }
}

// Today's Session Check entries -> the log with any NEW observation appended (the same array when nothing changed).
//   historyId / evalId: the CURRENT account history and evaluation (what the Session Check describes, App.jsx V2.1).
export function observeEntries(obs, { entries, tradeDate, historyId = null, evalId = null, nowMs }) {
  if (!DAY_RE.test(String(tradeDate))) return obs
  const h = typeof historyId === 'string' && ID_RE.test(historyId) ? historyId : null
  const ev = typeof evalId === 'string' && ID_RE.test(evalId) ? evalId : null
  const added = []
  for (const f of OBS_FIELDS) {
    const { v, at } = entryValue(f, entries, tradeDate)
    const last = [...obs, ...added].reverse().find((o) => o.f === f && o.d === tradeDate && o.h === h && o.e === ev)
    let src = null, close = null
    if (f === 'vix' && v !== null) {
      src = entries.vixSource && entries.vixSource.sessionKey === tradeDate && entries.vixSource.value === 'feed' ? 'feed' : 'user'
      const c = entries.vixFeedClose && entries.vixFeedClose.sessionKey === tradeDate ? String(entries.vixFeedClose.value) : null
      close = src === 'feed' && c && /^\d+(\.\d+)?\|\d{4}-\d{2}-\d{2}\|[a-z-]*$/.test(c) ? c : null
      if (src === 'feed' && !close) src = 'user' // a feed bucket with no readable close cannot name its source: kept as typed
    }
    if (!last && v === null) continue // nothing entered, nothing withdrawn
    if (last && last.v === v && (last.src ?? null) === src && (last.close ?? null) === close) continue
    // review H1: the Session Check record is per user and trade date, not per history. A value already observed for this
    // date under ANOTHER history or evaluation (a same-day "Start fresh", a new evaluation) was a statement about that
    // one: it is attributed to the current one only from now, never back-dated to its original entry time.
    const elsewhere = !last && [...obs, ...added].some((x) => x.f === f && x.d === tradeDate && (x.h !== h || x.e !== ev))
    const o = { f, v, at: v === null || elsewhere ? nowMs : at, d: tradeDate, h, e: ev }
    if (src) o.src = src
    if (close) o.close = close
    if (okObservation(o)) added.push(o)
  }
  if (!added.length) return obs
  return prune([...obs, ...added], tradeDate)
}

// oldest dropped beyond LOG_KEEP_DAYS (from today's trade date) or LOG_MAX observations
export function prune(obs, today) {
  const t = dayNum(today)
  const kept = obs.filter((o) => t - dayNum(o.d) <= INTEL_RULES.LOG_KEEP_DAYS)
  return kept.length > INTEL_RULES.LOG_MAX ? kept.slice(kept.length - INTEL_RULES.LOG_MAX) : kept
}
