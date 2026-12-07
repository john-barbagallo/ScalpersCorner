// TRADING INTELLIGENCE V1.1 — BACKUP & RESTORE of the readiness & market OBSERVATION LOG (observationLog.js). PURE: no DOM,
// no storage, no network. Carried as an OPTIONAL section of the existing "Daily notes & discipline" file
// (backup/deviceNotes.js, version 1 unchanged) — the log is device-local exactly like the notes and the discipline records.
//
// Section: { v: 1, owner: <storage scope of the signed-in user who exported it>, obs: [ observation, … ] }
//   * obs: the stored observations EXACTLY as the device keeps them ({ f, v, at, d, h, e, src?, close? }), checked with the
//     log's own validator — nothing derived, nothing filled in (a cleared value stays null, an absent field stays absent).
//   * owner: the scope (a non-reversible digest of the sign-in, review/storageScope.js) — the same on every browser for the
//     same user. A section whose owner is not the signed-in user is never restored (another person's readiness must not
//     enter this user's evidence), whatever else the file holds.
//
// Restore (planObservations / applyObservations) is ADDITIVE and deterministic, by GROUP and by identity:
//   group    = field + trade date + account history + evaluation  (what Trading Intelligence reads as ONE sequence: its
//              latest pre-trade value counts, intel/link.js)
//   identity = group + the instant it was entered (at)
//   * a group this device has NO observation in -> the file's observations of it are added, with their ORIGINAL instant,
//                                                  history and evaluation (never re-stamped)
//   * a group this device already has            -> nothing of it is added (integrity review M1: account history ids are
//                                                  per browser — 'h-primary' exists everywhere — so another device's
//                                                  readings of the same field and day must never be mixed into this
//                                                  device's sequence, where they could change its latest pre-trade value
//                                                  or turn a snapshot into a conflict). The file's observations that
//                                                  are identical are "already here"; the others are "kept separate"
//   * identical to one already here              -> counted once: a sample never grows by a repeat restore
//   * on the CURRENT trade date               -> not restored: today's readings belong to the Session Check record of the
//                                                device they are entered on (a restored one could otherwise be logged
//                                                again by that record and counted twice); the file can be restored again
//                                                after the 18:00 ET roll
//   * older than the log keeps (LOG_KEEP_DAYS) -> not restored (the log would drop it at its next write: never a promise
//                                                it cannot keep)
//   * more than the log can hold (LOG_MAX)     -> nothing from the section is added (as the notes' cap)
//   * an unreadable log on this device         -> nothing is added (the log is never overwritten while it cannot be read)
// Restored observations are appended after this device's own, so the order of today's observations — the only ones the
// Session Check compares against — never changes. Trading Intelligence sorts each field by its instant (intel/link.js),
// so pre-trade / after-start meaning and every join (history, evaluation, trade date) are those of the original record.

import { sha256Hex } from '../review/sha256.js'
import { canonical } from '../review/archive.js'
import { isScope } from '../review/storageScope.js'
import { okObservation } from './observationLog.js'
import { INTEL_RULES } from './intelConfig.js'
import { etSessionDayKey } from '../account/tradeCount.js'

export const OBS_SECTION_VERSION = 1
const KEYS = ['f', 'v', 'at', 'd', 'h', 'e', 'src', 'close']

// exactly the stored shape, fixed key order, optional keys only when present
export function cleanObservation(o) {
  const out = {}
  for (const k of KEYS) if (Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined) out[k] = o[k]
  return out
}
const identity = (o) => JSON.stringify([o.f, o.d, o.h, o.e, o.at])
const group = (o) => JSON.stringify([o.f, o.d, o.h, o.e])
const content = (o) => JSON.stringify(cleanObservation(o))
const dayNum = (d) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) / 86400000

// the section for a file. obs: the device log's observations; owner: the signed-in user's scope
export function observationsSection(obs, owner) {
  return { v: OBS_SECTION_VERSION, owner, obs: (obs || []).map(cleanObservation) }
}
export const observationsDigest = (section) => sha256Hex(canonical(section))

// The device enters an observation within its trade date (observationLog.js: the entry's time, or "now" for a clear /
// a switch); a few minutes of grace cover the clock tick at the 18:00 ET roll. Anything else (an instant weeks away from
// its date) no device wrote (integrity review M2).
const ROLL_GRACE_MS = 5 * 60 * 1000
const atFitsDay = (o) => etSessionDayKey(new Date(o.at)) === o.d || etSessionDayKey(new Date(o.at - ROLL_GRACE_MS)) === o.d

