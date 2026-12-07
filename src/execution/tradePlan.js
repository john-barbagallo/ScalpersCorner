// EXECUTION INTELLIGENCE V1 — the TRADE PLAN record. PURE (no React, no storage, no network, no clock).
//
// A trade plan is what the trader intended BEFORE (or, labelled, after) a trade: contract, direction, planned initial stop,
// intended contracts, the planned gross risk that follows from them, and optional entry, budget, target, setup and a
// scaling rule. It is a device-local annotation (planStore.js), never a Journal field, never sent anywhere.
//
//   { v: 1, id: 'tp-<16 hex>', method: 'pre-trade' | 'retrospective', source: 'session-check' | 'review',
//     capturedAt: ms,                       when it was saved (a retrospective plan is saved after the trade)
//     h, e,                                 account history and evaluation current when saved (like observations)
//     account: label | null,                the account the trader named (display; linkage never relies on it)
//     root, contract: symbol | null,        registry root; the exact contract if the trader gave one
//     direction: 'long' | 'short',
//     entry: { price } | { low, high } | null,   intended entry (optional)
//     stop: { mode: 'points' | 'ticks', value } | { mode: 'price', value },   planned INITIAL stop
//     qty,                                  intended contracts
//     budgetCents: n | null, target: price | null, setup: text, scaling: 'allowed' | 'not-allowed' | null,
//     baseline: { stop, qty, entry, riskCents, stopPts },   the analytical baseline: the values at capture, changed ONLY by
//                                           an audited correction (with a reason); ordinary edits never move it
//     link: { tripKey, firstFill, linkedAt } | null,   the ONE trade this plan is attached to — always by the trader
//     audit: [{ at, kind: 'captured' | 'edited' | 'corrected' | 'linked' | 'unlinked', fields?, reason? }] }
//
// Planned gross risk = stop distance in ticks × tick value × intended contracts (registry economics). A stop typed as a
// price needs a reference: the plan's single intended entry; without one it is measured later from the actual entry and
// labelled so (rMultiple.js). Nothing here ever defaults a stop.

import { contractSpec, RISK_LIMITS } from '../session/contractRisk.js'

export const PLAN_VERSION = 1
export const PLANS_MAX = 2000
export const STOP_MODES = Object.freeze(['points', 'ticks', 'price'])
export const SCALING = Object.freeze(['allowed', 'not-allowed'])
const ID_RE = /^tp-[0-9a-f]{16}$/
const HID_RE = /^[A-Za-z0-9_-]{1,64}$/
const MAX_TEXT = 120
export const AUDIT_MAX = 500
const EDITABLE = ['entry', 'stop', 'qty', 'budgetCents', 'target', 'setup', 'scaling', 'account', 'contract']
const UNSAFE = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/
const PLAN_KEYS = ['v', 'id', 'method', 'source', 'capturedAt', 'h', 'e', 'account', 'root', 'contract', 'direction', 'entry', 'stop', 'qty', 'budgetCents', 'target', 'setup', 'scaling', 'baseline', 'link', 'audit']
const onlyKeys = (o, allowed) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every((k) => allowed.includes(k))
const safeText = (s, max) => typeof s === 'string' && s.length <= max && !UNSAFE.test(s)

const isPrice = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 1e7
const onGrid = (v, tick) => Math.abs(v / tick - Math.round(v / tick)) < 1e-6
const ticksOf = (v, tick) => Math.round(v / tick)
const cleanText = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '').replace(/\s+/g, ' ').trim()

// planned stop distance in points from the plan's own fields -> { ok, stopPts, stopTicks } | { ok: false, reason }
//   refEntry: a price to measure a PRICE stop from (the plan's single entry, else null = not measurable here)
export function stopDistance(root, stop, direction, refEntry) {
  const s = contractSpec(root)
  if (!s) return { ok: false, reason: 'not one of the supported contracts' }
  if (!stop || !STOP_MODES.includes(stop.mode)) return { ok: false, reason: 'no planned stop' }
  if (stop.mode === 'ticks') {
    if (!Number.isInteger(stop.value) || stop.value < 1 || stop.value > RISK_LIMITS.maxStopTicks) return { ok: false, reason: 'the stop is not a whole number of ticks' }
    return { ok: true, stopTicks: stop.value, stopPts: Number((stop.value * s.tick).toFixed(6)) }
  }
  if (stop.mode === 'points') {
    if (!isPrice(stop.value) || !onGrid(stop.value, s.tick)) return { ok: false, reason: `the stop is not a whole number of ${root} ticks (${s.tickText})` }
    const t = ticksOf(stop.value, s.tick)
    if (t > RISK_LIMITS.maxStopTicks) return { ok: false, reason: 'the stop is too far' }
    return { ok: true, stopTicks: t, stopPts: Number((t * s.tick).toFixed(6)) }
  }
  // a stop PRICE: distance from the reference entry, on the losing side
  if (!isPrice(stop.value) || !onGrid(stop.value, s.tick)) return { ok: false, reason: `the stop price is not on the ${root} tick grid` }
  if (refEntry == null) return { ok: false, reason: 'needs-entry' }
  const d = direction === 'long' ? refEntry - stop.value : stop.value - refEntry
  if (!(d > 0)) return { ok: false, reason: `the stop ${stop.value} is not on the losing side of entry ${refEntry}` }
  const t = ticksOf(d, s.tick)
  if (t < 1 || t > RISK_LIMITS.maxStopTicks) return { ok: false, reason: 'the stop distance is out of range' }
  return { ok: true, stopTicks: t, stopPts: Number((t * s.tick).toFixed(6)) }
}

