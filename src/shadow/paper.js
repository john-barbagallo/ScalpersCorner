// Shadow Ledger V2 — generic PAPER-TRADE capture for every registry contract (docs/cockpit2/SHADOW_LEDGER_V2.md).
// PURE: no React, no Firestore.
//
// Two things are kept strictly apart:
//   1. the PAPER-TRADE OUTCOME — market-neutral arithmetic in the instrument's OWN economics (registry tick size and tick
//      value): ticks (integers), points, US cents (integers). Available for all 16 roots.
//   2. SCORED EVALUATIONS that depend on ES/MES-specific evidence (the frozen MES cost model of SHADOW_LEDGER_LAW, owned
//      ES bar data, the cockpit engine's VIX / ATR / structure reads). For any other root each one is an UNAVAILABLE
//      component that names the evidence it would need — never a value computed from ES assumptions.
//
// Storage: the same append-only users/{uid}/shadow collection as the exam, but under NEW kinds ('paper-call' /
// 'paper-exit', schema 2). The exam's reader (stats.js assembleCalls) only folds kind 'call' / 'exit', so an older client
// ignores these records entirely: they never enter the exam's grade, kill-switch, verdict or calibration. The exam's own
// files (grade.js, stats.js, schema.js, firestore.js, ShadowLedger.jsx) are untouched — their hashes are pinned in tests.

import { INSTRUMENTS as REGISTRY, ROOTS, isSupportedRoot, priceDigits } from '../instruments/registry.js'
import { gradeCall } from './grade.js'
import { INSTRUMENTS as EXAM_ROOTS, normalizeTag } from './schema.js'
import { tsMillis } from './stats.js'

export const PAPER_SCHEMA = 2
export const PAPER_CALL = 'paper-call'
export const PAPER_EXIT = 'paper-exit'
export const MAX_PAPER_SIZE = 100 // contracts per paper trade (a typo guard, not a risk rule)
export const PAPER_ROOTS = ROOTS // all 16 registry roots, in the registry's display order

export const isPaperEvent = (e) => !!e && (e.kind === PAPER_CALL || e.kind === PAPER_EXIT)
export const examScored = (root) => EXAM_ROOTS.includes(root) // the frozen MES cost model covers ES / MES only

// Price -> integer ticks on the root's grid; null when not a finite on-grid price (never rounded silently).
export function priceToTicks(price, tick) {
  const p = typeof price === 'number' ? price : (price === '' || price == null ? NaN : Number(price))
  if (!Number.isFinite(p) || !(tick > 0)) return null
  const n = p / tick
  const r = Math.round(n)
  return Math.abs(n - r) < 1e-6 ? r : null
}

const economicsOf = (root) => {
  const s = REGISTRY[root]
  return { tick: s.tick, pointValue: s.pointValue, tickValueCents: s.tickValueCents }
}
const sizeOf = (v) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').trim())
  return Number.isInteger(n) && n >= 1 && n <= MAX_PAPER_SIZE ? n : null
}
const blank = (v) => v === '' || v == null || (typeof v === 'string' && v.trim() === '')

// Validate a NEW paper-trade form. -> { ok, errors: { field: message } }
export function validatePaperForm(input) {
  const errors = {}
  const root = input?.instrument
  if (!isSupportedRoot(root)) {
    errors.instrument = 'Choose a contract from the list'
    return { ok: false, errors }
  }
  const { tick } = REGISTRY[root]
  const grid = `${root} prices move in steps of ${tick}`
  const e = blank(input.entry) ? null : priceToTicks(input.entry, tick)
  const s = blank(input.stop) ? null : priceToTicks(input.stop, tick)
  if (blank(input.entry)) errors.entry = 'Entry price required'
  else if (e == null) errors.entry = `Entry is not a valid price — ${grid}`
  if (blank(input.stop)) errors.stop = 'Stop price required'
  else if (s == null) errors.stop = `Stop is not a valid price — ${grid}`
  const short = input.direction === 'short'
  if (e != null && s != null) {
    if (e === s) errors.stop = 'Stop must differ from entry (it defines 1R)'
    else if (short && s <= e) errors.stop = 'Short: stop must be ABOVE entry'
    else if (!short && s >= e) errors.stop = 'Long: stop must be BELOW entry'
  }
  if (!blank(input.target)) {
    const t = priceToTicks(input.target, tick)
    if (t == null) errors.target = `Target is not a valid price — ${grid}`
    else if (e != null && (short ? t >= e : t <= e)) errors.target = short ? 'Short: target must be BELOW entry' : 'Long: target must be ABOVE entry'
  }
  if (sizeOf(input.size) == null) errors.size = `Size: a whole number of contracts, 1 to ${MAX_PAPER_SIZE}`
  if (blank(input.reason)) errors.reason = 'One-line reason required'
  return { ok: Object.keys(errors).length === 0, errors }
}

