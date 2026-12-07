// SESSION RECONCILIATION — one ES trade date: what the owner DECLARED, what the Journal RECORDS and what a Performance CSV
// SHOWS, side by side, with every gap named (Session Management & Risk Intelligence V1). PURE: no React, no network.
//
// Honesty rules:
//   * the Journal is never assumed to hold every trade — only a confirmed declaration says how many there were;
//   * each Journal record keeps its provenance: user-entered (manual trades, Log trade outcomes), broker-verified (a
//     round trip with a verified account), unverified (an unverified broker record or a CSV round trip in the Journal);
//   * money is compared only on the SAME basis: net with net, gross with gross. A Log trade outcome's P&L basis is not
//     recorded, so a day holding one is not compared on money;
//   * the CSV's losing-trade count is before fees: a minimum. A declaration below it is a conflict; at or above it is
//     consistent, never "matching";
//   * a manual trade belongs to the trade date of its ENTRY; the CSV counts a round trip on the trade date of its EXIT —
//     a trade held across the 18:00 ET roll can sit on different dates (noted, never adjusted).
// Nothing here changes a record, a count or a gate.

import { tradeDateOf, recordKind } from '../journal/journalView.js'
import { isUnverifiedBroker, strictNumber } from '../journal/calibration.js'
import { pnlBasisOf, toCents } from '../journal/manualTrade.js'
import { declarationStatus, csvUncertainty, csvCaution, csvEvidenceOf } from './declaration.js'
import { isConfirmedCsv, isDuplicateCsv, isCountableCsv } from '../journal/csvConfirmState.js'
import { outcomeSign } from '../journal/outcomeSign.js'

// provenance class of one Journal record (a CSV trip the owner confirmed is the owner's own statement over CSV prices)
export function provenanceOf(e) {
  const k = recordKind(e)
  if (k === 'csv' && isConfirmedCsv(e)) return 'user'
  if (k === 'csv' || isUnverifiedBroker(e)) return 'unverified'
  if (k === 'roundtrip' || (e && e.source === 'tradovate-fill')) return 'broker'
  return 'user' // manual trades, Log trade snapshots, legacy snapshots
}
export const PROVENANCE_TEXT = { user: 'entered or confirmed by you', broker: 'broker-verified', unverified: 'not verified (CSV or unverified broker)' }

// The money basis of a record's stored P&L: 'net' | 'gross' | null (not recorded — a Log trade outcome)
function moneyBasis(e) {
  const b = pnlBasisOf(e)
  if (b) return b
  if (recordKind(e) === 'roundtrip') return 'net' // the imported realized net (or as edited)
  // a CSV trip's basis is known only from its confirmation (outcome.pnlBasis, above): the CSV states GROSS, and an
  // outcome typed in an older build's outcome form has no basis — never assumed net (V1.1)
  return null
}

// The Journal's records for one trade date.
export function journalDayOf(entries, tradeDate) {
  // a CSV trip marked as the same trade as a manual trade is evidence, not a trade of its own: never counted twice
  const rows = (entries || []).filter((e) => e && !isDuplicateCsv(e) && tradeDateOf(e) === tradeDate)
  const out = {
    tradeDate, records: rows.length, withOutcome: 0, pending: 0, losses: 0, wins: 0, scratches: 0, unknownResult: 0,
    netCents: 0, netN: 0, grossOnly: 0, basisUnknown: 0, byProvenance: { user: 0, broker: 0, unverified: 0 }, lookAlike: 0, ids: rows.map((e) => e.id),
    // Log trade snapshots without a result (2026-11-13 acceptance HIGH-1): named when the Journal holds more records than declared
    snapshots: rows.filter((e) => ['snapshot', 'legacy'].includes(recordKind(e)) && !(e.outcomeRecorded && e.outcome)).length,
  }
  for (const e of rows) {
    // a confirmed CSV trip that still looks like a manual trade (same/different not answered): its result is not added
    // to the day's money a second time — it is counted as a record and listed for review (V1.1)
    if (recordKind(e) === 'csv' && isConfirmedCsv(e) && !isCountableCsv(e, entries)) { out.byProvenance.unverified++; out.lookAlike++; continue }
    out.byProvenance[provenanceOf(e)]++
    if (!(e.outcomeRecorded && e.outcome)) { out.pending++; continue }
    out.withOutcome++
    const pnl = strictNumber(e.outcome.pnl), r = strictNumber(e.outcome.resultR)
    const { sign } = outcomeSign({ pnl, r }) // SC-014: the one rule (recorded P&L, else R; 0 is neither)
    if (sign == null) out.unknownResult++
    else if (sign < 0) out.losses++
    else if (sign > 0) out.wins++
    else out.scratches++
    if (pnl == null) continue
    const basis = moneyBasis(e)
    if (basis === 'net') { out.netCents += toCents(pnl); out.netN++ } else if (basis === 'gross') out.grossOnly++
    else out.basisUnknown++
  }
  // the day's net is known only when EVERY graded record has a net P&L
  out.netComplete = out.withOutcome > 0 && out.netN === out.withOutcome && out.lookAlike === 0
  if (!out.netN) out.netCents = null
  return out
}