// the plan's single entry price (a range has no single reference)
export const singleEntry = (entry) => (entry && isPrice(entry.price) ? entry.price : null)

// planned gross risk of a plan's baseline -> { ok, stopPts, stopTicks, riskCents } | { ok: false, reason }
export function plannedRisk(root, { stop, qty, entry }, direction, refEntry = singleEntry(entry)) {
  const s = contractSpec(root)
  if (!s) return { ok: false, reason: 'not one of the supported contracts' }
  if (!Number.isInteger(qty) || qty < 1 || qty > RISK_LIMITS.maxContracts) return { ok: false, reason: 'no intended number of contracts' }
  const d = stopDistance(root, stop, direction, refEntry)
  if (!d.ok) return d
  return { ok: true, stopPts: d.stopPts, stopTicks: d.stopTicks, riskCents: d.stopTicks * s.tickValueCents * qty }
}

function entryOf(e, tick) {
  if (e == null) return { value: null }
  if (isPrice(e.price) && e.low == null && e.high == null) return onGrid(e.price, tick) ? { value: { price: e.price } } : { error: 'the entry price is not on the tick grid' }
  if (isPrice(e.low) && isPrice(e.high) && e.price == null) {
    if (!(e.low < e.high)) return { error: 'the entry range must run from low to high' }
    return onGrid(e.low, tick) && onGrid(e.high, tick) ? { value: { low: e.low, high: e.high } } : { error: 'the entry range is not on the tick grid' }
  }
  return { error: 'the entry is malformed' }
}

// input -> { plan } | { error }. ctx: { id, now, method, source, h, e }
export function buildPlan(input, ctx) {
  const root = input && input.root
  const s = contractSpec(root)
  if (!s) return { error: 'Choose one of the supported contracts.' }
  if (input.direction !== 'long' && input.direction !== 'short') return { error: 'Choose long or short.' }
  const qty = Number(input.qty)
  if (!Number.isInteger(qty) || qty < 1 || qty > RISK_LIMITS.maxContracts) return { error: `Enter the contracts you intend to trade (1 to ${RISK_LIMITS.maxContracts}).` }
  const en = entryOf(input.entry ?? null, s.tick)
  if (en.error) return { error: en.error[0].toUpperCase() + en.error.slice(1) + '.' }
  const stop = input.stop
  const d = stopDistance(root, stop, input.direction, singleEntry(en.value))
  if (!d.ok && d.reason !== 'needs-entry') return { error: d.reason[0].toUpperCase() + d.reason.slice(1) + '.' }
  if (input.target != null && !(isPrice(input.target) && onGrid(input.target, s.tick))) return { error: 'The target is not a price on the tick grid.' }
  if (input.budgetCents != null && !(Number.isSafeInteger(input.budgetCents) && input.budgetCents > 0 && input.budgetCents <= RISK_LIMITS.maxBudgetCents)) return { error: 'The risk budget is not a valid amount.' }
  if (input.scaling != null && !SCALING.includes(input.scaling)) return { error: 'Scaling must be allowed, not allowed or not decided.' }
  if (!['pre-trade', 'retrospective'].includes(ctx.method)) return { error: 'unknown plan method' }
  const risk = d.ok ? { stopPts: d.stopPts, riskCents: d.stopTicks * s.tickValueCents * qty } : { stopPts: null, riskCents: null }
  const plan = {
    v: PLAN_VERSION, id: ctx.id, method: ctx.method, source: ctx.source, capturedAt: ctx.now,
    h: typeof ctx.h === 'string' && HID_RE.test(ctx.h) ? ctx.h : null, e: typeof ctx.e === 'string' && HID_RE.test(ctx.e) ? ctx.e : null,
    account: cleanText(input.account).slice(0, 80) || null,
    root, contract: input.contract ? cleanText(input.contract).slice(0, 12) || null : null, direction: input.direction,
    entry: en.value, stop: { mode: stop.mode, value: stop.value }, qty,
    budgetCents: input.budgetCents ?? null, target: input.target ?? null, setup: cleanText(input.setup).slice(0, MAX_TEXT), scaling: input.scaling ?? null,
    baseline: { stop: { mode: stop.mode, value: stop.value }, qty, entry: en.value, ...risk },
    link: null,
    audit: [{ at: ctx.now, kind: 'captured' }],
  }
  const e = planError(plan)
  return e ? { error: e } : { plan }
}