// a section from a file -> { owner, obs } | { error }. Every observation must be one the device itself could store, with
// no other key, entered within its trade date; anything else refuses the WHOLE section.
export function readObservationsSection(sec) {
  if (!sec || typeof sec !== 'object' || Array.isArray(sec) || sec.v !== OBS_SECTION_VERSION || !Array.isArray(sec.obs)) return { error: 'the readiness observations in the file are malformed' }
  if (!isScope(sec.owner)) return { error: 'the readiness observations in the file do not say whose they are' }
  if (sec.obs.length > INTEL_RULES.LOG_MAX) return { error: 'the file holds more readiness observations than this device can keep' }
  for (const o of sec.obs) {
    if (!okObservation(o) || content(o) !== JSON.stringify(o)) return { error: 'a readiness observation in the file is malformed' }
    if (!atFitsDay(o)) return { error: 'a readiness observation in the file has a time outside its trading day' }
  }
  return { owner: sec.owner, obs: sec.obs.map(cleanObservation) }
}

// What restoring `incoming` ({ owner, obs }) into this device would do.
//   local: { obs, invalid } (observationLog.readLog), scope: the signed-in user's, today: the current ES trade date,
//   knownHistories: ids of the account histories on this browser (null = not known: not counted)
// -> { status: 'ok' | 'other-user' | 'local-unreadable' | 'none', add: [obs], same, conflicts: [{ incoming, group }],
//      today, tooOld, overCap, unlinked, days: { first, last } | null, evaluations, todayDate }
//   conflicts: the file's observations of a group this device already has readings in (kept separate, not added)
export function planObservations(local, incoming, { scope, today, knownHistories = null }) {
  const empty = { add: [], same: 0, conflicts: [], today: 0, tooOld: 0, overCap: false, unlinked: 0, days: null, evaluations: 0 }
  if (!incoming || !incoming.obs.length) return { status: 'none', ...empty }
  if (incoming.owner !== scope) return { status: 'other-user', ...empty }
  if (!local || local.invalid) return { status: 'local-unreadable', ...empty }
  const mine = new Map(), localGroups = new Set()
  for (const o of local.obs) { if (!mine.has(identity(o))) mine.set(identity(o), o); localGroups.add(group(o)) }
  const add = [], conflicts = []
  let same = 0, todayN = 0, tooOld = 0
  const t = /^\d{4}-\d{2}-\d{2}$/.test(String(today)) ? dayNum(today) : null
  for (const o of incoming.obs) {
    if (t != null && o.d >= today) { todayN++; continue }
    if (t != null && t - dayNum(o.d) > INTEL_RULES.LOG_KEEP_DAYS) { tooOld++; continue }
    const k = identity(o)
    const cur = mine.get(k)
    if (cur && content(cur) === content(o)) { same++; continue }
    if (localGroups.has(group(o))) { conflicts.push({ incoming: o, group: group(o) }); continue }
    if (cur) { conflicts.push({ incoming: o, group: group(o) }); continue } // an in-file repeat of one instant with another value
    mine.set(k, o); add.push(o)
  }
  add.sort((a, b) => a.at - b.at || (a.f < b.f ? -1 : a.f > b.f ? 1 : 0))
  const days = add.length ? { first: add.reduce((m, o) => (o.d < m ? o.d : m), add[0].d), last: add.reduce((m, o) => (o.d > m ? o.d : m), add[0].d) } : null
  const known = knownHistories ? new Set(knownHistories) : null
  return {
    status: 'ok', add, same, conflicts, today: todayN, tooOld,
    overCap: local.obs.length + add.length > INTEL_RULES.LOG_MAX,
    unlinked: known ? add.filter((o) => o.h != null && !known.has(o.h)).length : 0,
    days, evaluations: new Set(add.filter((o) => o.e != null).map((o) => o.e)).size, todayDate: today,
  }
}

// the device log after the restore (null = nothing to write). Past trade dates are merged in time order (the log keeps its
// LOG_MAX newest by position: integrity review L2); the current trade date's observations — the only ones the Session
// Check compares against — stay exactly where they were, last.
export function applyObservations(localObs, plan) {
  if (!plan || plan.status !== 'ok' || plan.overCap || !plan.add.length) return null
  const today = plan.todayDate
  const isPast = (o) => !today || o.d < today
  const past = [...localObs.filter(isPast), ...plan.add].map((o, i) => [o, i]).sort((a, b) => a[0].at - b[0].at || a[1] - b[1]).map(([o]) => o)
  return [...past, ...localObs.filter((o) => !isPast(o))]
}
