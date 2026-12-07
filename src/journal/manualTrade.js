// MANUAL TRADE ENTRY — a completed trade the trader types into the Journal (Journal & Performance release). PURE: no
// React, no network, no console.
//
// Why: broker import is OFF (functions/import-policy.js) and CSV sync to the Journal is off after a reset (§25), so the
// trader's own record is the only way a trade reaches the Journal. A "Log trade" snapshot cannot hold one: it has no
// instrument, direction, prices, size or times. This module validates the form, computes what follows from it, and
// builds the stored record (source 'manual-entry').
//
// FINANCIAL INTEGRITY (the journal's rules, journal/outcome.js):
//   * nothing is invented: a missing stop means NO R (null, never 0); missing fees mean the P&L is GROSS and is
//     labelled gross (never shown as net); a typed 0 is a real 0.
//   * money is computed in whole cents from the typed prices, quantity and the instrument's $/point (the instrument
//     registry, src/instruments/registry.js: the 16 curated contracts; ES 50 and MES 5 exactly as the engine's
//     config.sizing.pointValue, which is not read or changed here). A stop is checked against THAT contract's tick.
//   * R = signed points / the stop distance the trader typed (rounded to 0.01R); it is the trader's own number, so its
//     provenance is 'manual' (the charts' faded "manual R").
// Times are typed as US Eastern wall clock (the exchange's day; the 18:00 ET roll decides the trade date) and are
// converted with the cockpit's one DST-aware converter (review/time.js) — never the computer's own time zone.

import { ROOTS, POINT_VALUES, TICK_SIZES, parseContract, rootOfInstrument } from '../instruments/registry.js'
import { wallClockToInstant } from '../review/time.js'
import { etSessionDayKey } from '../account/tradeCount.js'
import { normalizeTag, MAX_TAG_LEN } from '../shadow/schema.js'
import { optionalNumber } from './outcome.js'
import { typedRAgainstPrices } from './typedR.js'
import { JOURNAL_SCHEMA_VERSION } from './schema.js'

export const MANUAL_SOURCE = 'manual-entry'
export const MANUAL_VERSION = 1
export const ET_ZONE = 'America/New_York'
export const POINT_VALUE = POINT_VALUES // root -> $ per point (registry)
// MES first (the form's default, as before), then the registry's display order
export const INSTRUMENTS = Object.freeze(['MES', ...ROOTS.filter((r) => r !== 'MES')])
export const tickOf = (root) => TICK_SIZES[root] ?? null
export const LIMITS = Object.freeze({ maxQty: 500, maxPrice: 100000, maxFees: 10000, maxAbsR: 100, notes: 2000, tag: 60, contract: 12, tags: 20 })
// a fill slightly in the future of this device's clock is tolerated (clock drift); more is a typing error
const FUTURE_SLACK_MS = 2 * 60 * 1000
const EARLIEST = Date.UTC(2000, 0, 1)

export const isManualRecord = (e) => !!e && e.source === MANUAL_SOURCE

// Whether a record's P&L is net or GROSS-only: the stored label, else — for a manual trade whose outcome was re-saved by
// an older build's outcome form (which does not keep the label) — from its own fees field. null = not a manual label.
export function pnlBasisOf(e) {
  const o = (e && e.outcome) || {}
  if (o.pnlBasis === 'gross' || o.pnlBasis === 'net') return o.pnlBasis
  if (isManualRecord(e) && e.manual) return e.manual.fees == null ? 'gross' : 'net'
  return null
}