// one stored plan -> error string | null (store, backup, restore)
export function planError(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p) || p.v !== PLAN_VERSION) return 'a trade plan is malformed'
  // security review M1: exactly the fields a plan has — nothing else, at every level
  if (!onlyKeys(p, PLAN_KEYS) || PLAN_KEYS.some((k) => !(k in p))) return 'a trade plan has unknown or missing fields'
  if (!onlyKeys(p.baseline, ['stop', 'qty', 'entry', 'stopPts', 'riskCents'])) return 'a trade plan baseline is malformed'
  for (const st of [p.stop, p.baseline && p.baseline.stop]) if (!onlyKeys(st, ['mode', 'value'])) return 'a trade plan stop is malformed'
  for (const en of [p.entry, p.baseline && p.baseline.entry]) if (!(en === null || onlyKeys(en, ['price', 'low', 'high']))) return 'a trade plan entry is malformed'
  if (!ID_RE.test(String(p.id))) return 'a trade plan id is malformed'
  if (!['pre-trade', 'retrospective'].includes(p.method) || !['session-check', 'review'].includes(p.source)) return 'a trade plan method is malformed'
  if (!Number.isSafeInteger(p.capturedAt) || p.capturedAt <= 0) return 'a trade plan time is malformed'
  if (!(p.h === null || (typeof p.h === 'string' && HID_RE.test(p.h))) || !(p.e === null || (typeof p.e === 'string' && HID_RE.test(p.e)))) return 'a trade plan scope is malformed'
  const s = contractSpec(p.root)
  if (!s || (p.direction !== 'long' && p.direction !== 'short')) return 'a trade plan contract or direction is malformed'
  if (!(p.account === null || safeText(p.account, 80)) || !(p.contract === null || safeText(p.contract, 12))) return 'a trade plan label is malformed'
  if (!safeText(p.setup, MAX_TEXT)) return 'a trade plan setup is malformed'
  for (const part of [p, p.baseline]) {
    if (!part || typeof part !== 'object') return 'a trade plan baseline is missing'
    if (!Number.isInteger(part.qty) || part.qty < 1 || part.qty > RISK_LIMITS.maxContracts) return 'a trade plan quantity is malformed'
    if (entryOf(part.entry, s.tick).error) return 'a trade plan entry is malformed'
    const d = stopDistance(p.root, part.stop, p.direction, singleEntry(part.entry))
    if (!d.ok && d.reason !== 'needs-entry') return 'a trade plan stop is malformed'
  }
  // the stored baseline risk must be exactly what its own stop, quantity and entry give
  const r = plannedRisk(p.root, p.baseline, p.direction)
  const want = r.ok ? [r.stopPts, r.riskCents] : [null, null]
  if (p.baseline.stopPts !== want[0] || p.baseline.riskCents !== want[1]) return 'a trade plan risk does not match its stop and quantity'
  if (!(p.budgetCents === null || (Number.isSafeInteger(p.budgetCents) && p.budgetCents > 0 && p.budgetCents <= RISK_LIMITS.maxBudgetCents))) return 'a trade plan budget is malformed'
  if (!(p.target === null || (isPrice(p.target) && onGrid(p.target, s.tick)))) return 'a trade plan target is malformed'
  if (!(p.scaling === null || SCALING.includes(p.scaling))) return 'a trade plan scaling rule is malformed'
  if (p.link !== null && !(onlyKeys(p.link, ['tripKey', 'firstFill', 'linkedAt']) && safeText(p.link.tripKey, 400) && p.link.tripKey.split('|').length >= 4 && safeText(p.link.firstFill, 80) && Number.isSafeInteger(p.link.linkedAt) && p.link.linkedAt >= p.capturedAt)) return 'a trade plan link is malformed'
  if (!Array.isArray(p.audit) || !p.audit.length || p.audit.length > AUDIT_MAX || !p.audit[0] || p.audit[0].kind !== 'captured' || p.audit[0].at !== p.capturedAt) return 'a trade plan history is malformed'
  let prevAt = 0
  for (const a of p.audit) {
    if (!onlyKeys(a, ['at', 'kind', 'fields', 'reason']) || !Number.isSafeInteger(a.at) || !['captured', 'edited', 'corrected', 'linked', 'unlinked', 'relinked'].includes(a.kind)) return 'a trade plan history entry is malformed'
    if (a.at < prevAt) return 'a trade plan history is out of order' // security review L4: times never go back
    prevAt = a.at
    if (a.fields !== undefined && !(Array.isArray(a.fields) && a.fields.length && a.fields.every((f) => EDITABLE.includes(f)))) return 'a trade plan history entry is malformed'
    if (a.reason !== undefined && !(safeText(a.reason, MAX_TEXT) && a.kind === 'corrected')) return 'a trade plan history entry is malformed'
    if (a.kind === 'corrected' && !(typeof a.reason === 'string' && a.reason.trim())) return 'a trade plan correction has no reason'
  }
  return null
}

