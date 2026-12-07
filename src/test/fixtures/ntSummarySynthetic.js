// A NinjaTrader 8 Performance SUMMARY export, INVENTED: the layout follows NinjaTrader's documented statistics grid
// (labels in the first column; All / Long / Short trade columns; a trailing empty column; CRLF). Every figure is made up.
// Never derived from a trader's file.
const ROWS = [
  ['Total net profit', 'net'], ['Gross profit', 'gp'], ['Gross loss', 'gl'], ['Commission', 'comm'], ['Profit factor', '1.71'],
  ['Max. drawdown', '($40.00)'], ['Sharpe ratio', '0.00'], ['Sortino ratio', '0.00'], ['Ulcer index', '0.00'], ['Total Fees', 'fees'],
  ['Probability', '0.00'], null, ['Start date', 'sd'], ['Start time', 'st'], ['End date', 'ed'], ['End time', 'et'], null,
  ['Total # of trades', 'n'], ['Percent profitable', '60.00%'], ['# of winning trades', 'w'], ['# of losing trades', 'l'], ['# of even trades', 'e'], null,
  ['Avg. trade', '$10.00'], ['Avg. winning trade', '$40.00'], ['Avg. losing trade', '($35.00)'], ['Ratio avg. win / avg. loss', '1.14'], null,
  ['Max. consec. winners', '3'], ['Max. consec. losers', '1'], ['Largest winning trade', '$60.00'], ['Largest losing trade', '($40.00)'], null,
  ['Avg. # of trades per day', '4.75'], ['Avg. time in market', '3.20 min'], ['Profit per month', '$50.00'], ['Max. time to recover', '0.00 days'], ['Longest flat period', '0.00 days'], null,
  ['Avg. MAE', '$12.00'], ['Avg. MFE', '$30.00'], ['Avg. ETD', '$18.00'],
]
const DATE_ROWS = new Set(['Start date', 'Start time', 'End date', 'End time'])
// v: { net, gp, gl, comm, fees, n, w, l, e, sd, st, ed, et } as the strings NinjaTrader would print (e.g. '$120.00', '($70.00)')
export function ntSummaryCsv(v = {}) {
  const val = { net: '$50.00', gp: '$120.00', gl: '($70.00)', comm: '$6.20', fees: '$0.00', n: '5', w: '3', l: '2', e: '0', sd: '3/2/2026', st: '9:31 AM', ed: '3/2/2026', et: '11:05 AM', ...v }
  const q = (s) => (s.includes(',') ? `"${s}"` : s)
  const lines = ['Performance,All trades,Long trades,Short trades,']
  for (const r of ROWS) {
    if (!r) { lines.push(',,,,'); continue }
    const x = val[r[1]] ?? r[1]
    lines.push(DATE_ROWS.has(r[0]) ? `${r[0]},${x},,,` : `${r[0]},${q(x)},${q(x)},${q(x)},`)
  }
  return lines.join('\r\n') + '\r\n'
}

// The second layout seen in NinjaTrader 8 exports (Strategy Analyzer style, INVENTED figures): no trailing empty column,
// no "Total Fees" row, a 24-hour clock. Same statistic labels. v as ntSummaryCsv (fees is ignored: there is no row).
export function ntSummaryCsvB(v = {}) {
  const val = { net: '$50.00', gp: '$120.00', gl: '($70.00)', comm: '$6.20', n: '5', w: '3', l: '2', e: '0', sd: '3/2/2026', st: '09:31', ed: '3/2/2026', et: '11:05', ...v }
  const q = (s) => (s.includes(',') ? `"${s}"` : s)
  const lines = ['Performance,All trades,Long trades,Short trades']
  for (const r of ROWS) {
    if (!r) { lines.push(',,,'); continue }
    if (r[0] === 'Total Fees') continue
    const x = val[r[1]] ?? r[1]
    lines.push(DATE_ROWS.has(r[0]) ? `${r[0]},${x},,` : `${r[0]},${q(x)},${q(x)},${q(x)}`)
  }
  return lines.join('\r\n') + '\r\n'
}