// Discrepancies between a declaration and the evidence. Each: { key, kind, text }
//   kind: 'conflict' (the evidence contradicts the declaration) | 'missing' (the Journal lacks something declared) |
//         'unverified' (evidence that cannot be compared or trusted as is) | 'consistent' (checked, no contradiction)
export function sessionDiscrepancies({ declaration, csv = null, journal }) {
  const out = []
  const add = (key, kind, text) => out.push({ key, kind, text })
  const d = declaration
  if (!d) return out
  const j = journal || { records: 0, withOutcome: 0, pending: 0, losses: 0, netCents: null, netComplete: false, byProvenance: {} }
  // --- the Journal ---------------------------------------------------------------------------------------------------
  if (j.records < d.trades) add('journal-trades', 'missing', `${d.trades - j.records} of your ${d.trades} declared trade${d.trades === 1 ? '' : 's'} ${d.trades - j.records === 1 ? 'is' : 'are'} not in the Journal.`)
  else if (j.records > d.trades) add('journal-trades', 'conflict', `The Journal holds ${j.records} record${j.records === 1 ? '' : 's'} for this trade date — more than the ${d.trades} you declared (a duplicate, or a trade left out of the declaration).${j.snapshots ? ` ${j.snapshots} of them ${j.snapshots === 1 ? 'is a Log trade snapshot' : 'are Log trade snapshots'} without a result: if a snapshot and a CSV trade are the same trade, delete the snapshot in Journal › Entries (or record its result there).` : ''}`)
  else if (d.trades > 0) add('journal-trades', 'consistent', `The Journal holds all ${d.trades} declared trade${d.trades === 1 ? '' : 's'}.`)
  if (j.pending) add('journal-pending', 'missing', `${j.pending} Journal record${j.pending === 1 ? ' has' : 's have'} no outcome yet.`)
  if (j.losses > d.losses) add('journal-losses', 'conflict', `The Journal shows ${j.losses} losing trade${j.losses === 1 ? '' : 's'} — more than the ${d.losses} you declared.`)
  if (d.netCents != null && j.records === d.trades && j.netComplete && j.pending === 0) {
    if (j.netCents !== d.netCents) add('journal-net', 'conflict', `The Journal's net P&L (${money(j.netCents)}) differs from your declared net (${money(d.netCents)}).`)
    else add('journal-net', 'consistent', 'The Journal\'s net P&L matches your declared net.')
  } else if (d.netCents != null && j.lookAlike) {
    add('journal-net', 'unverified', 'Net P&L not compared: a CSV trade is waiting for your same-trade answer in the Journal.')
  } else if (d.netCents != null && j.withOutcome && !j.netComplete) {
    add('journal-net', 'unverified', 'Net P&L not compared: some Journal outcomes are gross-only or their basis is not recorded.')
  }
  if (j.lookAlike) add('journal-lookalike', 'unverified', `${j.lookAlike} confirmed CSV trade${j.lookAlike === 1 ? ' looks' : 's look'} like a trade you entered by hand — say in the Journal whether ${j.lookAlike === 1 ? 'it is' : 'they are'} the same trade; ${j.lookAlike === 1 ? 'its' : 'their'} result is not counted until then.`)
  if (j.byProvenance && j.byProvenance.unverified) add('journal-unverified', 'unverified', `${j.byProvenance.unverified} Journal record${j.byProvenance.unverified === 1 ? ' is' : 's are'} not verified (CSV or unverified broker).`)
  // --- the CSV evidence ----------------------------------------------------------------------------------------------
  if (csv) {
    const why = csvUncertainty(csv)
    if (why) add('csv', 'unverified', `CSV not compared: ${why === 'provisional' ? 'it holds provisional round trips' : 'it covers more than one account'}.`)
    else {
      if (csvCaution(csv)) add('csv-unproven', 'unverified', `The CSV alone cannot prove ${csv.unproven === csv.trades ? 'its' : `${csv.unproven} of its`} round trips complete (a position open before the export, or a runner open at download, does not show) — its figures may not be the whole day.${csv.ownerConfirmed ? ` You confirmed you were flat at the export boundaries for ${csv.ownerConfirmed} of them (your confirmation — not proof from the files).` : ''}`)
      if (csv.trades !== d.trades) add('csv-trades', 'conflict', `The CSV shows ${csv.trades} round trip${csv.trades === 1 ? '' : 's'}; you declared ${d.trades}.`)
      else add('csv-trades', 'consistent', 'The CSV shows the same number of round trips.')
      if (csv.losersMin != null) {
        if (d.losses < csv.losersMin) add('csv-losses', 'conflict', `The CSV proves at least ${csv.losersMin} losing trade${csv.losersMin === 1 ? '' : 's'} before fees; you declared ${d.losses}.`)
        else add('csv-losses', 'consistent', `Consistent with the CSV's minimum of ${csv.losersMin} losing trade${csv.losersMin === 1 ? '' : 's'} before fees (fees can turn a small winner into a loser).`)
      }
      if (csv.grossCents != null && d.grossCents != null) {
        if (csv.grossCents !== d.grossCents) add('csv-gross', 'conflict', `The CSV's gross P&L (${money(csv.grossCents)}) differs from your declared gross (${money(d.grossCents)}).`)
        else add('csv-gross', 'consistent', 'Your gross P&L matches the CSV.')
      } else if (csv.grossCents != null && d.netCents != null && d.grossCents == null) {
        add('csv-gross', 'unverified', 'The CSV P&L is gross (before fees); your declared P&L is net — not compared.')
      }
    }
  }
  return out
}
const money = (c) => (c == null ? '—' : (c < 0 ? '−$' : '$') + (Math.abs(c) / 100).toFixed(2))

