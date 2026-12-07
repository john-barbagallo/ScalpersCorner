// DISCIPLINE GUARD V1 — where the trader's rule versions and voluntary pauses are KEPT. PURE (storage injected).
//
// Device-local, per signed-in user (like the trade plans, execution/planStore.js): localStorage `tc-guard-<scope>`, one
// sealed record { v: 1, versions: [...], pauses: [...], check: sha256 }. An unreadable or altered record is reported and
// never written over (fail closed). Nothing is sent anywhere; no Firestore change.
//
// versions: the rules as SAVED, each with its effective instant `at` (device clock) and its history / evaluation (h, e).
// A save never edits an earlier version, so adherence is always judged against the rules in force when an entry was
// made, and changing preferences never rewrites history. A WEAKER version needs `weakened: [what]` (the UI asks first)
// — kept as the audit trail, not as a judgement.
// pauses: pause.js records (user-reported). Ending one early keeps it, with endedAt.
//
// Backup: an OPTIONAL section of the Daily notes & discipline file (backup/deviceNotes.js):
//   disciplineGuard: { v: 1, owner: <scope>, versions, pauses } + disciplineGuardSha256 + counts.disciplineGuard
// Restore is additive by id: missing -> added; identical -> already here; same id, other content -> THIS DEVICE'S is kept;
// another sign-in's -> never added; a device whose record cannot be read -> nothing written.

import { sha256Hex } from '../review/sha256.js'
import { canonical } from '../review/archive.js'
import { isScope } from '../review/storageScope.js'
import { rulesError } from './rules.js'
import { pauseError } from './pause.js'

export const GUARD_STORE_VERSION = 1
export const VERSIONS_MAX = 2000 // financial review L7: versions are never pruned (adherence needs them); small records
export const PAUSES_MAX = 600
export const guardKey = (scope) => (isScope(scope) ? `tc-guard-${scope}` : null)

const okVid = (id) => typeof id === 'string' && /^gv-[0-9a-z]{6,40}$/.test(id)
export function versionError(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v) || !okVid(v.id) || !(Number.isFinite(v.at) && v.at > 0)) return 'a rule version is malformed'
  if (!(v.h == null || (typeof v.h === 'string' && v.h.length <= 80)) || !(v.e == null || (typeof v.e === 'string' && v.e.length <= 80))) return 'a rule version is malformed'
  if (rulesError(v.rules)) return 'a rule version is malformed'
  if (!Array.isArray(v.weakened) || v.weakened.length > 10 || v.weakened.some((w) => typeof w !== 'string' || w.length > 200)) return 'a rule version is malformed'
  const extra = Object.keys(v).filter((k) => !['id', 'at', 'h', 'e', 'rules', 'weakened'].includes(k))
  return extra.length ? 'a rule version is malformed' : null
}
export function guardError(g) {
  if (!g || !Array.isArray(g.versions) || !Array.isArray(g.pauses)) return 'the discipline guard record is malformed'
  if (g.versions.length > VERSIONS_MAX) return `this device keeps at most ${VERSIONS_MAX} saved rule versions`
  if (g.pauses.length > PAUSES_MAX) return 'the discipline guard record is too large'
  for (const v of g.versions) { const e = versionError(v); if (e) return e }
  for (const p of g.pauses) { const e = pauseError(p); if (e) return e }
  const ids = [...g.versions.map((v) => v.id), ...g.pauses.map((p) => p.id)]
  if (new Set(ids).size !== ids.length) return 'the discipline guard record repeats an id'
  return null
}

const seal = (body) => ({ ...body, check: sha256Hex(JSON.stringify(body)) })
export const guardRecord = (g) => JSON.stringify(seal({ v: GUARD_STORE_VERSION, versions: g.versions, pauses: g.pauses }))

