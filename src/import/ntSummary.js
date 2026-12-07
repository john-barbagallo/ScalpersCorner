// NinjaTrader Performance SUMMARY report — recognised and explained, NEVER imported. PURE (no React, no storage).
//
// NinjaTrader's Trade Performance "Summary" tab (and the Strategy Analyzer summary) exports a statistics grid, not
// trades:
//
//   Performance,All trades,Long trades,Short trades,
//   Total net profit,$…,$…,$…,
//   Gross profit,…   Gross loss,…   Commission,…   Total Fees,…   Total # of trades,…   (≈40 statistic rows)
//
// It has no instrument per trade, no fills, no execution ids and no trade times — so nothing in it can become a
// trade, a fill or a session. This module only:
//   - recognises the layout (so the file is named for what it is, never called malformed), and
//   - reads the "All trades" totals for a READ-ONLY, explicitly aggregate note beside the "export Executions" advice.
// Nothing returned here is ever passed to an import, a store, the Journal or Session Check.
//
// Fee semantics are NOT assumed. NinjaTrader lists Commission and Total Fees beside the profit figures; whether the
// profit rows already include them depends on NinjaTrader's settings and is not stated in the file. The arithmetic
// of the file itself is reported (feeTreatment below), and an unclear or inconsistent file is called exactly that.

import { parseCsv } from '../review/csv.js'
import { parseMoneyCents } from '../review/performance.js'

export const SUMMARY_REPORT_ID = 'ninjatrader-performance-summary'

const COLUMN_HEADS = ['All trades', 'Long trades', 'Short trades']
// statistic rows of the NinjaTrader 8 summary grid; a summary must show at least MIN_LABELS of them
const KNOWN_LABELS = ['Total net profit', 'Gross profit', 'Gross loss', 'Commission', 'Profit factor', 'Max. drawdown', 'Total # of trades', 'Percent profitable', '# of winning trades', '# of losing trades', 'Avg. trade', 'Largest winning trade', 'Largest losing trade']
const MIN_LABELS = 6

const cell = (v) => String(v ?? '').trim()

// parsed CSV records -> boolean. Header: "Performance" then the All / Long / Short trade columns (any order of the
// three, trailing empty column allowed); body: the statistic labels in the first column.
export function isNinjaTraderSummary(records) {
  if (!records || !records.length) return false
  const head = records[0].fields.map(cell)
  if (head[0] !== 'Performance') return false
  if (!COLUMN_HEADS.every((c) => head.includes(c))) return false
  const labels = new Set(records.slice(1).map((r) => cell(r.fields[0])))
  return KNOWN_LABELS.filter((l) => labels.has(l)).length >= MIN_LABELS
}

// -> { cents: number|null, unreadable: bool } — a row that is there but cannot be read is NOT the same as no row
const moneyOf = (raw) => {
  if (raw == null || cell(raw) === '') return { cents: null, unreadable: false }
  const m = parseMoneyCents(raw)
  return m.error ? { cents: null, unreadable: true } : { cents: m.value, unreadable: false }
}
const countOf = (raw) => (/^\d+$/.test(cell(raw)) ? Number(cell(raw)) : null)

// How the file's own figures relate (All trades column). Never a guess about NinjaTrader's settings.
//   'none-listed'    no commission or fee is listed (0 or absent): net vs gross needs no fee reading
//   'deducted'       net = gross profit + gross loss − commission − fees: the listed costs are taken off net
//   'unclear'        net = gross profit + gross loss although a commission or fee is listed: the file does not say
//                    whether the gross rows already include it or net leaves it out
//   'inconsistent'   the figures do not add up either way
//   'unreadable'     a figure needed for the check is missing or unreadable — including a Commission or Total Fees
//                    row that is present but cannot be read (never taken as "no fee listed"; financial review M1)
export function feeTreatment({ netCents, grossProfitCents, grossLossCents, commissionCents, totalFeesCents }, { costUnreadable = false } = {}) {
  if (costUnreadable || [netCents, grossProfitCents, grossLossCents].some((v) => v == null)) return 'unreadable'
  const costs = (commissionCents || 0) + (totalFeesCents || 0)
  const grossSum = grossProfitCents + grossLossCents
  if (commissionCents == null && totalFeesCents == null) return netCents === grossSum ? 'none-listed' : 'unreadable'
  if (costs === 0) return netCents === grossSum ? 'none-listed' : 'inconsistent'
  if (netCents === grossSum - costs) return 'deducted'
  if (netCents === grossSum) return 'unclear'
  return 'inconsistent'
}

// text -> null (not a summary) | the read-only aggregate:
//   { reportId, columns: ['All trades', …], trades: { total, winners, losers, even, consistent },
//     money: { netCents, grossProfitCents, grossLossCents, commissionCents, totalFeesCents } (each cents | null),
//     feeTreatment, period: { start, end } (the file's own text, unparsed, '' when absent) }
export function readNinjaTraderSummary(text) {
  const csv = parseCsv(text)
  if (csv.error || !isNinjaTraderSummary(csv.records)) return null
  const head = csv.records[0].fields.map(cell)
  const col = head.indexOf('All trades')
  const row = new Map()
  for (const r of csv.records.slice(1)) {
    const k = cell(r.fields[0])
    if (k && !row.has(k)) row.set(k, r.fields)
  }
  const all = (label) => (row.has(label) ? row.get(label)[col] : null)
  // the period is written under the first statistics column ("All trades" in NinjaTrader's order)
  const first = (label) => (row.has(label) ? cell(row.get(label)[col]) : '')
  const read = { net: moneyOf(all('Total net profit')), gp: moneyOf(all('Gross profit')), gl: moneyOf(all('Gross loss')), comm: moneyOf(all('Commission')), fees: moneyOf(all('Total Fees')) }
  const money = { netCents: read.net.cents, grossProfitCents: read.gp.cents, grossLossCents: read.gl.cents, commissionCents: read.comm.cents, totalFeesCents: read.fees.cents }
  const costUnreadable = read.comm.unreadable || read.fees.unreadable
  const total = countOf(all('Total # of trades'))
  const winners = countOf(all('# of winning trades'))
  const losers = countOf(all('# of losing trades'))
  const even = countOf(all('# of even trades'))
  const consistent = [total, winners, losers, even].every((v) => v != null) && winners + losers + even === total
  return {
    reportId: SUMMARY_REPORT_ID,
    columns: COLUMN_HEADS.filter((c) => head.includes(c)),
    trades: { total, winners, losers, even, consistent },
    money,
    feeTreatment: feeTreatment(money, { costUnreadable }),
    period: { start: [first('Start date'), first('Start time')].filter(Boolean).join(' '), end: [first('End date'), first('End time')].filter(Boolean).join(' ') },
  }
}

// What the trader can export instead (NinjaTrader 8 help: executions_tab, performance_displays). Shown with the note.
export const SUMMARY_EXPORT_STEPS = Object.freeze({
  executions: ['In the Control Center, open the Executions tab (or Trade Performance › Executions).', 'Show ONE account and the day you traded.', 'Right-click the grid › Export… and save as CSV.'],
  trades: ['Control Center › New › Trade Performance; filter to ONE account, set From / To, press Generate.', 'Open the Trades tab (not Summary), right-click the grid › Export… and save as CSV.'],
})
