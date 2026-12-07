// CSV TRADE CONFIRMATION — the STATE of a CSV round trip in the Journal (V1.1 CSV Trade Confirmation & Unified
// Analytics). PURE, NO IMPORTS: calibration.js uses it, and calibration.js is in the Trade Review Lab's import graph
// (pinned by src/test/review-privacy.test.js).
//
// A CSV round trip (source 'tradovate-csv' or 'ninjatrader-csv') holds only what its CSV states: prices, size, times and the
// GROSS P&L. It counts in Insights only once the owner CONFIRMS it in the Journal (journal/csvConfirm.js): the owner adds
// the stop (for R), the fees (for net), the rules answer and the setup — the CSV's own figures are never retyped and
// never changed. Every other state FAILS CLOSED (kept out of Insights, listed and counted):
//   'unconfirmed'  — synced from the CSV, not confirmed yet
//   'confirmed'    — confirmed by the owner, and the stored outcome is still exactly the one the confirmation computed
//   'duplicate'    — the owner marked it as the same trade as a manual trade (the manual trade is the record)
//   'edited'       — an outcome exists but not from a confirmation (an older build's outcome form), or it no longer
//                    matches the confirmation: re-confirm to count it
//   'mismatch'     — the confirmation names another CSV reading of the trade (fingerprint) or an unknown version
// The account stays a LABEL the owner typed — never broker-verified — and every view says so.

import { rootOfInstrument } from '../instruments/registry.js'
import { isCsvSourceValue } from './csvSources.js'
export const CSV_SOURCE = 'tradovate-csv'
export const CSV_CONFIRM_VERSION = 1

// any CSV-sourced round trip (Tradovate, or — once validated and the rules accept it — NinjaTrader Executions)
export const isCsvSource = (e) => !!e && isCsvSourceValue(e.source)

const cents = (x) => (typeof x === 'number' && Number.isFinite(x) ? Math.round(x * 100) : null)
const sameNum = (a, b) => (a == null && b == null) || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-9)

export function csvConfirmState(e) {
  if (!isCsvSource(e)) return null
  const c = e.csvConfirm
  if (c == null) return e.outcomeRecorded ? 'edited' : 'unconfirmed'
  const fp = e.csvSource && e.csvSource.fingerprint
  if (typeof c !== 'object' || c.version !== CSV_CONFIRM_VERSION || !fp || c.fingerprint !== fp) return 'mismatch'
  if (typeof c.duplicateOf === 'string' && c.duplicateOf) return 'duplicate'
  const o = e.outcome || {}
  if (!e.outcomeRecorded || (c.ruleAdherence !== true && c.ruleAdherence !== false)) return 'edited'
  // the stored outcome must be exactly what the confirmation computed (money in cents, R to the stored value)
  const want = c.netPnl != null ? c.netPnl : c.grossPnl
  if (cents(o.pnl) == null || cents(o.pnl) !== cents(want)) return 'edited'
  if (o.pnlBasis !== (c.netPnl != null ? 'net' : 'gross')) return 'edited'
  if (!sameNum(typeof o.resultR === 'number' ? o.resultR : o.resultR == null ? null : NaN, c.resultR == null ? null : c.resultR)) return 'edited'
  if (o.ruleAdherence !== c.ruleAdherence) return 'edited'
  // the confirmation's own money must be the CSV's gross and gross − fees (fin review L5: never trust stored figures)
  const rt = e.roundTrip || {}
  if (cents(c.grossPnl) == null || cents(c.grossPnl) !== cents(typeof rt.grossPnl === 'number' ? rt.grossPnl : NaN)) return 'mismatch'
  if ((c.fees == null) !== (c.netPnl == null)) return 'mismatch'
  if (c.fees != null && (cents(c.fees) == null || cents(c.fees) < 0 || cents(c.netPnl) !== cents(c.grossPnl) - cents(c.fees))) return 'mismatch'
  return 'confirmed'
}