export function plansError(list) {
  if (!Array.isArray(list) || list.length > PLANS_MAX) return 'the trade plans are malformed'
  const ids = new Set(), trips = new Set()
  for (const p of list) {
    const e = planError(p)
    if (e) return e
    if (ids.has(p.id)) return 'two trade plans share an id'
    ids.add(p.id)
    if (p.link) { if (trips.has(p.link.tripKey)) return 'two trade plans are attached to the same trade'; trips.add(p.link.tripKey) }
  }
  return null
}

// an edit: the plan's CURRENT fields change; the analytical baseline does not (it stays what was planned).
// correction: { reason } -> the baseline follows the corrected stop / qty / entry, recorded with the reason.
// -> { plan } | { error }
export function editPlan(plan, patch, { now, correction = null }) {
  const next = { ...plan }
  const changed = []
  for (const k of EDITABLE) if (k in patch && JSON.stringify(patch[k]) !== JSON.stringify(plan[k])) { next[k] = patch[k]; changed.push(k) }
  if (!changed.length) return { plan }
  if (typeof next.setup === 'string') next.setup = cleanText(next.setup).slice(0, MAX_TEXT)
  const audit = [...plan.audit, correction ? { at: now, kind: 'corrected', fields: changed, reason: cleanText(correction.reason).slice(0, MAX_TEXT) } : { at: now, kind: 'edited', fields: changed }]
  if (correction && !cleanText(correction.reason)) return { error: 'Say why the plan is being corrected.' }
  let baseline = plan.baseline
  let auditOut = audit
  if (correction) {
    // financial review M3: from what was PLANNED (the baseline) plus this correction — an earlier ordinary edit never slips in
    const b = { stop: 'stop' in patch ? patch.stop : plan.baseline.stop, qty: 'qty' in patch ? patch.qty : plan.baseline.qty, entry: 'entry' in patch ? patch.entry : plan.baseline.entry }
    const r = plannedRisk(plan.root, b, plan.direction)
    baseline = { ...b, stopPts: r.ok ? r.stopPts : null, riskCents: r.ok ? r.riskCents : null }
    const moved = ['stop', 'qty', 'entry'].filter((k) => JSON.stringify(b[k]) !== JSON.stringify(plan.baseline[k]))
    auditOut = [...plan.audit, { at: now, kind: 'corrected', fields: moved.length ? moved : changed, reason: cleanText(correction.reason).slice(0, MAX_TEXT) }]
  }
  const out = { ...next, baseline, audit: auditOut }
  const e = planError(out)
  return e ? { error: e[0].toUpperCase() + e.slice(1) + '.' } : { plan: out }
}

// attach / detach — by the trader only. firstFill: the trade's first fill id (reimport reconciliation, insights.js)
export function linkPlan(plan, trip, now) {
  return { ...plan, link: { tripKey: trip.tripKey, firstFill: String(trip.fillIds[0]), linkedAt: now }, audit: [...plan.audit, { at: now, kind: 'linked' }] }
}
export function unlinkPlan(plan, now) {
  return { ...plan, link: null, audit: [...plan.audit, { at: now, kind: 'unlinked' }] }
}
// a link re-pointed to the same trade under its new key after a re-import (same account, contract and first fill)
export function relinkPlan(plan, trip, now) {
  return { ...plan, link: { tripKey: trip.tripKey, firstFill: String(trip.fillIds[0]), linkedAt: plan.link.linkedAt }, audit: [...plan.audit, { at: now, kind: 'relinked' }] }
}

// edited after the trade it is attached to began?
export const editedAfter = (plan, entryMs) => plan.audit.some((a) => (a.kind === 'edited' || a.kind === 'corrected') && a.at >= entryMs)

export const newPlanId = (rand) => {
  const hex = rand ? rand(8) : Array.from((globalThis.crypto && globalThis.crypto.getRandomValues) ? globalThis.crypto.getRandomValues(new Uint8Array(8)) : Array.from({ length: 8 }, () => Math.floor(Math.random() * 256))).map((b) => b.toString(16).padStart(2, '0')).join('')
  return 'tp-' + hex
}