// Build the immutable paper-trade CALL event (server timestamp added by the persistence layer). Throws on an input that
// did not validate — a malformed paper trade is never written.
export function makePaperCall(input) {
  const v = validatePaperForm(input)
  if (!v.ok) throw new Error('invalid paper trade: ' + Object.keys(v.errors).join(', '))
  const root = input.instrument
  return {
    kind: PAPER_CALL,
    schema: PAPER_SCHEMA,
    instrument: root,
    direction: input.direction === 'short' ? 'short' : 'long',
    entry: Number(input.entry),
    stop: Number(input.stop),
    target: blank(input.target) ? null : Number(input.target),
    size: sizeOf(input.size),
    setupTag: normalizeTag(input.setupTag),
    reason: String(input.reason || '').trim().slice(0, 280),
    // the economics the outcome was computed with at capture (provenance; a later registry change is visible)
    economics: economicsOf(root),
  }
}

export function validatePaperExit(trade, input) {
  if (blank(input?.exitPrice)) return { ok: false, error: 'Exit price required' }
  const root = trade?.instrument
  if (!isSupportedRoot(root)) return { ok: false, error: 'Unknown contract — this paper trade cannot be closed here' }
  const { tick } = REGISTRY[root]
  if (priceToTicks(input.exitPrice, tick) == null) return { ok: false, error: `Exit is not a valid price — ${root} prices move in steps of ${tick}` }
  return { ok: true, error: '' }
}

export function makePaperExit(paperId, input) {
  return { kind: PAPER_EXIT, schema: PAPER_SCHEMA, paperId, exitPrice: Number(input.exitPrice), note: String(input.note || '').slice(0, 280) }
}

// The economics to compute with: the registry's for a supported root. A stored snapshot that disagrees is reported
// (economicsChanged) and the STORED one is used, so a recorded outcome never silently changes.
function economicsFor(trade) {
  if (!isSupportedRoot(trade?.instrument)) return null
  const reg = economicsOf(trade.instrument)
  const st = trade.economics
  const stored = st && st.tick > 0 && Number.isInteger(st.tickValueCents) && st.tickValueCents > 0 ? st : null
  const changed = !!stored && (stored.tick !== reg.tick || stored.tickValueCents !== reg.tickValueCents)
  return { ...(stored || reg), changed }
}

// Market-neutral outcome of ONE paper trade in its own economics. Integer ticks and cents; points as display text.
// -> { status: 'closed' | 'open' | 'unreadable', reason?, ticks, cents, riskTicks, riskCents, rewardTicks, grossR, ... }
export function paperOutcome(trade) {
  const base = { root: trade?.instrument ?? null, ticks: null, cents: null, points: null, riskTicks: null, riskCents: null, rewardTicks: null, grossR: null, plannedRR: null, economicsChanged: false }
  if (trade?.recordError) return { ...base, status: 'unreadable', reason: 'invalid-record', detail: String(trade.recordError) }
  if (Number(trade?.schema) > PAPER_SCHEMA) return { ...base, status: 'unreadable', reason: 'newer-version' }
  const eco = economicsFor(trade)
  if (!eco) return { ...base, status: 'unreadable', reason: 'unknown-instrument' }
  const size = sizeOf(trade.size)
  const e = priceToTicks(trade.entry, eco.tick)
  const s = priceToTicks(trade.stop, eco.tick)
  const sign = trade.direction === 'short' ? -1 : 1
  if (size == null || e == null || s == null || e === s || sign * (e - s) <= 0) return { ...base, status: 'unreadable', reason: 'invalid-plan' }
  const riskTicks = Math.abs(e - s)
  const t = trade.target == null ? null : priceToTicks(trade.target, eco.tick)
  const rewardTicks = t == null ? null : sign * (t - e)
  const digits = priceDigits(trade.instrument)
  const out = {
    ...base,
    economicsChanged: eco.changed,
    size,
    tick: eco.tick,
    tickValueCents: eco.tickValueCents,
    riskTicks,
    riskCents: riskTicks * eco.tickValueCents * size,
    rewardTicks,
    plannedRR: rewardTicks == null ? null : rewardTicks / riskTicks,
  }
  if (trade.exit == null || trade.exit === '') return { ...out, status: 'open' }
  const x = priceToTicks(trade.exit, eco.tick)
  if (x == null) return { ...out, status: 'unreadable', reason: 'invalid-exit' }
  const ticks = sign * (x - e)
  return {
    ...out,
    status: 'closed',
    ticks,
    points: (ticks * eco.tick).toFixed(digits),
    cents: ticks * eco.tickValueCents * size,
    grossR: ticks / riskTicks,
  }
}

