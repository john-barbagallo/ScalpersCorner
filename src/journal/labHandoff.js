// LAB -> JOURNAL HANDOFF (V1.3, owner decision D1, 2026-10-31). PURE — no React, no network, no storage.
//
// What the owner already typed in the Trade Review Lab for a round trip — the planned stop, the rules answer, the
// idea's setup, and the day's fee when that fee can only belong to this one trip — is OFFERED in the Journal's CSV
// confirmation, labelled "from your Lab note". It is a prefill: nothing is saved until the owner confirms, and every
// value can be changed first. The CSV facts are untouched, and a trip that is already confirmed (or marked as the
// same trade as a manual one) is never prefilled — a stored confirmation is never overwritten from here.
//
// Coverage checks (all must hold, else nothing is offered for that trip):
//   * the Journal record is a CSV round trip whose importedTripKey is the Lab trip's key (the key itself names the
//     account label and the first / last fills);
//   * the record's account label is the Lab trip's account label;
//   * the record's ES trade date (exit, 18:00 ET roll) is the Lab trip's trading day;
//   * a stop is offered only when the confirmation rules accept it for this trade (losing side, on the tick grid, R in
//     range); a fee only when the Lab day holds exactly ONE settled round trip across every account (a day fee is
//     never split across trades — ideaMetrics.js / fifo.js), and that fee was typed by the owner.
// The rules answer is never filled in: the owner answers it in the Journal for every trade. A Lab note's explicit yes / no
// is shown beside the question as a labelled hint (`hint.ruleAdherence`) — never from an unanswered note.

import { validateCsvConfirm } from './csvConfirm.js'
import { csvConfirmState, isCsvSource } from './csvConfirmState.js'
import { MAX_TAG_LEN } from '../shadow/schema.js' // SC-035: a setup is prefilled only at a length that is kept
import { etSessionDayKey } from '../account/tradeCount.js'

export const LAB_SOURCE_TEXT = 'from your Lab note'

// the ES trade date of a CSV record (the exit, like the Lab's trading day), or null
export function csvTradeDateOf(e) {
  const stored = e && e.csvSource && e.csvSource.tradingDay
  if (typeof stored === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(stored)) return stored // the Lab's own trading day, written at sync
  const ts = (e && e.roundTrip && e.roundTrip.exitTs) || (e && e.ts)
  const t = Date.parse(ts || '')
  return Number.isFinite(t) ? etSessionDayKey(new Date(t)) : null
}

// notes: { [tripKey]: { account, day, stop|null, rules: true|false|null, setup|null, feesCents|null } } (labBridge)
// -> { form: { stop?, fees?, setupTag? }, sources: { field: 'lab' }, hint: { ruleAdherence? }, skipped: [reason] } or null
export function labPrefillFor(entry, notes) {
  if (!entry || !notes || !isCsvSource(entry) || csvConfirmState(entry) !== 'unconfirmed') return null
  const n = notes[entry.importedTripKey]
  if (!n) return null
  if (n.account !== entry.accountLabel || n.day !== csvTradeDateOf(entry)) return { form: {}, sources: {}, hint: {}, skipped: ['account or trade date differs'] }
  const form = {}, sources = {}, hint = {}, skipped = []
  if (n.stop != null && Number.isFinite(n.stop)) {
    const v = validateCsvConfirm(entry, { stop: String(n.stop), ruleAdherence: true })
    if (v.errors && v.errors.stop) skipped.push(`stop ${n.stop}: ${v.errors.stop}`)
    else { form.stop = String(n.stop); sources.stop = 'lab' }
  }
  if (n.rules === true || n.rules === false) hint.ruleAdherence = n.rules
  if (typeof n.setup === 'string' && n.setup.trim() && n.setup.trim().length <= MAX_TAG_LEN) { form.setupTag = n.setup.trim(); sources.setupTag = 'lab' }
  if (Number.isSafeInteger(n.feesCents) && n.feesCents >= 0) { form.fees = (n.feesCents / 100).toFixed(2); sources.fees = 'lab' }
  return { form, sources, hint, skipped }
}
