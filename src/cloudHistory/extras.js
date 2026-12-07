// CLOUD HISTORY P3 — the rest of the trading record travels WITH the synced history. PURE (no storage, no React, no clock).
//
// P1/P2 carry the history file (trades, decisions, notes on trades, fees, settings) and the export-boundary answers
// (boundaries.js, 'x.boundary'). Everything else the cockpit keeps lives in per-sign-in device stores. P3 sends and
// receives those as EXTRA records of the same history (sync.js extras: kind 'x.…', never part of the history file or its
// checkpoint, same create-only / revision / three-way conflict rules as every other record). No new collection, no rules
// change: records are already generic `kind~key` documents of the history.
//
//   kind       device store (validator reused)                         key                       belongs to THIS history when
//   x.plan     execution/planStore  (tradePlan.planError)              plan id                   h = this history | eval-level
//   x.gv       guard/guardStore     (guardStore.versionError)          version id                h = this history | eval-level
//   x.gp       guard/guardStore     (pause.pauseError)                 pause id                  h = this history | eval-level
//   x.adopt    intel/findingStore   (findingStore.itemError)           adoption id               h = this history | eval-level
//   x.obs      intel/observationLog (observationLog.okObservation)     day~hash(identity)        h = this history | eval-level
//   x.limit    session/limitAudit   (limitAudit.okEvent)               day~hash(event)           trade date >= history start
//   x.note     journal/dayNoteStore (dayNoteStore.cleanNote)           label|day                 one of its accounts, day >= start
//   x.refl     discipline/disciplineStore (cleanReflection)            label|day                 one of its accounts, day >= start
//   x.commit   discipline/disciplineStore (cleanCommitment)            commitment id             its account or general, from >= start
//   x.assess   discipline/disciplineStore (cleanAssessment)            commitment id|day         its commitment travels, day >= start
// ("start" = the history's first trade date or its creation day, the earlier: a fresh history that reuses an account label
// carries none of the earlier history's notes — review MEDIUM 3; the receiving device checks the same on arrival)
//
// HISTORY IDS ARE PER BROWSER ('h-primary' exists on every device; a fresh start gets a random 'h-…'), so an item's `h` is
// sent as '@' ("the history this record belongs to") and read back as the RECEIVING device's own id for the synced history.
// An item tied to another history of this device never travels; an evaluation-level item (h null, the history's
// evaluation) keeps h null. Evaluation ids are the workspace's own (the same on every device).
// Values are stored as canonical JSON (sorted keys), so the same value is the same record on every device. A value read
// from the cloud is accepted only if the store's own validator keeps it EXACTLY (nothing dropped, cut or changed) —
// anything else is ignored, never stored altered (fail closed, as the backup file's restore).
// Retention is the stores' own: observations older than the log keeps, and limit events older than the audit keeps, are
// not added (the store would drop them at its next write); today's observations and limit events from another device are
// HELD until the 18:00 ET roll (today's readings belong to the Session Check of the device they were entered on — the
// same rule as the backup restore).
import { canonical } from '../review/archive.js'
import { sha256Hex } from '../review/sha256.js'
import { planError, plansError, PLANS_MAX } from '../execution/tradePlan.js'
import { versionError, guardError, VERSIONS_MAX, PAUSES_MAX } from '../guard/guardStore.js'
import { pauseError } from '../guard/pause.js'
import { itemError, adoptError, ADOPT_MAX } from '../intel/findingStore.js'
import { okObservation } from '../intel/observationLog.js'
import { INTEL_RULES } from '../intel/intelConfig.js'
import { okEvent, AUDIT_MAX_EVENTS, AUDIT_KEEP_DAYS } from '../session/limitAudit.js'
import { cleanNote, NOTES_MAX } from '../journal/dayNoteStore.js'
import { recordProblem, LIMITS } from './limits.js'
import { boundaryExtras, boundariesFromExtras, boundaryRecordKey, BOUNDARY_KIND } from './boundaries.js'
import { cleanReflection, cleanCommitment, cleanAssessment, COMMITMENTS_MAX, REFLECTIONS_MAX, ASSESSMENTS_MAX } from '../discipline/disciplineStore.js'