// raw stored string -> { versions, pauses, invalid }
export function readGuard(raw) {
  const none = { versions: [], pauses: [], invalid: false }
  if (raw == null) return none
  try {
    const r = JSON.parse(raw)
    const { check, ...body } = r || {}
    if (typeof check !== 'string' || sha256Hex(JSON.stringify(body)) !== check || r.v !== GUARD_STORE_VERSION || guardError(r)) return { ...none, invalid: true }
    return { versions: r.versions, pauses: r.pauses, invalid: false }
  } catch { return { ...none, invalid: true } }
}

// Pruning on write: the oldest ENDED pauses go first when the cap is reached (an active one never); versions are never pruned
export function prunePauses(pauses, now) {
  if (pauses.length <= PAUSES_MAX) return pauses
  const live = pauses.filter((p) => p.endedAt == null && now < p.endAt)
  const done = pauses.filter((p) => !live.includes(p)).sort((a, b) => (a.endedAt || a.endAt) - (b.endedAt || b.endAt))
  return [...done.slice(done.length - (PAUSES_MAX - live.length)), ...live].sort((a, b) => a.startAt - b.startAt)
}

// ---- backup section ----
export const GUARD_SECTION_VERSION = 1
export const guardSection = (g, owner) => ({ v: GUARD_SECTION_VERSION, owner, versions: g.versions, pauses: g.pauses })
export const guardDigest = (sec) => sha256Hex(canonical(sec))
export function readGuardSection(sec) {
  if (!sec || typeof sec !== 'object' || Array.isArray(sec) || sec.v !== GUARD_SECTION_VERSION || !Array.isArray(sec.versions) || !Array.isArray(sec.pauses)) return { error: 'the discipline guard records in the file are malformed' }
  if (!isScope(sec.owner)) return { error: 'the discipline guard records in the file do not say whose they are' }
  const e = guardError(sec)
  if (e) return { error: `${e} (in the file)` }
  return { owner: sec.owner, versions: sec.versions, pauses: sec.pauses }
}

const same = (a, b) => canonical(a) === canonical(b)
// local: { versions, pauses, invalid }; incoming: { owner, versions, pauses } | null
// -> { status: 'ok'|'none'|'other-user'|'local-unreadable', addV, addP, same, kept, overCap }
export function planGuardRestore(local, incoming, { scope }) {
  const empty = { addV: [], addP: [], same: 0, kept: [], overCap: false }
  if (!incoming || (!incoming.versions.length && !incoming.pauses.length)) return { status: 'none', ...empty }
  if (incoming.owner !== scope) return { status: 'other-user', ...empty }
  if (!local || local.invalid) return { status: 'local-unreadable', ...empty }
  const mine = new Map([...local.versions, ...local.pauses].map((x) => [x.id, x]))
  const addV = [], addP = [], kept = []
  let sameN = 0
  for (const [list, out] of [[incoming.versions, addV], [incoming.pauses, addP]]) {
    for (const x of list) {
      const cur = mine.get(x.id)
      if (cur) { if (same(cur, x)) sameN++; else kept.push(x.id); continue }
      out.push(x)
    }
  }
  const overCap = local.versions.length + addV.length > VERSIONS_MAX || local.pauses.length + addP.length > PAUSES_MAX
  return { status: 'ok', addV, addP, same: sameN, kept, overCap }
}
export function applyGuardRestore(local, plan) {
  if (!plan || plan.status !== 'ok' || plan.overCap || (!plan.addV.length && !plan.addP.length)) return null
  const next = { versions: [...local.versions, ...plan.addV].sort((a, b) => a.at - b.at), pauses: [...local.pauses, ...plan.addP].sort((a, b) => a.startAt - b.startAt) }
  return guardError(next) ? null : next
}

let seq = 0
export const newGuardId = (prefix, now = Date.now()) => `${prefix}-${now.toString(36)}${(seq++ % 1296).toString(36).padStart(2, '0')}${Math.floor(Math.random() * 46656).toString(36).padStart(3, '0')}`
