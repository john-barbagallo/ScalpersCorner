// TRADING INTELLIGENCE V1 — the findings the trader explicitly ADOPTED as a voluntary rule, with the evidence as it was
// at that moment. PURE (storage injected by the caller, like guard/guardStore.js).
//
// Device-local, per signed-in user: localStorage `tc-adopt-<scope>`, one sealed record { v: 1, items: [...], check }.
// An unreadable or altered record is reported and never written over (fail closed). Nothing is sent anywhere.
//
// item: { id, at, h, e, account, finding, title, ruleKey, versionId, change, filters, evidence }
//   at        the adoption instant (device clock) — the split for "before" / "after"
//   h / e     the account history / evaluation it belongs to (matched like trade plans and rule versions)
//   versionId the Discipline Guard rule version saved with it (or the version already in force when the rule was already
//             as strict: change 'same')
//   evidence  the finding's OWN figures when adopted (group / rest stats, the counted trade keys, the uncertain count,
//             the engine version). Later imports never rewrite it: progress shows it as stored, beside what came after.
// An item's evidence is never edited. The one later change is "stop tracking" (`endedAt`, set once, confirmed): it removes
// nothing from the guard (the rule stays until the trader changes it in Session Check), it only ends the comparison there.

import { sha256Hex } from '../review/sha256.js'
import { canonical } from '../review/archive.js'
import { isScope } from '../review/storageScope.js'

export const ADOPT_STORE_VERSION = 1
export const ADOPT_MAX = 300
export const KEYS_MAX = 500
export const adoptKey = (scope) => (isScope(scope) ? `tc-adopt-${scope}` : null)

const obj = (v) => v != null && typeof v === 'object' && !Array.isArray(v)
const str = (v, n) => typeof v === 'string' && v.length > 0 && v.length <= n
const optStr = (v, n) => v == null || (typeof v === 'string' && v.length <= n)
const int = (v) => Number.isInteger(v) && v >= 0
const fin = (v) => v == null || Number.isFinite(v)
const only = (o, keys) => Object.keys(o).every((k) => keys.includes(k))
const DAY = /^\d{4}-\d{2}-\d{2}$/
const FINDING_KEYS = ['post-loss-quick', 'losing-run', 'rapid-reentry', 'burst']
const RULE_KEYS = ['loss', 'streak', 'gap', 'window']
const SIDE_KEYS = ['n', 'wins', 'losses', 'scratches', 'winRate', 'avgCents', 'totalCents']

const sideError = (s) => !obj(s) || !only(s, SIDE_KEYS) || !int(s.n) || !int(s.wins) || !int(s.losses) || !int(s.scratches) || !fin(s.winRate) || !fin(s.avgCents) || !Number.isInteger(s.totalCents)

export function itemError(x) {
  const bad = 'an adopted finding is malformed'
  if (!obj(x) || !/^fa-[0-9a-z]{6,40}$/.test(String(x.id)) || !(Number.isFinite(x.at) && x.at > 0)) return bad
  if (!only(x, ['id', 'at', 'h', 'e', 'account', 'finding', 'title', 'ruleKey', 'versionId', 'change', 'filters', 'evidence', 'endedAt'])) return bad
  if (!optStr(x.h, 80) || !optStr(x.e, 80) || !str(x.account, 120) || !FINDING_KEYS.includes(x.finding) || !str(x.title, 200) || !RULE_KEYS.includes(x.ruleKey)) return bad
  if (!/^gv-[0-9a-z]{6,40}$/.test(String(x.versionId)) || !['add', 'tighten', 'same'].includes(x.change)) return bad
  if (!(x.endedAt == null || (Number.isFinite(x.endedAt) && x.endedAt >= x.at))) return bad
  const f = x.filters
  if (!obj(f) || !only(f, ['from', 'to', 'root', 'setup']) || !(f.from == null || DAY.test(f.from)) || !(f.to == null || DAY.test(f.to)) || !optStr(f.root, 20) || !optStr(f.setup, 500)) return bad
  const ev = x.evidence
  if (!obj(ev) || !only(ev, ['engine', 'group', 'rest', 'uncertain', 'tripKeys', 'days', 'strength']) || !str(ev.engine, 40) || sideError(ev.group) || sideError(ev.rest) || !int(ev.uncertain) || !int(ev.days)) return bad
  if (!['repeated', 'observed'].includes(ev.strength)) return bad
  if (!Array.isArray(ev.tripKeys) || ev.tripKeys.length > KEYS_MAX || ev.tripKeys.some((k) => !str(k, 400))) return bad
  return null
}
export function adoptError(a) {
  if (!a || !Array.isArray(a.items)) return 'the adopted findings record is malformed'
  if (a.items.length > ADOPT_MAX) return `this device keeps at most ${ADOPT_MAX} adopted findings`
  for (const x of a.items) { const e = itemError(x); if (e) return e }
  if (new Set(a.items.map((x) => x.id)).size !== a.items.length) return 'the adopted findings record repeats an id'
  return null
}