export const HERE = '@'
export const P3_KINDS = Object.freeze(['x.plan', 'x.gv', 'x.gp', 'x.adopt', 'x.obs', 'x.limit', 'x.note', 'x.refl', 'x.commit', 'x.assess'])
// the device store each kind lives in (one store may hold several kinds)
// the device stores whose records travel with the history (syncer.js re-exports it)
export const STORES = ['boundary', 'plans', 'guard', 'adopt', 'obs', 'audit', 'notes', 'disc']
export const STORE_OF = Object.freeze({ 'x.plan': 'plans', 'x.gv': 'guard', 'x.gp': 'guard', 'x.adopt': 'adopt', 'x.obs': 'obs', 'x.limit': 'audit', 'x.note': 'notes', 'x.refl': 'disc', 'x.commit': 'disc', 'x.assess': 'disc', 'x.boundary': 'boundary' })
// a value larger than one record may hold is not sent (said, never cut)
export const VALUE_MAX = LIMITS.RECORD_JSON
export const KEY_MAX = LIMITS.RECORD_KEY

const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v)
const same = (a, b) => canonical(a) === canonical(b)
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const dayNum = (d) => Math.round(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) / 86400000)
const short = (s) => sha256Hex(s).slice(0, 24)
// the hash a record value has in the sync base (sync.js skey: json + NUL + no list position)
export const valueHash = (value) => sha256Hex(`${canonical(value)}\u0000`)

// ---- history membership + the '@' address ----
// ctx: { localId (this device's id of the synced history), evalId (the history's evaluation | null), labels: Set,
//        startDay 'YYYY-MM-DD' (the history's first trade date or its creation day, the earlier), today (ES trade date) }
const ownedBy = (x, ctx) => (x.h != null ? x.h === ctx.localId : ctx.evalId != null && x.e === ctx.evalId)
const encH = (x, ctx) => (x.h != null && x.h === ctx.localId ? { ...x, h: HERE } : x)
const decH = (v, ctx) => {
  if (!isObj(v)) return null
  if (v.h === HERE) return { ...v, h: ctx.localId }
  if (v.h == null && ctx.evalId != null && v.e === ctx.evalId) return v
  return null // tied to a history this record does not describe — never stored
}
const labelOf = (id) => { const bar = typeof id === 'string' ? id.lastIndexOf('|') : -1; return bar < 1 ? null : id.slice(0, bar) }
const dayOf = (id) => { const bar = typeof id === 'string' ? id.lastIndexOf('|') : -1; return bar < 1 ? null : id.slice(bar + 1) }
const keyDay = (key) => (typeof key === 'string' && DAY_RE.test(key.slice(0, 10)) && key[10] === '~' ? key.slice(0, 10) : null)
const obsIdentity = (o, ctx) => { const e = encH(o, ctx); return `${o.d}~${short(canonical({ f: e.f, at: e.at, h: e.h ?? null, e: e.e ?? null }))}` }
const limitKey = (ev) => `${ev.tradeDate}~${short(canonical(ev))}`
const tooOld = (day, ctx, keep) => Boolean(ctx.today && DAY_RE.test(ctx.today) && dayNum(ctx.today) - dayNum(day) > keep)
const heldToday = (day, ctx) => Boolean(ctx.today && DAY_RE.test(ctx.today) && day >= ctx.today)
const fromStart = (day, ctx) => Boolean(ctx.startDay) && DAY_RE.test(String(day)) && day >= ctx.startDay
const labelDayMine = (key, ctx) => ctx.labels.has(labelOf(key)) && fromStart(dayOf(key), ctx)

// ---- the kinds ----
// spec: all(data, ctx) -> [[key, raw]] (every item of the kind on the device, in or out of this history)
//       mine(raw, ctx, x) -> belongs to this history      encode(raw, ctx) -> value      decode(value, ctx) -> raw | null
//       removable(key, ctx, x) -> a missing item may be removed from the cloud copy (a REAL removal on this device)
//       hold(raw, ctx) -> 'apply' | 'held' (today: later) | 'old' (the store would drop it: never added)
//       put(data, [[key, raw|null]], ctx) -> data'         ok(data) -> the whole store still valid
const listKind = ({ field, keyOf, valid, sortBy = null, store }) => ({
  store,
  all: (d) => (d && Array.isArray(d[field]) ? d[field].map((x) => [keyOf(x), x]) : []),
  put: (d, changes) => {
    const cur = d[field] || []
    const by = new Map(cur.map((x) => [keyOf(x), x]))
    const next = []
    const done = new Set()
    for (const x of cur) {
      const k = keyOf(x)
      const ch = changes.find(([ck]) => ck === k)
      if (!ch) { next.push(x); continue }
      done.add(k)
      if (ch[1] != null) next.push(ch[1]) // replaced in place; null = removed
    }
    for (const [k, raw] of changes) if (!done.has(k) && raw != null && !by.has(k)) next.push(raw)
    return { ...d, [field]: sortBy ? next.map((x, i) => [x, i]).sort((a, b) => sortBy(a[0], b[0]) || a[1] - b[1]).map(([x]) => x) : next }
  },
  validItem: valid,
})
const strict = (clean) => (v) => { const c = clean(v); return c && same(c, v) ? c : null }

