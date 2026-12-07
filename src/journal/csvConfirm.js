// CSV TRADE CONFIRMATION — the owner confirms a CSV round trip IN PLACE (V1.1 CSV Trade Confirmation & Unified
// Analytics). PURE: no React, no network. The writer is journal/firestore.js confirmCsvTrip; the state rules are in
// journal/csvConfirmState.js.
//
// What the CSV states is never retyped and never changed: instrument, direction, size, average prices, times and the
// GROSS P&L (roundTrip.*, immutable under the rules). The owner adds only what the CSV cannot know:
//   * the initial stop (optional) -> R = signed points / stop distance, from the CSV's average entry (rounded to 0.01R);
//     no stop and no typed R -> NO R (null, never 0);
//   * the fees (optional) -> net = CSV gross − fees; no fees -> the P&L is GROSS and labelled gross (never shown as net);
//   * "did you follow your rules?" — REQUIRED, no default (it feeds rule adherence like a manual trade's answer);
//   * setup, notes, tags.
// Or the owner marks the trip as the SAME trade as a manual trade (duplicateOf): the manual trade stays the record and
// this one is kept as evidence, out of Insights. Nothing is ever merged automatically.

import { LIMITS, toCents } from './manualTrade.js'
import { POINT_VALUES as POINT_VALUE, TICK_SIZES, isSupportedRoot, onTick, pointValueText } from '../instruments/registry.js'
import { optionalNumber } from './outcome.js'
import { normalizeTag, MAX_TAG_LEN } from '../shadow/schema.js'
import { CSV_CONFIRM_VERSION, isCsvSource, csvConfirmState, tradeSpanOf, looksAlike, unresolvedLookAlikes } from './csvConfirmState.js'
import { typedRAgainstPrices } from './typedR.js'

export { CSV_CONFIRM_VERSION }
export const IMPORT_TAGS = Object.freeze(['imported', 'csv'])
export const MAX_DISTINCT = 20

const roundAway = (x, dp) => { const f = 10 ** dp; return (Math.sign(x) * Math.round(Math.abs(x) * f * (1 + Number.EPSILON))) / f || 0 }
// the instrument root of a CSV symbol (MESZ6 -> MES, MNQZ6 -> MNQ), or null when it is not a supported contract (never guessed)
export function csvRootOf(e) {
  // as before the registry: root + month code + 1-4 year digits (ESZ6, ESZ26, ESZ2026), any case — the root must be curated
  const m = /^([A-Z0-9]+?)[FGHJKMNQUVXZ]\d{1,4}$/.exec(String((e && e.instrument) || '').trim().toUpperCase())
  return m && isSupportedRoot(m[1]) ? m[1] : null
}

// The CSV's own figures of a record, or { error } when the record cannot be confirmed (never guessed).
export function csvFacts(e) {
  if (!isCsvSource(e)) return { error: 'Not a CSV round trip.' }
  const rt = e.roundTrip || {}
  const root = csvRootOf(e)
  if (!root || !POINT_VALUE[root]) return { error: `The instrument “${e.instrument || ''}” is not a supported contract — it cannot be confirmed here.` }
  if (e.direction !== 'long' && e.direction !== 'short') return { error: 'The direction is missing from this record.' }
  const entryAvg = optionalNumber(rt.entryAvg), exitAvg = optionalNumber(rt.exitAvg), qty = optionalNumber(rt.qty), gross = optionalNumber(rt.grossPnl)
  if (entryAvg == null || exitAvg == null || entryAvg <= 0 || exitAvg <= 0) return { error: 'The average prices are missing from this record.' }
  if (qty == null || !Number.isInteger(qty) || qty < 1) return { error: 'The size is missing from this record.' }
  if (gross == null) return { error: 'The gross P&L is missing from this record.' }
  const fp = e.csvSource && e.csvSource.fingerprint
  if (typeof fp !== 'string' || !fp) return { error: 'The CSV fingerprint is missing from this record.' }
  // the CSV's average prices must give its gross (within half a tick per contract): R comes from the prices, $ from the
  // gross — if they disagree, R and $ could even have opposite signs (fin review L3)
  const sign = e.direction === 'long' ? 1 : -1
  const pricedCents = Math.round((exitAvg - entryAvg) * sign * qty * POINT_VALUE[root] * 100)
  if (Math.abs(pricedCents - toCents(gross)) > Math.round((TICK_SIZES[root] / 2) * qty * POINT_VALUE[root] * 100)) {
    return { error: `The CSV's average prices (${entryAvg} → ${exitAvg}, ${qty} × ${pointValueText(root)} a point) do not give its gross P&L ($${gross}). It cannot be confirmed — check the trade in your trading platform.` }
  }
  return { root, pointValue: POINT_VALUE[root], direction: e.direction, entryAvg, exitAvg, qty, grossCents: toCents(gross), fingerprint: fp, entryTs: rt.entryTs || null, exitTs: rt.exitTs || e.ts || null }
}