// The scored evaluations, each one AVAILABLE only with its evidence. For a root other than ES / MES every ES-specific
// score is { status: 'unavailable', needs: 'needs <signal> for <root>' } with value null — no number is ever produced.
export function scoreComponents(trade) {
  const root = trade?.instrument
  const known = isSupportedRoot(root)
  const name = known ? root : String(root ?? 'this contract')
  const out = []
  const outcome = paperOutcome(trade)
  out.push({
    key: 'paper-outcome',
    label: 'Paper-trade outcome',
    status: outcome.status === 'closed' ? 'available' : outcome.status === 'open' ? 'pending' : 'unavailable',
    value: outcome.status === 'closed' ? outcome.cents : null,
    needs: outcome.status === 'open' ? 'needs an exit price' : outcome.status === 'unreadable' ? `needs a readable plan for ${name} (${outcome.reason})` : '',
  })
  // ES/MES scored evaluation: the frozen exam arithmetic (grade.js, MES cost model) — reference only, never an exam call
  if (known && examScored(root)) {
    const closed = outcome.status === 'closed'
    const g = closed ? gradeCall({ direction: trade.direction, entry: trade.entry, stop: trade.stop, exit: trade.exit }) : null
    out.push({
      key: 'es-scored',
      label: 'ES/MES scored evaluation (frozen MES cost model)',
      status: closed && g.valid ? 'available' : outcome.status === 'open' ? 'pending' : 'unavailable',
      value: closed && g.valid ? g.netR : null,
      needs: outcome.status === 'open' ? 'needs an exit price' : closed && g.valid ? '' : 'needs a valid ES/MES plan',
      note: 'reference only — not an exam call (exam calls are logged in the Paper exam tab)',
    })
  } else {
    out.push({
      key: 'es-scored',
      label: 'ES/MES scored evaluation (frozen MES cost model)',
      status: 'unavailable',
      value: null,
      needs: `needs a frozen ${name} cost model (commission and slippage per side) adopted by a Shadow Ledger LAW amendment for ${name}`,
    })
  }
  out.push({
    key: 'bar-verification',
    label: 'Bar verification (exit inside the day range)',
    status: 'unavailable',
    value: null,
    needs: `needs owned daily OHLC bars for ${name}`,
  })
  out.push({
    key: 'setup-grade',
    label: 'Cockpit setup grade (engine)',
    status: 'unavailable',
    value: null,
    needs: known && examScored(root)
      ? `needs the Session Check reads for ${name} at entry (not recorded with paper trades)`
      : `needs an ATR baseline, a volatility regime (VIX covers the S&P 500 only) and structure levels for ${name}`,
  })
  return out
}

// ---- READ-side record validation (security review sec-L1) -----------------------------------------------------------
// The exam's subscription (firestore.js, LAW-hashed, not edited) builds each event as { id: d.id, ...d.data() }, so a data
// field named `id` replaces the document id and the real document id is not available here. This client never writes an
// `id` field (makePaperCall / makePaperExit have none), so:
//   * every paper record is checked against the exact shape this client writes (allowlisted keys, types, size bounds,
//     schema === 2); one that fails is SHOWN as an invalid record — never scored, never totalled, never given an exit;
//   * an id seen on more than one event of the stream (a forged `id` colliding with another record) makes EVERY paper
//     record carrying it invalid, so no record can shadow another and no exit can be attached to the wrong trade.
// A schema newer than 2 stays "saved by a newer version" (its keys may legitimately differ).
const CALL_KEYS = new Set(['id', 'kind', 'schema', 'instrument', 'direction', 'entry', 'stop', 'target', 'size', 'setupTag', 'reason', 'economics', 'createdAt'])
const EXIT_KEYS = new Set(['id', 'kind', 'schema', 'paperId', 'exitPrice', 'note', 'createdAt'])
const ECON_KEYS = new Set(['tick', 'pointValue', 'tickValueCents'])
const MAX_ID = 200, MAX_TEXT = 280, MAX_ROOT = 16
const str = (v, max) => typeof v === 'string' && v.length <= max
const fin = (v) => typeof v === 'number' && Number.isFinite(v)
const keysOk = (o, allowed) => Object.keys(o).every((k) => allowed.has(k) || o[k] === undefined)
const tsOk = (v) => v == null || fin(v) || str(v, 40) || (typeof v === 'object' && (typeof v.toMillis === 'function' || fin(v.seconds)))
// -> null | problem text
export function paperRecordError(e) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return 'not a record'
  if (!str(e.id, MAX_ID) || !e.id) return 'no record id'
  if (!tsOk(e.createdAt)) return 'malformed time'
  if (e.schema !== PAPER_SCHEMA) return 'unexpected schema'
  if (e.kind === PAPER_CALL) {
    if (!keysOk(e, CALL_KEYS)) return 'unexpected fields'
    if (!str(e.instrument, MAX_ROOT) || !['long', 'short'].includes(e.direction) || !fin(e.entry) || !fin(e.stop) || !fin(e.size)) return 'malformed plan'
    if (!(e.target == null || fin(e.target))) return 'malformed target'
    if (!(e.setupTag == null || str(e.setupTag, 40)) || !(e.reason == null || str(e.reason, MAX_TEXT))) return 'text too long'
    const ec = e.economics
    if (ec != null && (typeof ec !== 'object' || Array.isArray(ec) || !keysOk(ec, ECON_KEYS) || !Object.values(ec).every((v) => v === undefined || fin(v)))) return 'malformed economics'
    return null
  }
  if (e.kind === PAPER_EXIT) {
    if (!keysOk(e, EXIT_KEYS)) return 'unexpected fields'
    if (!str(e.paperId, MAX_ID) || !e.paperId || !fin(e.exitPrice) || !(e.note == null || str(e.note, MAX_TEXT))) return 'malformed exit'
    return null
  }
  return 'not a paper record'
}

