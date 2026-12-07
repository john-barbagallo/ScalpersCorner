// CLOUD HISTORY — what the Firestore rules accept, checked HERE before anything is sent (audit SC-010). PURE.
// The numbers are the rules' own (firestore.rules: headShapeOk, imports, records); integrity.emulator.js compares them.
import { CLOUD } from './config.js'

export const LIMITS = Object.freeze({
  RECORD_JSON: CLOUD.RECORD_JSON_MAX, RECORD_KEY: 400, RECORD_KIND: 80, RECORD_ID: 1400,
  ACCOUNT_LABEL: 80, CHUNKS: CLOUD.MAX_CHUNKS, IMPORTS: CLOUD.MAX_IMPORTS, RECORDS: CLOUD.MAX_RECORDS,
  SHAPE_JSON: 20_000, ORPHAN_JSON: 200_000, CHECKPOINT_JSON: 200_000, DEVICE: 40,
  NEW_FILES: 3, // new imported files per head revision of a complete copy
})
const n = (x) => x.toLocaleString('en-US')
// the item, as the trader knows it
const NAMES = {
  'decisions.tripNotes': 'the trade note', 'decisions.ideas': 'the trade idea', 'external.dayFeesCents': 'the day fee',
  reportedTrades: 'the saved report', platformSummaries: 'the saved summary', brokerSummaries: 'the saved summary', feeRates: 'the fee rate',
  'x.boundary': 'the export-boundary answer',
}
const short = (s) => (s.length > 60 ? `${s.slice(0, 60)}…` : s)
export function itemName(r) {
  let file = null
  try { const v = JSON.parse(r.json); file = v && typeof v.fileName === 'string' ? v.fileName : null } catch { /* no name inside */ }
  return `${NAMES[r.kind] || `the item “${r.kind}”`} ${short(file || String(r.key))}`
}
export const recordIdLength = (r) => r.kind.length + 1 + encodeURIComponent(r.key).length

export function recordProblem(r) {
  const is = (what, have, max) => ({ id: `${r.kind}~${r.key}`, text: `${itemName(r)} is too ${what ? 'long' : 'large'} for the cloud copy: ${what}${n(have)} characters, at most ${n(max)}` })
  if (r.json.length > LIMITS.RECORD_JSON) return is('', r.json.length, LIMITS.RECORD_JSON)
  if (r.key.length > LIMITS.RECORD_KEY) return is('its key is ', r.key.length, LIMITS.RECORD_KEY)
  if (r.kind.length > LIMITS.RECORD_KIND) return is('its kind is ', r.kind.length, LIMITS.RECORD_KIND)
  if (recordIdLength(r) > LIMITS.RECORD_ID) return is('its key, as it is sent, is ', recordIdLength(r), LIMITS.RECORD_ID)
  return null
}
export class LimitError extends Error { constructor(text) { super(text); this.code = 'too-large' } }

// decomposed history (codec.decompose) + extras -> [{ id, text }] (empty = everything fits)
export function sizeProblems(d, extras = []) {
  const out = [], add = (id, text) => out.push({ id, text })
  for (const r of [...d.records, ...extras]) { const p = recordProblem(r); if (p) out.push(p) }
  for (const e of d.evidence) {
    if (e.accountLabel.length > LIMITS.ACCOUNT_LABEL) add(e.id, `the account name “${short(e.accountLabel)}” is too long for the cloud copy: ${n(e.accountLabel.length)} characters, at most ${n(LIMITS.ACCOUNT_LABEL)}`)
    if (!e.accountLabel.length) add(e.id, 'an imported file has no account name')
    if (e.chunkCount > LIMITS.CHUNKS) add(e.id, `an imported file of ${n(e.bytes)} characters is too large for the cloud copy`)
  }
  const head = (what, have, max) => { if (have > max) add('head', `${what} is too large for the cloud copy: ${n(have)}, at most ${n(max)}`) }
  head('the number of imported files', d.evidence.length, LIMITS.IMPORTS)
  head('the number of notes, fees and settings', d.records.length + extras.length, LIMITS.RECORDS)
  head('the history’s section list', JSON.stringify(d.head.shape || {}).length, LIMITS.SHAPE_JSON)
  head('the history’s list of unclaimed row differences', JSON.stringify(d.head.orphanConflicts || []).length, LIMITS.ORPHAN_JSON)
  head('the history’s checkpoint', JSON.stringify(d.head.checkpoint || {}).length, LIMITS.CHECKPOINT_JSON)
  return out
}
// one sentence for the trader, or null
export function sizeError(d, extras = []) {
  const p = sizeProblems(d, extras)
  if (!p.length) return null
  return p.length === 1 ? p[0].text : `${p[0].text} (and ${n(p.length - 1)} more ${p.length === 2 ? 'item' : 'items'})`
}