// The form, from the stored confirmation (editing) or blank (first confirmation). ruleAdherence has NO default.
export function confirmFormOf(e) {
  const c = (e && e.csvConfirm && !e.csvConfirm.duplicateOf ? e.csvConfirm : null)
  const o = (e && e.outcome) || {}
  const s = (x) => (x == null ? '' : String(x))
  const tags = Array.isArray(o.tags) ? o.tags.filter((t) => !IMPORT_TAGS.includes(t)) : []
  return {
    stop: s(c && c.stopPrice), fees: s(c && c.fees),
    resultR: c && c.rBasis === 'entered' ? s(c.resultR) : '',
    ruleAdherence: c ? c.ruleAdherence : null,
    setupTag: (e && e.setupTag) || '', notes: c ? o.notes || '' : '', tags: c ? tags.join(', ') : '',
    differentFromManual: false,
  }
}

// Validate the confirmation. -> { ok, errors, value }  (value only when ok)
export function validateCsvConfirm(e, form) {
  const facts = csvFacts(e)
  if (facts.error) return { ok: false, errors: { record: facts.error } }
  const f = form || {}
  const errors = {}
  const { direction, entryAvg, exitAvg } = facts
  let stop = null
  if (String(f.stop ?? '').trim() !== '') {
    stop = optionalNumber(f.stop)
    if (stop == null || stop <= 0 || stop >= LIMITS.maxPrice) { errors.stop = 'The stop must be a price — or leave it blank (then no R).'; stop = null }
    else if (!onTick(facts.root, stop)) { errors.stop = `A stop is one order price: a multiple of ${TICK_SIZES[facts.root]}.`; stop = null }
    else if (direction === 'long' ? stop >= entryAvg : stop <= entryAvg) {
      errors.stop = direction === 'long' ? `For a long, the stop is below the average entry (${entryAvg}).` : `For a short, the stop is above the average entry (${entryAvg}).`
      stop = null
    } else if (Math.abs((exitAvg - entryAvg) / Math.abs(entryAvg - stop)) > LIMITS.maxAbsR) {
      errors.stop = `The stop is too close to the entry: the R would be beyond ±${LIMITS.maxAbsR}. Check the price.`
      stop = null
    }
  }
  let fees = null
  if (String(f.fees ?? '').trim() !== '') {
    fees = optionalNumber(f.fees)
    if (fees == null || fees < 0 || fees > LIMITS.maxFees) { errors.fees = 'Fees are a $ amount, 0 or more — or leave blank (P&L is then gross).'; fees = null }
  }
  let typedR = null
  if (String(f.resultR ?? '').trim() !== '') {
    if (String(f.stop ?? '').trim() !== '') errors.resultR = 'R is computed from the stop. Clear the stop to type an R instead.'
    else {
      typedR = optionalNumber(f.resultR)
      if (typedR == null || Math.abs(typedR) > LIMITS.maxAbsR) { errors.resultR = 'R is a number (e.g. 1.5 or -1) — or leave it blank.'; typedR = null }
      // the sign must match the trade's prices, and a 0-point trade is 0R (typedR.js — the manual form's rule too)
      else { const why = typedRAgainstPrices(typedR, entryAvg, exitAvg, direction); if (why) { errors.resultR = why; typedR = null } }
    }
  }
  if (f.ruleAdherence !== true && f.ruleAdherence !== false) errors.ruleAdherence = 'Did you follow your rules on this trade? Choose yes or no.'
  // SC-035: refused at the length it is stored at (normalizeTag keeps MAX_TAG_LEN) — never cut silently
  if (String(f.setupTag || '').trim().length > MAX_TAG_LEN) errors.setupTag = `Keep the setup to ${MAX_TAG_LEN} characters or fewer.`
  const notes = String(f.notes || '')
  if (notes.length > LIMITS.notes) errors.notes = `Keep notes under ${LIMITS.notes} characters.`
  const tags = String(f.tags || '').split(',').map((t) => t.trim()).filter(Boolean)
  if (tags.length > LIMITS.tags - IMPORT_TAGS.length || tags.some((t) => t.length > LIMITS.tag)) errors.tags = `Up to ${LIMITS.tags - IMPORT_TAGS.length} tags, each under ${LIMITS.tag} characters.`
  if (Object.keys(errors).length) return { ok: false, errors }
  return { ok: true, errors: {}, value: computeCsvConfirm(facts, { stop, fees, typedR, ruleAdherence: f.ruleAdherence === true, setupTag: normalizeTag(f.setupTag), notes: notes.trim(), tags }) }
}