export const KINDS = {
  'x.plan': {
    ...listKind({ store: 'plans', field: 'plans', keyOf: (p) => p.id, valid: (p) => !planError(p) }),
    mine: ownedBy, encode: encH, removable: () => true, hold: () => 'apply',
    decode: (v, ctx) => { const r = decH(v, ctx); return r && !planError(r) ? r : null },
    ok: (d) => !plansError(d.plans) && d.plans.length <= PLANS_MAX,
  },
  'x.gv': {
    ...listKind({ store: 'guard', field: 'versions', keyOf: (v) => v.id, valid: (v) => !versionError(v), sortBy: (a, b) => a.at - b.at }),
    mine: ownedBy, encode: encH, removable: () => false /* versions are never pruned or removed */, hold: () => 'apply',
    decode: (v, ctx) => { const r = decH(v, ctx); return r && !versionError(r) ? r : null },
    ok: (d) => !guardError(d) && d.versions.length <= VERSIONS_MAX,
  },
  'x.gp': {
    ...listKind({ store: 'guard', field: 'pauses', keyOf: (p) => p.id, valid: (p) => !pauseError(p), sortBy: (a, b) => a.startAt - b.startAt }),
    mine: ownedBy, encode: encH, removable: () => true /* the oldest ended pauses are pruned */, hold: () => 'apply',
    decode: (v, ctx) => { const r = decH(v, ctx); return r && !pauseError(r) ? r : null },
    ok: (d) => !guardError(d) && d.pauses.length <= PAUSES_MAX,
  },
  'x.adopt': {
    ...listKind({ store: 'adopt', field: 'items', keyOf: (x) => x.id, valid: (x) => !itemError(x), sortBy: (a, b) => a.at - b.at }),
    mine: ownedBy, encode: encH, removable: () => false /* an adoption is ended (endedAt), never removed */, hold: () => 'apply',
    decode: (v, ctx) => { const r = decH(v, ctx); return r && !itemError(r) ? r : null },
    ok: (d) => !adoptError(d) && d.items.length <= ADOPT_MAX,
  },
  'x.obs': {
    store: 'obs',
    all: (d, ctx) => (d && Array.isArray(d.obs) ? d.obs.map((o) => [obsIdentity(o, ctx), o]) : []),
    mine: ownedBy, encode: encH,
    decode: (v, ctx) => { const r = decH(v, ctx); return r && okObservation(r) ? r : null },
    removable: (key, ctx) => { const d = keyDay(key); return d != null && !heldToday(d, ctx) }, // retention prunes past days only
    hold: (o, ctx) => (heldToday(o.d, ctx) ? 'held' : tooOld(o.d, ctx, INTEL_RULES.LOG_KEEP_DAYS) ? 'old' : 'apply'),
    put: (d, changes, ctx) => {
      const del = new Set(changes.filter(([, r]) => r == null).map(([k]) => k))
      const kept = d.obs.filter((o) => !del.has(obsIdentity(o, ctx)))
      const have = new Set(kept.map((o) => obsIdentity(o, ctx)))
      const add = changes.filter(([k, r]) => r != null && !have.has(k)).map(([, r]) => r)
      // past trade dates merged in time order; the current trade date's observations stay exactly where they were, last
      // (the order the Session Check compares against — observationBackup.applyObservations)
      const isPast = (o) => !ctx.today || o.d < ctx.today
      const past = [...kept.filter(isPast), ...add].map((o, i) => [o, i]).sort((a, b) => a[0].at - b[0].at || a[1] - b[1]).map(([o]) => o)
      return { ...d, obs: [...past, ...kept.filter((o) => !isPast(o))] }
    },
    ok: (d) => d.obs.every(okObservation) && d.obs.length <= INTEL_RULES.LOG_MAX,
  },
  'x.limit': {
    store: 'audit',
    all: (d) => (d && Array.isArray(d.events) ? d.events.map((e) => [limitKey(e), e]) : []),
    mine: (e, ctx) => Boolean(ctx.startDay) && e.tradeDate >= ctx.startDay,
    encode: (e) => e,
    decode: (v, ctx) => (isObj(v) && okEvent(v) && Boolean(ctx.startDay) && v.tradeDate >= ctx.startDay ? v : null),
    removable: (key, ctx) => { const d = keyDay(key); return d != null && !heldToday(d, ctx) },
    hold: (e, ctx) => (heldToday(e.tradeDate, ctx) ? 'held' : tooOld(e.tradeDate, ctx, AUDIT_KEEP_DAYS) ? 'old' : 'apply'),
    put: (d, changes) => {
      const del = new Set(changes.filter(([, r]) => r == null).map(([k]) => k))
      const kept = d.events.filter((e) => !del.has(limitKey(e)))
      const have = new Set(kept.map(limitKey))
      const add = changes.filter(([k, r]) => r != null && !have.has(k)).map(([, r]) => r)
      const events = [...kept, ...add].sort((a, b) => (a.atMs - b.atMs) || (a.tradeDate < b.tradeDate ? -1 : a.tradeDate > b.tradeDate ? 1 : 0))
      return { ...d, events }
    },
    ok: (d) => d.events.every(okEvent) && d.events.length <= AUDIT_MAX_EVENTS,
  },
  'x.note': {
    store: 'notes',
    all: (d) => Object.entries(d || {}),
    mine: (n, ctx, x, key) => labelDayMine(key, ctx),
    encode: (n) => n,
    decode: strict(cleanNote),
    removable: (key, ctx) => labelDayMine(key, ctx),
    hold: () => 'apply',
    put: (d, changes) => { const o = { ...d }; for (const [k, r] of changes) { if (r == null) delete o[k]; else o[k] = r } return o },
    ok: (d) => Object.keys(d).length <= NOTES_MAX,
  },
  'x.refl': {
    store: 'disc',
    all: (d) => Object.entries((d && d.reflections) || {}),
    mine: (r, ctx, x, key) => labelDayMine(key, ctx),
    encode: (r) => r, decode: strict(cleanReflection),
    removable: (key, ctx) => labelDayMine(key, ctx),
    hold: () => 'apply',
    put: (d, changes) => { const o = { ...d.reflections }; for (const [k, r] of changes) { if (r == null) delete o[k]; else o[k] = r } return { ...d, reflections: o } },
    ok: (d) => Object.keys(d.reflections).length <= REFLECTIONS_MAX,
  },
  'x.commit': {
    store: 'disc',
    all: (d) => Object.entries((d && d.commitments) || {}),
    mine: (c, ctx) => fromStart(c.fromDay, ctx) && (c.account == null || ctx.labels.has(c.account)),
    encode: (c) => c, decode: strict(cleanCommitment),
    removable: () => false, // a commitment is retired / superseded, never removed
    hold: () => 'apply',
    put: (d, changes) => { const o = { ...d.commitments }; for (const [k, r] of changes) { if (r == null) delete o[k]; else o[k] = r } return { ...d, commitments: o } },
    ok: (d) => Object.keys(d.commitments).length <= COMMITMENTS_MAX,
  },
  'x.assess': {
    store: 'disc',
    all: (d) => Object.entries((d && d.assessments) || {}),
    mine: (a, ctx, x) => x.commitments.has(a.commitmentId) && fromStart(a.day, ctx),
    encode: (a) => a, decode: strict(cleanAssessment),
    removable: (key, ctx, x) => x.commitments.has(labelOf(key)) && fromStart(dayOf(key), ctx), // a check of a travelling commitment can be removed
    hold: () => 'apply',
    put: (d, changes) => { const o = { ...d.assessments }; for (const [k, r] of changes) { if (r == null) delete o[k]; else o[k] = r } return { ...d, assessments: o } },
    ok: (d) => Object.keys(d.assessments).length <= ASSESSMENTS_MAX,
  },
}
// P1/P2 export-boundary answers on the same engine (P3: a correction made on another device is TAKEN here instead of being
// sent back over it — the P2 "add only" merge could not tell a correction from this device's own answer).
// data: { flat, other } (journal/flatStore.js "Yes" facts, journal/flatOther.js "No" / "Not sure"); ctx.checkKeys: Set
KINDS['x.boundary'] = {
  store: 'boundary',
  all: (d) => {
    const flat = (d && d.flat) || {}, other = (d && d.other) || {}
    return [...new Set([...Object.keys(flat), ...Object.keys(other)])].map((ck) => [boundaryRecordKey(ck), { checkKey: ck, yes: flat[ck] || null, other: other[ck] || null }])
  },
  mine: (r, ctx) => Boolean(ctx.checkKeys && ctx.checkKeys.has(r.checkKey)),
  // the same value boundaryExtras sends (cleaned by the local stores' own readers)
  encode: (r) => { const x = boundaryExtras({ flat: r.yes ? { [r.checkKey]: r.yes } : {}, other: r.other ? { [r.checkKey]: r.other } : {} })[0]; return x ? x.value : { checkKey: r.checkKey, yes: null, other: null, verifiedBy: 'owner' } },
  decode: (v) => {
    if (!isObj(v) || typeof v.checkKey !== 'string') return null
    const b = boundariesFromExtras([{ kind: BOUNDARY_KIND, key: boundaryRecordKey(v.checkKey), value: v }])
    const yes = b.flat[v.checkKey] || null, other = b.other[v.checkKey] || null
    if (!yes && !other) return null
    const r = { checkKey: v.checkKey, yes, other }
    return same(KINDS['x.boundary'].encode(r), v) ? r : null
  },
  removable: (key, ctx) => Boolean(ctx.checkKeys) && [...ctx.checkKeys].some((ck) => boundaryRecordKey(ck) === key),
  hold: () => 'apply',
  put: (d, changes) => {
    const flat = { ...(d.flat || {}) }, other = { ...(d.other || {}) }
    for (const [key, r] of changes) {
      const ck = r ? r.checkKey : (KINDS['x.boundary'].all(d).find(([k]) => k === key) || [null, {}])[1].checkKey
      if (!ck) continue
      if (r && r.yes) flat[ck] = r.yes; else delete flat[ck]
      if (r && r.other) other[ck] = r.other; else delete other[ck]
    }
    return { ...d, flat, other }
  },
  ok: () => true,
}
// a decoded map value must also sit under its own key (a note / reflection under label|day; a commitment by id; an
// assessment by commitment|day) — a record whose value names another key is ignored
const keyFits = {
  'x.commit': (k, r) => r.id === k,
  'x.assess': (k, r) => `${r.commitmentId}|${r.day}` === k,
  'x.note': (k) => labelOf(k) != null && DAY_RE.test(dayOf(k) || ''),
  'x.refl': (k) => labelOf(k) != null && DAY_RE.test(dayOf(k) || ''),
  'x.boundary': (k, r) => boundaryRecordKey(r.checkKey) === k,
}

