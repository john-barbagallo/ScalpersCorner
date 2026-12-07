// EXECUTION INTELLIGENCE V1 — where trade plans are KEPT. PURE (storage injected by the caller).
//
// Device-local, per signed-in user (like the readiness observation log and the daily notes): localStorage
// `tc-trade-plans-<scope>`, one sealed record { v: 1, plans: [...], check: sha256 }. An unreadable or altered record is
// reported and never written over (fail closed). Nothing is sent anywhere; the cloud Journal schema is untouched.
//
// Backup: an OPTIONAL section of the Daily notes & discipline file (backup/deviceNotes.js, version 1 unchanged):
//   tradePlans: { v: 1, owner: <scope>, plans: [...] } + tradePlansSha256 + counts.tradePlans
// Restore is additive by plan id: missing -> added; identical -> already here; same id, other content -> THIS DEVICE'S
// is kept (never overwritten); a file's plan attached to a trade that a plan on this device is already attached to ->
// added WITHOUT its attachment (one trade, one plan); another sign-in's plans -> never added.

import { sha256Hex } from '../review/sha256.js'
import { canonical } from '../review/archive.js'
import { isScope } from '../review/storageScope.js'
import { planError, plansError, PLANS_MAX, AUDIT_MAX } from './tradePlan.js'

export const PLAN_STORE_VERSION = 1
export const plansKey = (scope) => (isScope(scope) ? `tc-trade-plans-${scope}` : null)

const seal = (body) => ({ ...body, check: sha256Hex(JSON.stringify(body)) })
export const plansRecord = (plans) => JSON.stringify(seal({ v: PLAN_STORE_VERSION, plans }))

// raw stored string -> { plans, invalid }
export function readPlans(raw) {
  if (raw == null) return { plans: [], invalid: false }
  try {
    const r = JSON.parse(raw)
    const { check, ...body } = r || {}
    if (typeof check !== 'string' || sha256Hex(JSON.stringify(body)) !== check || r.v !== PLAN_STORE_VERSION || plansError(r.plans)) return { plans: [], invalid: true }
    return { plans: r.plans, invalid: false }
  } catch { return { plans: [], invalid: true } }
}

// ---- backup section ----
export const PLANS_SECTION_VERSION = 1
export const plansSection = (plans, owner) => ({ v: PLANS_SECTION_VERSION, owner, plans })
export const plansDigest = (sec) => sha256Hex(canonical(sec))
export function readPlansSection(sec) {
  if (!sec || typeof sec !== 'object' || Array.isArray(sec) || sec.v !== PLANS_SECTION_VERSION || !Array.isArray(sec.plans)) return { error: 'the trade plans in the file are malformed' }
  if (!isScope(sec.owner)) return { error: 'the trade plans in the file do not say whose they are' }
  if (sec.plans.length > PLANS_MAX) return { error: 'the file holds more trade plans than this device can keep' }
  const e = plansError(sec.plans)
  if (e) return { error: `${e} (in the file)` }
  return { owner: sec.owner, plans: sec.plans }
}

const same = (a, b) => canonical(a) === canonical(b)
// local: { plans, invalid }; incoming: { owner, plans } | null
// -> { status: 'ok'|'none'|'other-user'|'local-unreadable', add: [plan], same, kept: [plan id], unattached: [plan id], overCap }
export function planPlansRestore(local, incoming, { scope, now = Date.now() }) {
  const empty = { add: [], same: 0, kept: [], unattached: [], overCap: false }
  if (!incoming || !incoming.plans.length) return { status: 'none', ...empty }
  if (incoming.owner !== scope) return { status: 'other-user', ...empty }
  if (!local || local.invalid) return { status: 'local-unreadable', ...empty }
  const mine = new Map(local.plans.map((p) => [p.id, p]))
  const linked = new Set(local.plans.filter((p) => p.link).map((p) => p.link.tripKey))
  const add = [], kept = [], unattached = []
  let sameN = 0
  for (const p of incoming.plans) {
    const cur = mine.get(p.id)
    if (cur) { if (same(cur, p)) sameN++; else kept.push(p.id); continue }
    if (p.link && linked.has(p.link.tripKey)) {
      // one trade, one plan: this device's attachment stands; the file's plan comes in unattached, recorded at the restore
      // time (security review L4). A plan whose history is already full is kept out rather than over-filled (L1).
      if (p.audit.length >= AUDIT_MAX) { kept.push(p.id); continue }
      add.push({ ...p, link: null, audit: [...p.audit, { at: Math.max(now, p.audit[p.audit.length - 1].at), kind: 'unlinked' }] })
      unattached.push(p.id)
    } else { add.push(p); if (p.link) linked.add(p.link.tripKey) }
  }
  return { status: 'ok', add, same: sameN, kept, unattached, overCap: local.plans.length + add.length > PLANS_MAX }
}
export function applyPlansRestore(localPlans, plan) {
  if (!plan || plan.status !== 'ok' || plan.overCap || !plan.add.length) return null
  const next = [...localPlans, ...plan.add]
  return plansError(next) ? null : next
}
export { planError }