// LOOK-ALIKES (fin review M2): a CSV trip and a MANUAL trade of the same root and direction whose entries are within
// LOOKALIKE_MS, or whose entry–exit spans overlap, may be one trade. A warning only — never merged. Pure (no imports).
export const LOOKALIKE_MS = 2 * 60 * 1000
const rootOfInst = (s) => rootOfInstrument(s)
const ms = (x) => { const t = Date.parse(x || ''); return Number.isFinite(t) ? t : null }
// a record as { root, direction, entryMs, exitMs } (CSV trip or manual trade), or null
export function tradeSpanOf(e) {
  if (!e) return null
  if (isCsvSource(e)) { const rt = e.roundTrip || {}; return { root: rootOfInst(e.instrument), direction: e.direction, entryMs: ms(rt.entryTs), exitMs: ms(rt.exitTs || e.ts) } }
  if (e.source === 'manual-entry') { const m = e.manual || {}; return { root: e.instrumentRoot || rootOfInst(e.instrument), direction: e.direction, entryMs: ms(m.entryTs), exitMs: ms(m.exitTs || e.ts) } }
  return null
}
export function looksAlike(a, b) {
  if (!a || !b || !a.root || a.root !== b.root || !a.direction || a.direction !== b.direction || a.entryMs == null || b.entryMs == null) return false
  if (Math.abs(a.entryMs - b.entryMs) <= LOOKALIKE_MS) return true
  const ax = a.exitMs ?? a.entryMs, bx = b.exitMs ?? b.entryMs
  return a.entryMs <= bx && b.entryMs <= ax // the spans overlap
}
// the manual trades a CSV trip looks like, minus those the owner said are different trades (csvConfirm.distinctFrom)
export function unresolvedLookAlikes(e, entries = []) {
  const s = tradeSpanOf(e)
  const told = new Set(e && e.csvConfirm && Array.isArray(e.csvConfirm.distinctFrom) ? e.csvConfirm.distinctFrom.map(String) : [])
  return (entries || []).filter((x) => x && x !== e && x.source === 'manual-entry' && !told.has(String(x.id)) && looksAlike(s, tradeSpanOf(x)))
}

export const isConfirmedCsv = (e) => csvConfirmState(e) === 'confirmed'
// COUNTABLE in Insights: confirmed AND not a possible double count of a manual trade (fin review M1 — fail closed until the
// owner says "same trade" or "different trades")
export const isCountableCsv = (e, entries = []) => isConfirmedCsv(e) && unresolvedLookAlikes(e, entries).length === 0
// a CSV trip the owner marked as the same trade as a manual trade: deliberate evidence, not a trade of its own
export const isDuplicateCsv = (e) => csvConfirmState(e) === 'duplicate'
// the CSV trips still waiting for the owner (left out of Insights and counted): every state except duplicate, a
// confirmed one only while it may double count a manual trade, and a duplicate whose manual trade is no longer in the
// Journal (it then stands for no counted trade at all — release review sec M3)
export const csvAwaiting = (list = [], entries = []) => (list || []).filter((e) => {
  const s = csvConfirmState(e)
  if (s === 'duplicate') return (entries || []).length > 0 && !(entries || []).some((x) => x && x.id === e.csvConfirm.duplicateOf)
  return s && (s !== 'confirmed' || !isCountableCsv(e, entries))
})

export const CSV_STATE_LABEL = {
  unconfirmed: 'CSV · not enriched',
  confirmed: 'CSV · confirmed by you',
  duplicate: 'CSV · duplicate of a manual trade',
  edited: 'CSV · changed outside the confirmation',
  mismatch: 'CSV · confirmation does not match',
}
export const CSV_STATE_HELP = {
  unconfirmed: 'Added from your imported CSV (Tradovate Performance or NinjaTrader Executions). Its execution figures count in Insights › Execution while its CSV history is open in the Lab on this device; enrich it (stop, fees, rules) to count it in the Discipline figures too — nothing to retype.',
  confirmed: 'Prices, size and gross P&L from your imported CSV; stop, fees and rules answer from you. Counted in the Discipline figures. The account is a label you typed, not broker-verified.',
  duplicate: 'You marked this CSV round trip as the same trade as a manual trade. The manual trade is the record; this one is kept as CSV evidence and left out of Insights.',
  edited: 'This CSV round trip has an outcome that did not come from a confirmation (or no longer matches it), e.g. from an older version of the cockpit. Left out of Insights until you confirm it again.',
  mismatch: 'The stored confirmation does not belong to this reading of the CSV trade. Left out of Insights until you confirm it again.',
}

// the planned risk ($, positive) a record states: a manual trade's stop or a confirmed CSV trip's stop; else null
export function plannedRiskUsdOf(e) {
  if (!e) return null
  if (e.source === 'manual-entry') return e.manual && typeof e.manual.riskUsd === 'number' && e.manual.riskUsd > 0 ? e.manual.riskUsd : null
  if (isConfirmedCsv(e)) return typeof e.csvConfirm.riskUsd === 'number' && e.csvConfirm.riskUsd > 0 ? e.csvConfirm.riskUsd : null
  return null
}
// a record whose "followed your rules?" answer was REQUIRED (a manual trade, a confirmed CSV trip) — not a form default
export const hasRequiredAdherence = (e) => !!e && (e.source === 'manual-entry' || isConfirmedCsv(e))