// TODAY only: the declaration against the live Session Check counts (the loss-limit check's own inputs). Shown, never
// applied — a declaration never changes those counts (review decision 2026-10-27, rule 7). live: { trades, losses } as
// the discipline state reads them (null = not entered). -> a discrepancy item | null
export function liveCountsDiscrepancy(declaration, live) {
  if (!declaration || !live) return null
  const t = live.trades, l = live.losses
  // V1.3: the declaration is the record of the session; counts never entered in the Session Check are noted (the
  // loss-limit check simply stayed incomplete) — not shown as something the declaration needs fixed
  if (t == null || l == null) return { key: 'live-counts', kind: 'unverified', text: `Your Session Check counts were not entered for this trade date (the loss-limit check stayed incomplete) — this declaration is the record. To complete the check too, enter ${declaration.trades} trade${declaration.trades === 1 ? '' : 's'} and ${declaration.losses} losing in Step 4.` }
  if (t !== declaration.trades || l !== declaration.losses) return { key: 'live-counts', kind: 'conflict', text: `Your Session Check counts (${t} trade${t === 1 ? '' : 's'}, ${l} losing) differ from this declaration (${declaration.trades}, ${declaration.losses}). The check uses the Session Check counts — correct them in Step 4 if the declaration is right.` }
  return { key: 'live-counts', kind: 'consistent', text: 'Your Session Check counts match this declaration.' }
}

// What the session needs, as one status for the chips and lists:
//   'not-declared' — no confirmed declaration (the Journal is NOT assumed complete)
//   'reopened'     — a declaration was reopened for correction (not complete)
//   'attention'    — declared complete, with a conflict or something missing
//   'complete'     — declared complete, nothing contradicts it (unverified notes may remain)
export function sessionStatus({ session, journal, csv, live = null }) {
  const st = declarationStatus(session)
  if (st !== 'complete') return { status: st, discrepancies: [], conflicts: 0, missing: 0, unverified: 0 }
  const lc = live ? liveCountsDiscrepancy(session.declaration, live) : null
  const discrepancies = [...(lc ? [lc] : []), ...sessionDiscrepancies({ declaration: session.declaration, csv, journal })]
  const count = (k) => discrepancies.filter((x) => x.kind === k).length
  const conflicts = count('conflict'), missing = count('missing')
  return { status: conflicts || missing ? 'attention' : 'complete', discrepancies, conflicts, missing, unverified: count('unverified') }
}
export const STATUS_TEXT = {
  'not-declared': 'Not declared',
  reopened: 'Reopened — not complete',
  attention: 'Declared — needs attention',
  complete: 'Declared complete',
}

// Every trade date with something to reconcile, newest first: a Journal record, a stored session, or a CSV day.
export function sessionDates({ entries = [], sessions = {}, csvDays = null, from = null, to = null } = {}) {
  const set = new Set()
  for (const e of entries || []) { const d = e && tradeDateOf(e); if (d) set.add(d) }
  for (const d of Object.keys(sessions || {})) set.add(d)
  for (const d of Object.keys(csvDays || {})) set.add(d)
  return [...set].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && (!from || d >= from) && (!to || d <= to)).sort().reverse()
}

// One row per trade date for the Journal's Sessions list. sessions: { [tradeDate]: sessionDoc }
export function sessionRows({ entries = [], sessions = {}, csvDays = null, from = null, to = null, limit = 30 } = {}) {
  return sessionDates({ entries, sessions, csvDays, from, to }).slice(0, limit).map((date) => {
    const journal = journalDayOf(entries, date)
    const session = sessions[date] || null
    // the CSV evidence stored with the confirmation wins; else this device's current CSV day (labBridge), as evidence
    const liveCsv = csvDays && csvDays[date] ? csvEvidenceOf(csvDays[date]) : null
    const csv = (session && session.csvEvidence) || liveCsv
    return { date, session, journal, csv, liveCsv, ...sessionStatus({ session, journal, csv }) }
  })
}
