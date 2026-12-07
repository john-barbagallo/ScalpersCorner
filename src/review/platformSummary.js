// NinjaTrader Performance SUMMARY — saved as AGGREGATE EVIDENCE, never as trades. PURE (no React, no storage, no network).
//
// A Performance Summary (ntSummary.js) states totals for a period: trade counts, gross profit / loss, commission, fees,
// net profit and other statistics. It has no trade times, instruments, fills or execution ids, so it can never become a
// trade, a lot, a round trip, a Journal record or a session count. What this module adds is a SEPARATE record type the
// trader may keep in the trading history beside the trades:
//
//   state.platformSummaries = [{
//     id            'ps-' + 12 hex (digest of account + file fingerprint): one record per account and file
//     platform      'ninjatrader'           reportType 'performance-summary' (SUMMARY_REPORT_ID)
//     account       the account the TRADER chose and confirmed (the file names none) — never read from the file
//     fileName      as chosen;  fileSha256  the exact bytes' fingerprint;  sourceText  the file verbatim
//     dateOrder     'mdy' | 'dmy' — how the file's dates are read (decided by the file when it can be, else by the trader)
//     period        { start, end } local wall-clock 'YYYY-MM-DDTHH:MM' in the platform's display zone (the file states no
//                   zone; the time is never converted), plus startText / endText exactly as written
//     trades        { total, winners, losers, even }              as reported ("All trades" column)
//     money         { netCents, grossProfitCents, grossLossCents, commissionCents, totalFeesCents }   as reported
//     feeTreatment  how the file's own figures relate (ntSummary.feeTreatment) — never a guess about the platform
//     metrics       [[label, allTrades, longTrades, shortTrades]] every statistic row, text exactly as written
//     savedAt       ISO time the trader saved it
//   }]
//
// Integrity: every figure is DERIVED from sourceText (readNinjaTraderSummary). A stored record is accepted only when
// re-reading its own sourceText reproduces it exactly (summaryRecordError) — an edited figure, file or fingerprint is
// refused, so a backup can never carry a figure its file does not state.
//
// Duplicates and overlap (admitSummary): per ACCOUNT, by fingerprint and by period.
//   the same file again, same account         'duplicate'        nothing saved
//   the same file under another account       'other-account'    held: one report cannot belong to two accounts
//   same period, same figures (re-exported)   'duplicate'        nothing saved
//   same period, different figures            'conflict'         held: reconcile (remove one) first
//   a period overlapping a saved report's     'overlap'          held: never added together blindly
//   otherwise                                 'new'
// Reports of DIFFERENT accounts never interact and are never combined (accountTotals is per account).
//
// Fees: the figures are kept as the file states them. Nothing is subtracted or added; a commission listed beside a net
// that already equals gross profit + gross loss stays "unclear" and is shown as such (SUMMARY_FEE_TEXT).

import { readNinjaTraderSummary, SUMMARY_REPORT_ID } from '../import/ntSummary.js'
import { parseCsv } from './csv.js'
import { sha256Hex } from './sha256.js'

export const MAX_PLATFORM_SUMMARIES = 200
export const MAX_SUMMARY_TEXT = 20_000
const MAX_LABEL = 80
const MAX_FILE_NAME = 300
const ID_RE = /^ps-[0-9a-f]{12}$/
const HEX64 = /^[0-9a-f]{64}$/
const STAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/
export const DATE_ORDERS = Object.freeze(['mdy', 'dmy'])
// a report whose own figures do not add up, or cannot be read, is not kept as evidence
export const SAVEABLE_FEE_TREATMENTS = Object.freeze(['none-listed', 'deducted', 'unclear'])