// what travels with the history from this device's stores.
// stores: { boundary, plans, guard, adopt, obs, audit, notes, disc } — each the store's data, or null when it is unknown here (not
// readable, another sign-in's, erase in progress): an unknown store sends nothing and REMOVES nothing.
// -> { extras: [{ kind, key, value, hash }], removable: (kind, key) -> bool, kinds: Set (the kinds this device manages now),
//      tooLarge: [{ kind, key }] }
export function collectExtras(stores, ctx) {
  const extras = [], tooLarge = [], kinds = new Set()
  const extraCtx = { commitments: new Set() }
  // commitments first: their assessments travel with them
  const order = ['x.boundary', 'x.plan', 'x.gv', 'x.gp', 'x.adopt', 'x.obs', 'x.limit', 'x.note', 'x.refl', 'x.commit', 'x.assess']
  for (const kind of order) {
    const spec = KINDS[kind]
    const data = stores[spec.store]
    if (data == null) continue
    kinds.add(kind)
    for (const [key, raw] of spec.all(data, ctx)) {
      if (typeof key !== 'string' || !key) continue
      if (!spec.mine(raw, ctx, extraCtx, key)) continue
      const value = spec.encode(raw, ctx)
      const json = canonical(value)
      // every limit of the live rules (SC-010, limits.js: value, key, kind, key as sent): anything larger stays on this device
      // (said), never cut and never a refused round
      if (recordProblem({ kind, key, json })) { tooLarge.push({ kind, key }); continue }
      extras.push({ kind, key, value, hash: valueHash(value) })
      if (kind === 'x.commit') extraCtx.commitments.add(key)
    }
  }
  return { extras, kinds, tooLarge, removable: (kind, key) => kinds.has(kind) && Boolean(KINDS[kind]) && KINDS[kind].removable(key, ctx, extraCtx) }
}