// The figures that follow (whole cents; R to 0.01). Gross is the CSV's, never recomputed.
export function computeCsvConfirm(facts, v) {
  const sign = facts.direction === 'long' ? 1 : -1
  const points = Math.round((facts.exitAvg - facts.entryAvg) * sign * 1e6) / 1e6
  const riskPts = v.stop == null ? null : Math.round(Math.abs(facts.entryAvg - v.stop) * 1e6) / 1e6
  const rFromStop = riskPts ? roundAway(points / riskPts, 2) : null
  const resultR = rFromStop != null ? rFromStop : v.typedR
  const feesC = v.fees == null ? null : toCents(v.fees)
  const netC = feesC == null ? null : facts.grossCents - feesC
  return {
    ...v, fingerprint: facts.fingerprint, pointValue: facts.pointValue, points, riskPts,
    riskUsd: riskPts == null ? null : toCents(riskPts * facts.qty * facts.pointValue) / 100,
    grossPnl: facts.grossCents / 100, fees: feesC == null ? null : feesC / 100, netPnl: netC == null ? null : netC / 100,
    pnl: (netC == null ? facts.grossCents : netC) / 100, pnlBasis: netC == null ? 'gross' : 'net',
    resultR: resultR == null ? null : resultR, rBasis: rFromStop != null ? 'stop' : v.typedR != null ? 'entered' : null,
  }
}

// The fields a confirmation writes (everything else on the record is untouched). revision: the stored one + 1.
// distinctFrom: ids of manual trades the owner said are DIFFERENT trades (a look-alike resolved, kept with the record)
export function confirmPatch(c, revision, distinctFrom = []) {
  return {
    setupTag: c.setupTag,
    outcome: {
      resultR: c.resultR, pnl: c.pnl, pnlBasis: c.pnlBasis, ruleAdherence: c.ruleAdherence, notes: c.notes,
      tags: [...IMPORT_TAGS, ...c.tags.filter((t) => !IMPORT_TAGS.includes(t))], rSource: c.resultR == null ? null : 'manual',
    },
    outcomeRecorded: true,
    csvConfirm: {
      version: CSV_CONFIRM_VERSION, fingerprint: c.fingerprint, revision,
      stopPrice: c.stop, fees: c.fees, pointValue: c.pointValue, points: c.points, riskPts: c.riskPts, riskUsd: c.riskUsd,
      grossPnl: c.grossPnl, netPnl: c.netPnl, resultR: c.resultR, rBasis: c.rBasis, ruleAdherence: c.ruleAdherence,
      duplicateOf: null, distinctFrom: [...new Set((distinctFrom || []).map(String))].sort().slice(0, MAX_DISTINCT),
    },
  }
}