const seal = (body) => ({ ...body, check: sha256Hex(JSON.stringify(body)) })
export const adoptRecord = (a) => JSON.stringify(seal({ v: ADOPT_STORE_VERSION, items: a.items }))

// raw stored string -> { items, invalid }
export function readAdopt(raw) {
  const none = { items: [], invalid: false }
  if (raw == null) return none
  try {
    const r = JSON.parse(raw)
    const { check, ...body } = r || {}
    if (typeof check !== 'string' || sha256Hex(JSON.stringify(body)) !== check || r.v !== ADOPT_STORE_VERSION || adoptError(r)) return { ...none, invalid: true }
    return { items: r.items, invalid: false }
  } catch { return { ...none, invalid: true } }
}

// the adoptions of ONE account history (like versionsInScope): same history id; or, without one, the same evaluation in
// workspace mode; or, with no account list at all, items with neither
export function adoptionsInScope(items, { historyId = null, evalId = null, mode = 'legacy' } = {}) {
  return (items || []).filter((x) => (x.h != null && x.h === historyId) || (x.h == null && mode === 'workspace' && x.e != null && x.e === evalId) || (x.h == null && historyId == null && mode === 'legacy' && x.e == null))
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
}

// the evidence block stored with an adoption, from a finding (findings.js)
export function evidenceOf(finding, engine) {
  const pick = (s) => Object.fromEntries(SIDE_KEYS.map((k) => [k, s[k] == null ? null : s[k]]))
  return {
    engine, group: pick(finding.group), rest: pick(finding.rest), uncertain: finding.uncertain,
    tripKeys: finding.tripKeys.slice(0, KEYS_MAX), days: finding.strength ? finding.strength.days : 0,
    strength: finding.strength ? finding.strength.level : 'observed',
  }
}

// ---- backup section (optional, in the Daily notes & discipline file) ----
export const ADOPT_SECTION_VERSION = 1
export const adoptSection = (a, owner) => ({ v: ADOPT_SECTION_VERSION, owner, items: a.items })
export const adoptDigest = (sec) => sha256Hex(canonical(sec))
export function readAdoptSection(sec) {
  if (!obj(sec) || sec.v !== ADOPT_SECTION_VERSION || !Array.isArray(sec.items)) return { error: 'the adopted findings in the file are malformed' }
  if (!isScope(sec.owner)) return { error: 'the adopted findings in the file do not say whose they are' }
  const e = adoptError(sec)
  if (e) return { error: `${e} (in the file)` }
  return { owner: sec.owner, items: sec.items }
}
// additive by id, like the guard: missing -> added; identical -> already here; same id other content -> this device's kept
export function planAdoptRestore(local, incoming, { scope }) {
  const empty = { add: [], same: 0, kept: [], overCap: false }
  if (!incoming || !incoming.items.length) return { status: 'none', ...empty }
  if (incoming.owner !== scope) return { status: 'other-user', ...empty }
  if (!local || local.invalid) return { status: 'local-unreadable', ...empty }
  const mine = new Map(local.items.map((x) => [x.id, x]))
  const add = [], kept = []
  let same = 0
  for (const x of incoming.items) {
    const cur = mine.get(x.id)
    if (cur) { if (canonical(cur) === canonical(x)) same++; else kept.push(x.id); continue }
    add.push(x)
  }
  return { status: 'ok', add, same, kept, overCap: local.items.length + add.length > ADOPT_MAX }
}
export function applyAdoptRestore(local, plan) {
  if (!plan || plan.status !== 'ok' || plan.overCap || !plan.add.length) return null
  const next = { items: [...local.items, ...plan.add].sort((a, b) => a.at - b.at) }
  return adoptError(next) ? null : next
}

let seq = 0
export const newAdoptId = (now = Date.now()) => `fa-${now.toString(36)}${(seq++ % 1296).toString(36).padStart(2, '0')}${Math.floor(Math.random() * 46656).toString(36).padStart(3, '0')}`