// a cloud extra -> the raw item for THIS device, or null (out of shape / not this history's). PURE.
export function decodeExtra(kind, key, value, ctx) {
  const spec = KINDS[kind]
  if (!spec) return null
  let raw
  try { raw = spec.decode(value, ctx) } catch { return null }
  if (raw == null) return null
  if (keyFits[kind] && !keyFits[kind](key, raw)) return null
  // the key must be the one this device derives for that item (obs / limit keys are content-derived)
  if (kind === 'x.obs' && obsIdentity(raw, ctx) !== key) return null
  if (kind === 'x.limit' && limitKey(raw) !== key) return null
  if (['x.plan', 'x.gv', 'x.gp', 'x.adopt'].includes(kind) && raw.id !== key) return null
  // the same membership the sending device used (an account of this history, from its start) — review MEDIUM 3
  if (['x.note', 'x.refl', 'x.commit', 'x.limit'].includes(kind) && !spec.mine(raw, ctx, { commitments: new Set() }, key)) return null
  if (kind === 'x.assess' && !fromStart(raw.day, ctx)) return null
  return raw
}

// apply cloud values to ONE store's data with compare-and-swap per item: a change applies only while this device's item
// is still the one the round saw (expect: its value hash, null = absent); anything else is skipped (the next round sees
// both sides). changes: [{ kind, key, raw | null, expect }]. -> { data, applied: [{ kind, key }], skipped, refused }
//   refused: a change the store's own validator would not hold (e.g. two plans attached to one trade) — never forced
export function applyToStore(data, changes, ctx) {
  let cur = data
  const applied = [], skipped = [], refused = []
  const hashNow = (d, kind, key) => {
    const spec = KINDS[kind]
    const hit = spec.all(d, ctx).find(([k]) => k === key)
    return hit ? valueHash(spec.encode(hit[1], ctx)) : null
  }
  for (const ch of changes) {
    const spec = KINDS[ch.kind]
    if (!spec) { refused.push(ch); continue }
    if (hashNow(cur, ch.kind, ch.key) !== (ch.expect ?? null)) { skipped.push(ch); continue }
    const next = spec.put(cur, [[ch.key, ch.raw]], ctx)
    if (!spec.ok(next)) { refused.push(ch); continue }
    cur = next
    applied.push({ kind: ch.kind, key: ch.key })
  }
  return { data: cur, applied, skipped, refused }
}