// Mark as the same trade as manual trade `manualId`: the outcome goes back to "none" (it is not a result of its own).
export function duplicatePatch(e, manualId, revision) {
  return {
    outcome: { resultR: null, pnl: null, ruleAdherence: null, notes: '', tags: [...IMPORT_TAGS], rSource: null },
    outcomeRecorded: false,
    csvConfirm: {
      version: CSV_CONFIRM_VERSION, fingerprint: e.csvSource.fingerprint, revision,
      stopPrice: null, fees: null, pointValue: null, points: null, riskPts: null, riskUsd: null,
      grossPnl: null, netPnl: null, resultR: null, rBasis: null, ruleAdherence: null,
      duplicateOf: String(manualId), distinctFrom: [],
    },
  }
}

export const nextRevision = (e) => {
  const r = e && e.csvConfirm && e.csvConfirm.revision
  return Number.isSafeInteger(r) && r > 0 ? r + 1 : 1
}

// The confirmation-related content of a record, as one stable string: a confirmation is written only if the stored
// record still holds what the form opened on (another tab, device or an older build's outcome form is never overwritten).
const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',')}}` : JSON.stringify(v === undefined ? null : v))
export function confirmFingerprint(e) {
  const c = e && e.csvConfirm ? { ...e.csvConfirm } : null
  if (c) delete c.confirmedAt // a server timestamp: not content
  return stable({ setupTag: e ? e.setupTag ?? null : null, outcome: e ? e.outcome ?? null : null, outcomeRecorded: e ? Boolean(e.outcomeRecorded) : false, csvConfirm: c })
}

// Manual trades that look like the same trade as this CSV trip (journal/csvConfirmState.js looksAlike: same root and
// direction, entries within 2 minutes or overlapping entry–exit spans). A warning the owner resolves; never merged.
export function manualMatchesOf(e, entries) {
  if (csvFacts(e).error) return []
  const s = tradeSpanOf(e)
  return (entries || []).filter((x) => x && x !== e && x.id !== e.id && x.source === 'manual-entry' && looksAlike(s, tradeSpanOf(x)))
}

// The look-alike manual trades the owner has not yet said are different trades.
export const unresolvedMatchesOf = (e, entries) => unresolvedLookAlikes(e, entries)

// The Journal's to-do: CSV trips by state; confirmed CSV trips that also look like a manual trade (left out of Insights
// until resolved); and "same trade" marks whose manual trade no longer exists (the trade would vanish from every view).
export function csvConfirmSummary(entries = []) {
  const out = { unconfirmed: [], confirmed: [], duplicate: [], edited: [], mismatch: [], doubleCounted: [], orphaned: [] }
  const ids = new Set((entries || []).filter(Boolean).map((x) => String(x.id)))
  for (const e of entries || []) {
    const s = csvConfirmState(e)
    if (!s) continue
    out[s].push(e)
    if (s === 'confirmed' && unresolvedMatchesOf(e, entries).length) out.doubleCounted.push(e)
    if (s === 'duplicate' && !ids.has(String(e.csvConfirm.duplicateOf))) out.orphaned.push(e)
  }
  out.toReview = out.unconfirmed.length + out.edited.length + out.mismatch.length + out.doubleCounted.length + out.orphaned.length
  return out
}