// Fold the event stream into paper trades. Only paper kinds are read; exam events are ignored here exactly as paper
// events are ignored by the exam. The FIRST logged exit stands; later exits are kept as corrections (shown, flagged).
// Records failing paperRecordError (or sharing an id) are kept as INVALID trades: shown, never scored (sec-L1).
export function assemblePaperTrades(events) {
  const trades = []
  const byId = new Map()
  const seen = new Map()
  for (const e of events || []) if (e && typeof e.id === 'string') seen.set(e.id, (seen.get(e.id) || 0) + 1)
  const problem = (e) => (typeof e.id !== 'string' || seen.get(e.id) > 1 ? 'id missing or shared with another record' : Number(e.schema) > PAPER_SCHEMA ? null : paperRecordError(e))
  for (const e of events || []) {
    if (e && e.kind === PAPER_CALL) {
      const bad = problem(e)
      const t = { ...e, exits: [] }
      if (bad) t.recordError = bad
      trades.push(t)
      if (!bad) byId.set(e.id, t)
    }
  }
  for (const e of events || []) {
    if (e && e.kind === PAPER_EXIT) {
      if (problem(e) || Number(e.schema) > PAPER_SCHEMA) continue // an invalid exit is never attached to a trade
      const t = byId.get(e.paperId)
      if (t) t.exits.push(e)
    }
  }
  for (const t of trades) {
    t.exits.sort((a, b) => tsMillis(a.createdAt) - tsMillis(b.createdAt))
    const first = t.exits[0] || null
    t.exit = first ? first.exitPrice : null
    t.exitTs = first ? first.createdAt : null
    t.corrected = t.exits.length > 1
    t.outcome = paperOutcome(t)
    t.components = scoreComponents(t)
    t.open = t.outcome.status === 'open'
  }
  trades.sort((a, b) => tsMillis(b.createdAt) - tsMillis(a.createdAt))
  return trades
}

// Per-root totals of CLOSED paper trades — never summed across roots in dollars-per-point terms; cents are cents.
export function paperTotals(trades) {
  const by = {}
  for (const t of trades || []) {
    if (t.outcome?.status !== 'closed') continue
    const r = t.instrument
    if (!by[r]) by[r] = { root: r, n: 0, ticks: 0, cents: 0 }
    by[r].n += 1
    by[r].ticks += t.outcome.ticks
    by[r].cents += t.outcome.cents
  }
  const rows = PAPER_ROOTS.filter((r) => by[r]).map((r) => by[r])
  return { rows, cents: rows.reduce((a, r) => a + r.cents, 0), n: rows.reduce((a, r) => a + r.n, 0) }
}

// "$1,234.50" / "-$12.50" from integer cents (no float dollars in between)
export function centsText(cents) {
  if (!Number.isInteger(cents)) return '—'
  const neg = cents < 0
  const a = Math.abs(cents)
  const d = Math.floor(a / 100).toLocaleString('en-US')
  return `${neg ? '-' : cents > 0 ? '+' : ''}$${d}.${String(a % 100).padStart(2, '0')}`
}