// a one-line, owner-facing name for a record (conflict lists and notices)
export function describeExtra(kind, key, value) {
  const v = (() => { try { return typeof value === 'string' ? JSON.parse(value) : value } catch { return null } })() || {}
  switch (kind) {
    case 'x.plan': return `Trade plan${v.root ? ` ${v.root}` : ''}${v.direction ? ` ${v.direction}` : ''}${v.qty ? ` × ${v.qty}` : ''}`
    case 'x.gv': return 'Discipline Guard rule version'
    case 'x.gp': return 'Discipline Guard pause'
    case 'x.adopt': return `Adopted finding${v.title ? `: ${v.title}` : ''}`
    case 'x.obs': return `Readiness observation (${v.f || 'value'}, ${v.d || keyDay(key) || ''})`
    case 'x.limit': return `Limit history (${v.tradeDate || keyDay(key) || ''})`
    case 'x.note': return `Daily note — ${labelOf(key) || ''}, ${dayOf(key) || ''}`
    case 'x.refl': return `Reflection — ${labelOf(key) || ''}, ${dayOf(key) || ''}`
    case 'x.commit': return `Commitment${v.text ? `: ${String(v.text).slice(0, 60)}` : ''}`
    case 'x.assess': return `Commitment check — ${dayOf(key) || ''}`
    case 'x.boundary': return 'Export boundary answer'
    default: return 'Item'
  }
}
// the value text shown beside a conflict, in plain words (a11y review M2: never raw data the owner cannot judge)
const n2 = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`
const dt = (ms) => { const d = new Date(ms); if (Number.isNaN(d.getTime())) return ''; try { return d.toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET' } catch { return d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC' } }
const FIELD_WORD = { focus: 'Focus', stress: 'Stress', sleep: 'Sleep', atr: 'ATR', atrBaseline: 'ATR baseline', vix: 'VIX' }
const LIMIT_WORD = { reached: 'Limit reached', undone: 'Limit undone', correction: 'Counts corrected', 'csv-adopted': 'Count taken from the CSV' }
const RULE_WORD = { gap: 'wait after a close', window: 'trades per window', loss: 'pause after a loss', streak: 'pause after a losing run' }
const PLAN_WORD = { yes: 'followed my plan', partly: 'partly followed my plan', no: 'did not follow my plan' }
const ANSWER_WORD = { followed: 'kept', not_followed: 'not kept', na: 'did not apply' }
// side: 'here' (this device's value) | 'there' (the other device's)
export function showExtra(kind, json, side = 'there') {
  if (json == null) return side === 'here' ? '(removed on this device)' : '(removed on the other device)'
  let v
  try { v = JSON.parse(json) } catch { return String(json) }
  if (!isObj(v)) return String(v)
  switch (kind) {
    case 'x.note': return [v.plan ? PLAN_WORD[v.plan] : null, v.text].filter(Boolean).join(' — ') || '(empty)'
    case 'x.refl': return [v.happened && `What happened: ${v.happened}`, v.intended && `Intended: ${v.intended}`, v.differently && `Next time: ${v.differently}`].filter(Boolean).join(' · ')
    case 'x.commit': return `${v.text} (${v.status === 'active' ? 'active' : v.status})`
    case 'x.assess': return `${ANSWER_WORD[v.answer] || v.answer}${v.note ? ` — ${v.note}` : ''}`
    case 'x.plan': return `${v.direction || ''} ${v.root || ''}, stop ${v.stop ? `${v.stop.value} ${v.stop.mode}` : 'not set'}, ${n2(v.qty || 0, 'contract')}${v.setup ? `, ${v.setup}` : ''}${v.link ? ', attached to a trade' : ''}${Array.isArray(v.audit) ? `, ${n2(v.audit.length, 'change')} recorded` : ''}`.trim()
    case 'x.gv': { const r = v.rules || {}; const on = ['gap', 'window', 'loss', 'streak'].filter((k) => r[k] && r[k].on); return `rules saved ${dt(v.at)}: ${on.length ? on.map((k) => RULE_WORD[k]).join(', ') : 'all off'}${Array.isArray(v.weakened) && v.weakened.length ? ` (weaker: ${v.weakened.join(', ')})` : ''}` }
    case 'x.gp': return `${v.kind === 'stop-day' ? 'stopped for the day' : `${v.minutes}-minute pause`} from ${dt(v.startAt)}${v.endedAt ? `, ended early ${dt(v.endedAt)}` : ''}`
    case 'x.adopt': return `${v.title || 'finding'} — adopted ${dt(v.at)}${v.endedAt ? `, tracking stopped ${dt(v.endedAt)}` : ''}`
    case 'x.obs': return `${FIELD_WORD[v.f] || v.f} ${v.v == null ? 'cleared' : v.v} for ${v.d}, entered ${dt(v.at)}`
    case 'x.limit': return `${LIMIT_WORD[v.kind] || v.kind} on ${v.tradeDate}: ${n2(v.trades ?? v.value ?? 0, 'trade')}${v.losses != null ? `, ${n2(v.losses, 'loss', 'losses')}` : ''}${v.note ? ` — ${v.note}` : ''}`
    case 'x.boundary': return [v.yes ? 'Yes (confirmed)' : null, v.other && v.other.coverage ? (v.other.coverage === 'no' ? 'No' : 'Not sure') : null].filter(Boolean).join(', ') || '(no answer)'
    default: return canonical(v).slice(0, 200)
  }
}

// the history's membership context, from the device's current history and the cloud head
export function historyCtx({ localId, evalId = null, state, headCreatedAt = null, today = null, tradingDays = [] }) {
  const labels = new Set((state && state.imports ? state.imports : []).map((i) => i.accountLabel).filter((l) => typeof l === 'string' && l))
  const created = typeof headCreatedAt === 'string' && DAY_RE.test(headCreatedAt.slice(0, 10)) ? headCreatedAt.slice(0, 10) : null
  const days = tradingDays.filter((d) => typeof d === 'string' && DAY_RE.test(d)).sort()
  const startDay = [created, days[0]].filter(Boolean).sort()[0] || null
  return { localId, evalId, labels, startDay, today }
}