// An empty form (exit date follows the entry date unless the trader changes it).
export function emptyManualForm(defaults = {}) {
  return {
    instrument: 'MES', contract: '', direction: '', qty: '1',
    entryDate: '', entryTime: '', exitDate: '', exitTime: '',
    entryAvg: '', exitAvg: '', stop: '', fees: '', resultR: '',
    setupTag: '', ruleAdherence: null, notes: '', tags: '', // ruleAdherence: true | false — an answer the trader gives (UX review: no default)
    ...defaults,
  }
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_RE = /^(\d{2}):(\d{2})(?::(\d{2}))?$/
// 'YYYY-MM-DD' + 'HH:MM[:SS]' in ET -> { ms } | { error }
export function etInstant(date, time) {
  const d = DATE_RE.exec(String(date || '').trim())
  const t = TIME_RE.exec(String(time || '').trim())
  if (!d) return { error: 'Enter the date.' }
  if (!t) return { error: 'Enter the time (hh:mm, 24-hour, ET).' }
  const wc = { y: +d[1], mo: +d[2], d: +d[3], h: +t[1], mi: +t[2], s: t[3] ? +t[3] : 0 }
  const probe = new Date(Date.UTC(wc.y, wc.mo - 1, wc.d))
  if (wc.mo < 1 || wc.mo > 12 || probe.getUTCMonth() !== wc.mo - 1 || probe.getUTCDate() !== wc.d) return { error: 'That date does not exist.' }
  if (wc.h > 23 || wc.mi > 59 || wc.s > 59) return { error: 'That time does not exist.' }
  const r = wallClockToInstant(wc, ET_ZONE)
  if (r.nonexistent) return { error: 'That time did not happen in ET (clocks went forward). Check the time.' }
  if (r.ambiguous) return { error: 'That time happened twice in ET (clocks went back). Enter a time outside 01:00–01:59 ET for this date.' }
  return { ms: r.ms }
}

// ET wall clock of an instant -> { date: 'YYYY-MM-DD', time: 'HH:MM:SS' } (for editing a stored record)
const ET_PARTS = new Intl.DateTimeFormat('en-US', { timeZone: ET_ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
export function etWall(ms) {
  const p = Object.fromEntries(ET_PARTS.formatToParts(new Date(ms)).map((x) => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${String(+p.hour % 24).padStart(2, '0')}:${p.minute}:${p.second}` }
}

// half AWAY FROM ZERO (a loss rounds like the matching win; Math.round alone rounds -0.5 up to 0)
const roundAway = (x, dp) => { const f = 10 ** dp; return (Math.sign(x) * Math.round(Math.abs(x) * f * (1 + Number.EPSILON))) / f || 0 }
export const toCents = (x) => Math.round(roundAway(x, 2) * 100)
const fromCents = (c) => c / 100
const isTick = (p, tick) => Math.abs(p / tick - Math.round(p / tick)) < 1e-9

// Validate the form. -> { ok, errors: { field: message }, value }  (value only when ok)
// opts: { now } (ms; the device clock by default)
export function validateManualTrade(form, opts = {}) {
  const f = form || {}
  const now = Number.isFinite(opts.now) ? opts.now : Date.now()
  const errors = {}
  const instrument = String(f.instrument || '')
  if (!POINT_VALUE[instrument]) errors.instrument = 'Choose the instrument.'
  const contract = String(f.contract || '').trim().toUpperCase()
  if (contract) {
    const pc = contract.length > LIMITS.contract ? null : parseContract(contract)
    if (!pc) errors.contract = 'Contract like MESZ6 or NQH27 (one of the supported contracts) — or leave it blank.'
    else if (POINT_VALUE[instrument] && pc.root !== instrument) errors.contract = `${contract} is not a ${instrument} contract.`
  }
  const direction = f.direction
  if (direction !== 'long' && direction !== 'short') errors.direction = 'Choose long or short.'
  const qtyN = optionalNumber(f.qty)
  if (qtyN == null || !Number.isInteger(qtyN) || qtyN < 1 || qtyN > LIMITS.maxQty) errors.qty = `Whole contracts, 1 to ${LIMITS.maxQty}.`

  const price = (k, label) => {
    const v = optionalNumber(f[k])
    if (v == null) { errors[k] = `Enter the ${label}.`; return null }
    if (v <= 0 || v >= LIMITS.maxPrice) { errors[k] = `The ${label} must be a positive price.`; return null }
    if (!/^\s*\d*(\.\d{0,6})?\s*$/.test(String(f[k]))) { errors[k] = `The ${label}: at most 6 decimals.`; return null }
    return v
  }
  const entryAvg = price('entryAvg', 'average entry price')
  const exitAvg = price('exitAvg', 'average exit price')
  // the exact-cents product (computeManualTrade: micro-points x qty x $/point) must stay exactly representable: with the
  // large-multiplier contracts (NG $10,000/point) a mistyped price could exceed it, so such a trade is refused rather
  // than rounded. A MAGNITUDE check: MYM's $0.50/point makes an odd micro difference a half — exact, and allowed
  // (financial review H1). Twice the product must be a safe integer (the smallest point value is 0.5).
  if (entryAvg != null && exitAvg != null && POINT_VALUE[instrument] && qtyN != null && !errors.qty
    && Math.abs(Math.round(exitAvg * 1e6) - Math.round(entryAvg * 1e6)) * qtyN * POINT_VALUE[instrument] * 2 > Number.MAX_SAFE_INTEGER) {
    errors.exitAvg = 'The prices are too far apart for this contract and size — check both prices.'
  }

  const en = etInstant(f.entryDate, f.entryTime)
  const ex = etInstant(f.exitDate || f.entryDate, f.exitTime)
  if (en.error) errors.entryTime = en.error
  if (ex.error) errors.exitTime = ex.error
  if (!en.error && en.ms < EARLIEST) errors.entryTime = 'The entry is before 2000 — check the date.'
  if (!en.error && en.ms > now + FUTURE_SLACK_MS) errors.entryTime = 'The entry is in the future — check the date and time (ET).'
  if (!ex.error && ex.ms > now + FUTURE_SLACK_MS) errors.exitTime = 'The exit is in the future — check the date and time (ET).'
  if (!en.error && !ex.error && ex.ms < en.ms) errors.exitTime = 'The exit is before the entry — check both times (ET).'

  // stop (optional): one order price — on the tick grid and on the losing side of the entry
  let stop = null
  if (String(f.stop ?? '').trim() !== '') {
    stop = optionalNumber(f.stop)
    if (stop == null || stop <= 0 || stop >= LIMITS.maxPrice) { errors.stop = 'The stop must be a price — or leave it blank (then no R).'; stop = null }
    else if (tickOf(instrument) && !isTick(stop, tickOf(instrument))) { errors.stop = `A stop is one order price: a multiple of ${tickOf(instrument)} (the ${instrument} tick).`; stop = null }
    else if (entryAvg != null && (direction === 'long' ? stop >= entryAvg : direction === 'short' ? stop <= entryAvg : false)) {
      errors.stop = direction === 'long' ? 'For a long, the stop is below the entry.' : 'For a short, the stop is above the entry.'
      stop = null
    } else if (entryAvg != null && Math.round(Math.abs(entryAvg - stop) * 1e6) === 0) {
      errors.stop = 'The stop is too close to the entry to give an R. Check both prices.'
      stop = null
    } else if (entryAvg != null && exitAvg != null && Math.abs((exitAvg - entryAvg) / Math.abs(entryAvg - stop)) > LIMITS.maxAbsR) {
      errors.stop = `The stop is too close to the entry: the R would be beyond ±${LIMITS.maxAbsR}. Check both prices.`
      stop = null
    }
  }
  let fees = null
  if (String(f.fees ?? '').trim() !== '') {
    fees = optionalNumber(f.fees)
    if (fees == null || fees < 0 || fees > LIMITS.maxFees) { errors.fees = 'Fees are a $ amount, 0 or more — or leave blank (P&L is then gross).'; fees = null }
  }
  // R typed by hand only when there is no stop (with a stop the R is computed — one source, never two)
  let typedR = null
  if (String(f.resultR ?? '').trim() !== '') {
    if (String(f.stop ?? '').trim() !== '') errors.resultR = 'R is computed from the stop. Clear the stop to type an R instead.'
    else {
      typedR = optionalNumber(f.resultR)
      if (typedR == null || Math.abs(typedR) > LIMITS.maxAbsR) { errors.resultR = 'R is a number (e.g. 1.5 or -1) — or leave it blank.'; typedR = null }
      // SC-034 (owner ruling D4 = A): the CSV form's rule — the R's sign must match the prices; 0 points is 0R
      else { const why = typedRAgainstPrices(typedR, entryAvg, exitAvg, direction); if (why) { errors.resultR = why; typedR = null } }
    }
  }
  if (f.ruleAdherence !== true && f.ruleAdherence !== false) errors.ruleAdherence = 'Did you follow your rules on this trade? Choose yes or no.'
  const setupTag = normalizeTag(f.setupTag)
  // SC-035: refused at the length it is stored at (normalizeTag keeps MAX_TAG_LEN) — never cut silently
  if (String(f.setupTag || '').trim().length > MAX_TAG_LEN) errors.setupTag = `Keep the setup to ${MAX_TAG_LEN} characters or fewer.`
  const notes = String(f.notes || '')
  if (notes.length > LIMITS.notes) errors.notes = `Keep notes under ${LIMITS.notes} characters.`
  const tags = String(f.tags || '').split(',').map((t) => t.trim()).filter(Boolean)
  if (tags.length > LIMITS.tags || tags.some((t) => t.length > LIMITS.tag)) errors.tags = `Up to ${LIMITS.tags} tags, each under ${LIMITS.tag} characters.`

  if (Object.keys(errors).length) return { ok: false, errors }
  return {
    ok: true, errors: {},
    value: computeManualTrade({ instrument, contract: contract || null, direction, qty: qtyN, entryMs: en.ms, exitMs: ex.ms, entryAvg, exitAvg, stop, fees, typedR, setupTag, ruleAdherence: f.ruleAdherence === true, notes: notes.trim(), tags }),
  }
}

// The figures that follow from validated inputs (whole cents; R to 0.01).
export function computeManualTrade(v) {
  const sign = v.direction === 'long' ? 1 : -1
  const pointValue = POINT_VALUE[v.instrument]
  // EXACT money: prices are whole micro-points (at most 6 decimals, validated), so the gross is an integer product,
  // rounded to cents once, half away from zero — no floating-point subtraction error (fin review)
  const micro = (p) => Math.round(p * 1e6)
  const dMicro = (micro(v.exitAvg) - micro(v.entryAvg)) * sign
  const points = dMicro / 1e6
  const n = dMicro * v.qty * pointValue // cents = n / 1e4
  const grossC = Math.sign(n) * Math.floor((Math.abs(n) + 5000) / 10000)
  const feesC = v.fees == null ? null : toCents(v.fees)
  const netC = feesC == null ? null : grossC - feesC
  const riskPts = v.stop == null ? null : Math.round(Math.abs(v.entryAvg - v.stop) * 1e6) / 1e6
  const rFromStop = riskPts ? roundAway(points / riskPts, 2) : null
  const resultR = rFromStop != null ? rFromStop : v.typedR
  return {
    ...v,
    pointValue, points, riskPts,
    riskUsd: riskPts == null ? null : fromCents(toCents(riskPts * v.qty * pointValue)),
    grossPnl: fromCents(grossC), fees: feesC == null ? null : fromCents(feesC), netPnl: netC == null ? null : fromCents(netC),
    pnl: fromCents(netC == null ? grossC : netC), pnlBasis: netC == null ? 'gross' : 'net',
    resultR: resultR == null ? null : resultR,
    rBasis: rFromStop != null ? 'stop' : v.typedR != null ? 'entered' : null,
    tradeDate: etSessionDayKey(new Date(v.entryMs)),
    entryTs: new Date(v.entryMs).toISOString(), exitTs: new Date(v.exitMs).toISOString(),
  }
}

// The stored Journal record. Every create/update writes the WHOLE record shape (no merge of stale parts).
export function manualTradeDoc(c) {
  const inst = c.contract || c.instrument
  return {
    schemaVersion: JOURNAL_SCHEMA_VERSION,
    source: MANUAL_SOURCE,
    manualVersion: MANUAL_VERSION,
    ts: c.exitTs, // the trade's time in the Journal (when it was closed), like a round trip
    tradeDate: c.tradeDate, // ES trade date of the ENTRY (18:00 ET roll)
    instrument: inst,
    instrumentRoot: c.instrument,
    direction: c.direction,
    setupTag: c.setupTag,
    strategy: 'manual: ' + inst,
    grade: 'none',
    goNoGo: '',
    sizeSuggestion: { stopPts: c.riskPts == null ? null : c.riskPts, contracts: c.qty },
    manual: {
      entryTs: c.entryTs, exitTs: c.exitTs, entryAvg: c.entryAvg, exitAvg: c.exitAvg, qty: c.qty,
      stopPrice: c.stop, fees: c.fees, pointValue: c.pointValue, points: c.points, riskPts: c.riskPts, riskUsd: c.riskUsd,
      grossPnl: c.grossPnl, netPnl: c.netPnl, rBasis: c.rBasis,
    },
    outcome: {
      resultR: c.resultR, pnl: c.pnl, pnlBasis: c.pnlBasis, ruleAdherence: c.ruleAdherence, notes: c.notes, tags: c.tags,
      rSource: c.resultR == null ? null : 'manual',
    },
    outcomeRecorded: true,
  }
}

// The outcome no longer matches the trade's own figures: it was changed outside the trade form (an older build's outcome
// form). The record is shown as stored and flagged; saving the trade form recomputes P&L and R from the prices.
export function outcomeEditedElsewhere(e) {
  if (!isManualRecord(e) || !e.manual || !e.outcome) return false
  const m = e.manual, o = e.outcome
  const want = m.netPnl != null ? m.netPnl : m.grossPnl
  const p = optionalNumber(o.pnl)
  if ((p == null) !== (want == null) || (p != null && toCents(p) !== toCents(want))) return true
  return m.rBasis === 'stop' && m.riskPts ? optionalNumber(o.resultR) !== roundAway(m.points / m.riskPts, 2) : false
}

// A stored manual record back into form values (for editing).
export function formFromRecord(e) {
  const m = (e && e.manual) || {}
  const o = (e && e.outcome) || {}
  const en = Date.parse(m.entryTs), ex = Date.parse(m.exitTs)
  const ew = Number.isFinite(en) ? etWall(en) : { date: '', time: '' }
  const xw = Number.isFinite(ex) ? etWall(ex) : { date: '', time: '' }
  const s = (x) => (x == null ? '' : String(x))
  return emptyManualForm({
    instrument: e && e.instrumentRoot ? e.instrumentRoot : 'MES',
    contract: e && e.instrument && e.instrument !== e.instrumentRoot ? e.instrument : '',
    direction: (e && e.direction) || '', qty: s(m.qty),
    entryDate: ew.date, entryTime: ew.time, exitDate: xw.date, exitTime: xw.time,
    entryAvg: s(m.entryAvg), exitAvg: s(m.exitAvg), stop: s(m.stopPrice), fees: s(m.fees),
    resultR: m.rBasis === 'entered' ? s(o.resultR) : '',
    setupTag: (e && e.setupTag) || '', ruleAdherence: o.ruleAdherence !== false, notes: o.notes || '',
    tags: Array.isArray(o.tags) ? o.tags.join(', ') : '',
  })
}

// The record's editable content, as one stable string. An edit is saved only if the stored record still has the
// content the form opened on (journal/firestore.js updateManualTrade) — a change from another tab, device or an older
// build's outcome form is never silently overwritten.
const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',')}}` : JSON.stringify(v === undefined ? null : v))
export const MANUAL_EDIT_FIELDS = ['ts', 'tradeDate', 'instrument', 'instrumentRoot', 'direction', 'setupTag', 'sizeSuggestion', 'manual', 'outcome', 'outcomeRecorded']
export function manualFingerprint(e) {
  return stable(Object.fromEntries(MANUAL_EDIT_FIELDS.map((k) => [k, e ? e[k] : null])))
}

// Records that look like the same trade (a double entry): same instrument root and direction, and an entry — or, for a
// record without an entry time, an exit — within a minute. A warning only: the trader decides.
const rootOf = (e) => e.instrumentRoot || rootOfInstrument(e.instrument)
export function possibleDuplicates(value, entries, ignoreId = null) {
  const out = []
  const en = Date.parse(value.entryTs), ex = Date.parse(value.exitTs)
  for (const e of entries || []) {
    if (!e || e.id === ignoreId) continue
    if (rootOf(e) !== value.instrument || (e.direction || '') !== value.direction) continue
    const eEntry = Date.parse((e.manual && e.manual.entryTs) || (e.roundTrip && e.roundTrip.entryTs) || '')
    const eExit = Date.parse(e.ts || '')
    const near = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 60000
    if (near(en, eEntry) || (!Number.isFinite(eEntry) && near(ex, eExit))) out.push(e)
  }
  return out
}