const cell = (v) => String(v ?? '').trim()
// control and bidirectional-override characters could disguise what a name or file shows (security review L5); '|'
// separates account and ids in the history file
const UNSAFE_TEXT = /[|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/
const UNSAFE_FILE = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/

// ---- period ---------------------------------------------------------------------------------------------------
// NinjaTrader writes the period as "Start date" "3/2/2026" + "Start time" "9:30 AM" (its display culture decides the
// date order and the clock). -> { y, a, b } | null  (a / b = the first two date parts, order not yet known)
function dateParts(text) {
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(cell(text))
  return m ? { a: Number(m[1]), b: Number(m[2]), y: Number(m[3]) } : null
}
// "9:30 AM" | "09:30" | "21:30" | "9:30:00 PM" -> minutes after midnight | null
function timeMinutes(text) {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?$/.exec(cell(text))
  if (!m) return null
  let h = Number(m[1]); const min = Number(m[2])
  if (min > 59 || (m[3] != null && Number(m[3]) > 59)) return null
  if (m[4]) { if (h < 1 || h > 12) return null; h = (h % 12) + (/^[Pp]/.test(m[4]) ? 12 : 0) } else if (h > 23) return null
  return h * 60 + min
}
const daysIn = (y, mo) => new Date(Date.UTC(y, mo, 0)).getUTCDate()
const pad = (n) => String(n).padStart(2, '0')
function stampOf(dp, order, minutes) {
  if (!dp) return null
  const [mo, d] = order === 'mdy' ? [dp.a, dp.b] : [dp.b, dp.a]
  if (mo < 1 || mo > 12 || d < 1 || d > daysIn(dp.y, mo)) return null
  const mins = minutes == null ? 0 : minutes
  return `${dp.y}-${pad(mo)}-${pad(d)}T${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`
}

// The report's period under each possible date order.
// -> { ok: true, orders: ['mdy'] | ['dmy'] | ['mdy','dmy'], byOrder: { mdy?: {start,end}, dmy?: {start,end} },
//      startText, endText, timesStated }
//  | { ok: false, reason }
// An order is possible only when BOTH dates are valid under it and start <= end. A file whose dates fit both orders
// (e.g. 03/04/2026) is ambiguous: the trader says which; it is never guessed.
export function readPeriod(raw) {
  const rows = rowMap(raw.records)
  const col = raw.col
  const get = (label) => (rows.has(label) ? cell(rows.get(label)[col]) : '')
  const sd = get('Start date'), st = get('Start time'), ed = get('End date'), et = get('End time')
  if (!sd || !ed) return { ok: false, reason: 'the report does not state its start and end dates' }
  const sp = dateParts(sd), ep = dateParts(ed)
  if (!sp || !ep) return { ok: false, reason: 'the report’s dates cannot be read' }
  const sm = st ? timeMinutes(st) : null, em = et ? timeMinutes(et) : null
  if ((st && sm == null) || (et && em == null)) return { ok: false, reason: 'the report’s times cannot be read' }
  // without an end time the whole end day is covered
  const byOrder = {}
  for (const o of DATE_ORDERS) {
    const start = stampOf(sp, o, sm)
    const end = stampOf(ep, o, em == null ? 23 * 60 + 59 : em)
    if (start && end && start <= end) byOrder[o] = { start, end }
  }
  const orders = DATE_ORDERS.filter((o) => byOrder[o])
  if (!orders.length) return { ok: false, reason: 'the report’s start is after its end, or a date does not exist' }
  return { ok: true, orders, byOrder, startText: [sd, st].filter(Boolean).join(' '), endText: [ed, et].filter(Boolean).join(' '), timesStated: Boolean(st && et) }
}

function rowMap(records) {
  const m = new Map()
  for (const r of records.slice(1)) { const k = cell(r.fields[0]); if (k && !m.has(k)) m.set(k, r.fields) }
  return m
}
function rawGrid(text) {
  const csv = parseCsv(text)
  if (csv.error || !csv.records.length) return null
  const head = csv.records[0].fields.map(cell)
  return { records: csv.records, head, col: head.indexOf('All trades') }
}
// every statistic row, verbatim: [label, all, long, short] (a column the file does not have is '')
function metricsOf(raw) {
  const ix = ['All trades', 'Long trades', 'Short trades'].map((c) => raw.head.indexOf(c))
  const out = []
  for (const r of raw.records.slice(1)) {
    const label = cell(r.fields[0])
    if (!label) continue
    out.push([label, ...ix.map((i) => (i < 0 ? '' : cell(r.fields[i])))])
  }
  return out
}

export const summaryId = (account, fileSha256) => 'ps-' + sha256Hex(`${account}\u0000${fileSha256}`).slice(0, 12)

// ---- read a file for saving -----------------------------------------------------------------------------------
// text -> { ok: true, draft } | { ok: false, reason }
// draft: everything the record holds except the trader's choices (account, date order when ambiguous) and savedAt.
// A report that does not add up, or whose period cannot be read, can be previewed (ntSummary) but not saved.
export function readSummaryForSave(text) {
  if (typeof text !== 'string' || text.length > MAX_SUMMARY_TEXT) return { ok: false, reason: 'the file is too large to be a Performance summary' }
  const summary = readNinjaTraderSummary(text)
  if (!summary) return { ok: false, reason: 'this is not a NinjaTrader Performance summary' }
  const raw = rawGrid(text)
  const period = readPeriod(raw)
  if (!period.ok) return { ok: false, reason: period.reason, summary }
  const { trades, money } = summary
  if (trades.total == null || !trades.consistent) return { ok: false, reason: 'its trade counts do not add up (winning + losing + even must equal the total)', summary }
  if (!SAVEABLE_FEE_TREATMENTS.includes(summary.feeTreatment)) {
    return { ok: false, reason: summary.feeTreatment === 'inconsistent' ? 'its profit figures do not add up (net profit is neither gross profit + gross loss nor that less the listed costs)' : 'a profit, commission or fee figure it lists cannot be read', summary }
  }
  return {
    ok: true,
    summary,
    draft: {
      platform: 'ninjatrader', reportType: SUMMARY_REPORT_ID, fileSha256: sha256Hex(text), sourceText: text,
      period, trades: { total: trades.total, winners: trades.winners, losers: trades.losers, even: trades.even },
      money: { ...money }, feeTreatment: summary.feeTreatment, metrics: metricsOf(raw),
    },
  }
}

// draft + the trader's choices -> the record | { error }
export function buildSummaryRecord(draft, { account, fileName, dateOrder, savedAt }) {
  const acc = cell(account)
  if (!acc || acc.length > MAX_LABEL || UNSAFE_TEXT.test(acc)) return { error: 'choose the account this report is from (no "|" or control characters)' }
  const order = draft.period.orders.length === 1 ? draft.period.orders[0] : dateOrder
  if (!draft.period.orders.includes(order)) return { error: 'say how the report’s dates are written (month first or day first)' }
  const rec = {
    id: summaryId(acc, draft.fileSha256), platform: draft.platform, reportType: draft.reportType, account: acc,
    fileName: String(fileName || 'summary.csv').replace(new RegExp(UNSAFE_FILE.source, 'g'), '').slice(0, MAX_FILE_NAME) || 'summary.csv', fileSha256: draft.fileSha256, sourceText: draft.sourceText,
    dateOrder: order, period: { start: draft.period.byOrder[order].start, end: draft.period.byOrder[order].end, startText: draft.period.startText, endText: draft.period.endText },
    trades: { ...draft.trades }, money: { ...draft.money }, feeTreatment: draft.feeTreatment, metrics: draft.metrics.map((m) => [...m]),
    savedAt: String(savedAt),
  }
  const e = summaryRecordError(rec)
  return e ? { error: e } : { record: rec }
}

// ---- validation (store, archive, restore) -----------------------------------------------------------------------
const canonicalOf = (r) => JSON.stringify(cleanPlatformSummary(r))
// One stored record -> error string | null. The record must be EXACTLY what its own source text yields.
export function summaryRecordError(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return 'a saved performance summary is malformed'
  if (!ID_RE.test(String(r.id))) return 'a saved performance summary id is malformed'
  if (typeof r.account !== 'string' || !r.account.trim() || r.account !== r.account.trim() || r.account.length > MAX_LABEL || UNSAFE_TEXT.test(r.account)) return 'a saved performance summary account is malformed'
  if (typeof r.fileName !== 'string' || !r.fileName || r.fileName.length > MAX_FILE_NAME || UNSAFE_FILE.test(r.fileName)) return 'a saved performance summary file name is malformed'
  if (typeof r.sourceText !== 'string' || !HEX64.test(String(r.fileSha256))) return 'a saved performance summary file is missing'
  if (typeof r.savedAt !== 'string' || r.savedAt.length > 40 || Number.isNaN(Date.parse(r.savedAt))) return 'a saved performance summary time is malformed'
  if (!DATE_ORDERS.includes(r.dateOrder)) return 'a saved performance summary date order is malformed'
  if (!r.period || !STAMP_RE.test(String(r.period.start)) || !STAMP_RE.test(String(r.period.end))) return 'a saved performance summary period is malformed'
  if (sha256Hex(r.sourceText) !== r.fileSha256) return 'a saved performance summary does not match its file fingerprint'
  if (summaryId(r.account, r.fileSha256) !== r.id) return 'a saved performance summary id does not match its account and file'
  const re = readSummaryForSave(r.sourceText)
  if (!re.ok) return `a saved performance summary file cannot be read again (${re.reason})`
  const rebuilt = buildSummaryFromDraft(re.draft, r)
  if (!rebuilt || canonicalOf(rebuilt) !== canonicalOf(r)) return 'a saved performance summary’s figures do not match its own file'
  return null
}
function buildSummaryFromDraft(draft, r) {
  if (!draft.period.orders.includes(r.dateOrder)) return null
  return {
    id: r.id, platform: draft.platform, reportType: draft.reportType, account: r.account, fileName: r.fileName, fileSha256: draft.fileSha256,
    sourceText: draft.sourceText, dateOrder: r.dateOrder,
    period: { start: draft.period.byOrder[r.dateOrder].start, end: draft.period.byOrder[r.dateOrder].end, startText: draft.period.startText, endText: draft.period.endText },
    trades: { ...draft.trades }, money: { ...draft.money }, feeTreatment: draft.feeTreatment, metrics: draft.metrics, savedAt: r.savedAt,
  }
}
// Rebuild from the known fields only (unknown keys dropped), fixed key order.
export const cleanPlatformSummary = (r) => ({
  id: r.id, platform: r.platform, reportType: r.reportType, account: r.account, fileName: r.fileName, fileSha256: r.fileSha256,
  sourceText: r.sourceText, dateOrder: r.dateOrder,
  period: { start: r.period.start, end: r.period.end, startText: r.period.startText, endText: r.period.endText },
  trades: { total: r.trades.total, winners: r.trades.winners, losers: r.trades.losers, even: r.trades.even },
  money: { netCents: r.money.netCents, grossProfitCents: r.money.grossProfitCents, grossLossCents: r.money.grossLossCents, commissionCents: r.money.commissionCents, totalFeesCents: r.money.totalFeesCents },
  feeTreatment: r.feeTreatment, metrics: (r.metrics || []).map((m) => [...m]), savedAt: r.savedAt,
})

// The whole list -> error | null. Also enforces the admission rules on what is stored: no two records may be the same
// file for one account, one file under two accounts, or overlapping periods of one account.
export function platformSummariesError(list) {
  if (list === undefined) return null
  if (!Array.isArray(list) || list.length > MAX_PLATFORM_SUMMARIES) return 'saved performance summaries are malformed'
  const ok = []
  for (const r of list) {
    const e = summaryRecordError(r)
    if (e) return e
    if (ok.some((x) => x.id === r.id)) return 'two saved performance summaries share an id'
    const a = admitSummary(ok, r)
    if (a.kind !== 'new') return 'two saved performance summaries overlap or repeat each other'
    ok.push(r)
  }
  return null
}

// ---- admission --------------------------------------------------------------------------------------------------
// Periods are compared to the minute, both ends included: a report ending 11:05 and one starting 11:05 are treated as
// overlapping (held) — conservative, because the file's minute does not say which report the 11:05 trades are in.
const overlaps = (a, b) => a.period.start <= b.period.end && b.period.start <= a.period.end
const sameFigures = (a, b) => JSON.stringify([a.trades, a.money]) === JSON.stringify([b.trades, b.money])
// existing records + an incoming record (built, same history) ->
//   { kind: 'new' } | { kind: 'duplicate', with } | { kind: 'other-account', with } | { kind: 'conflict', with }
//   | { kind: 'overlap', with: [records] }
export function admitSummary(existing, incoming) {
  const list = existing || []
  const sameFile = list.find((x) => x.fileSha256 === incoming.fileSha256)
  if (sameFile) return sameFile.account === incoming.account ? { kind: 'duplicate', with: sameFile } : { kind: 'other-account', with: sameFile }
  // the same report re-saved with other bytes (e.g. opened and saved again in a spreadsheet) under ANOTHER account: same
  // period, same figures and statistics -> one report cannot belong to two accounts (financial review M2)
  const twin = list.find((x) => x.account !== incoming.account && x.period.start === incoming.period.start && x.period.end === incoming.period.end
    && sameFigures(x, incoming) && JSON.stringify(x.metrics) === JSON.stringify(incoming.metrics))
  if (twin) return { kind: 'other-account', with: twin }
  const mine = list.filter((x) => x.account === incoming.account)
  const samePeriod = mine.find((x) => x.period.start === incoming.period.start && x.period.end === incoming.period.end)
  if (samePeriod) return sameFigures(samePeriod, incoming) ? { kind: 'duplicate', with: samePeriod } : { kind: 'conflict', with: samePeriod }
  const over = mine.filter((x) => overlaps(x, incoming))
  if (over.length) return { kind: 'overlap', with: over }
  return { kind: 'new' }
}

// ---- aggregate (one account, its non-overlapping reports) -------------------------------------------------------
// -> { account, reports, period: { start, end }, trades: {total,winners,losers,even}, grossProfitCents, grossLossCents,
//      commissionCents, totalFeesCents, netCents | null, feeTreatment: one shared value | 'mixed', netWithheld: reason|null }
// Counts and gross figures add up across non-overlapping periods. Net is combined ONLY when every report treats fees the
// same way (otherwise the nets mean different things and are not added). Never across accounts.
export function accountTotals(list, account) {
  const rs = (list || []).filter((r) => r.account === account).sort((a, b) => (a.period.start < b.period.start ? -1 : 1))
  if (!rs.length) return null
  for (let i = 1; i < rs.length; i++) if (overlaps(rs[i - 1], rs[i])) return { account, reports: rs.length, error: 'two of these reports overlap; reconcile them before they are combined' }
  const add = (f) => rs.reduce((a, r) => a + (f(r) || 0), 0)
  // a cost row a report does not have is "not stated", never 0 (financial review M1): null when no report states it, and
  // how many of the reports do when only some do
  const stated = (f) => rs.filter((r) => f(r) != null).length
  const addStated = (f) => (stated(f) ? add(f) : null)
  const treatments = [...new Set(rs.map((r) => r.feeTreatment))]
  const shared = treatments.length === 1 ? treatments[0] : 'mixed'
  return {
    account, reports: rs.length, period: { start: rs[0].period.start, end: rs.reduce((m, r) => (r.period.end > m ? r.period.end : m), rs[0].period.end) },
    trades: { total: add((r) => r.trades.total), winners: add((r) => r.trades.winners), losers: add((r) => r.trades.losers), even: add((r) => r.trades.even) },
    grossProfitCents: add((r) => r.money.grossProfitCents), grossLossCents: add((r) => r.money.grossLossCents),
    commissionCents: addStated((r) => r.money.commissionCents), totalFeesCents: addStated((r) => r.money.totalFeesCents),
    commissionStatedIn: stated((r) => r.money.commissionCents), feesStatedIn: stated((r) => r.money.totalFeesCents),
    netCents: shared === 'mixed' ? null : add((r) => r.money.netCents),
    feeTreatment: shared,
    netWithheld: shared === 'mixed' ? 'the reports treat commission differently, so their net figures are not added together' : null,
  }
}
export const summaryAccounts = (list) => [...new Set((list || []).map((r) => r.account))].sort()

// What each fee treatment means for the trader (shown with every saved report and every account total).
export const SAVED_FEE_TEXT = Object.freeze({
  'none-listed': 'No commission or fee is listed, so net profit is simply gross profit plus gross loss.',
  deducted: 'Net profit equals gross profit plus gross loss less the listed commission and fees: the report already takes them off.',
  unclear: 'Net profit equals gross profit plus gross loss, although a commission is listed beside it. The report does not say whether the commission is already inside the gross figures or still to be taken off, so Scalpers Corner keeps both figures exactly as stated and subtracts nothing.',
  mixed: 'These reports relate commission to net profit in different ways, so their net figures are not added together.',
})
