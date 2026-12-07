// Trade Review Lab — plain-language wording for the UI. Display text only: nothing here computes a figure,
// pairs a trade or changes what reconciles. The review core's own messages stay available as detail.

// Missing values use a few words, each with one meaning:
export const MISSING = {
  unknown: 'unknown', // fees and net with no supplied figure and no approved rate: never $0
  none: '—', // nothing to show here (no trades, not applicable)
  notSupplied: 'not supplied', // a figure only you can enter (fees, planned stop)
  needsFees: 'needs fees', // a result waiting on fees you have not entered
  withheld: 'withheld', // deliberately not computed: order unproven or reconciliation failed
}

// Short contextual help (shown in ⓘ tips).
export const HELP = {
  gross: 'Profit or loss worked out from your fill prices, before commissions and exchange fees.',
  fees: "Tradovate's Performance CSV has no fee column. User-supplied broker fees are the figures you typed from a broker summary, compared with your CSV but not confirmed by the broker. User-supplied fees are what you type per day. Estimated fees are contracts times a rate you approved under Commission calibration, and always say so. Otherwise fees are unknown, never $0.",
  net: 'Gross P&L minus the fees shown beside it. It says estimated when any part of those fees is estimated, and stays unknown when some day has no fee source.',
  provisional:
    'Two fills on opposite sides in the same second. The CSV cannot prove which came first, so the trade boundary is uncertain. Its P&L still counts in every total; it is left out of win/loss counts, streaks, timing tables and attempt numbering.',
  idea: 'One directional thesis you may have entered several times (for example three long entries off the same level). The Lab only suggests groups; nothing counts as one idea until you confirm it.',
  attempts: 'Each round trip inside a confirmed idea is one attempt, numbered in entry order (#1 is the first entry). If an idea holds a provisional trade, its order is unproven, so its attempts are listed but not numbered or counted.',
  missing: '“—” means there is nothing to show. “not supplied” is a figure only you can enter, such as fees or a planned stop. “unknown” means fees or net with no supplied figure and no approved rate: never $0. “needs fees” is a result waiting for fees you have not entered. “withheld” means the Lab will not compute it because the trade order is unproven or reconciliation failed.',
  drawdown: "The biggest drop from a high point in the day's running total of closed trades, which starts at $0. It ignores open-trade swings and your account balance.",
  r: 'Gross P&L divided by the risk you planned: the distance from the average entry to the stop you typed (in ticks), times tick value and quantity. Shown only where you typed a stop.',
  smallSample: 'Fewer than 20 trades. Rates and averages here describe these trades only; patterns this small can easily be chance.',
  tradingDay: 'Trading days run 18:00 to 18:00 Eastern, so an evening trade belongs to the next calendar day.',
  recovery: 'How many of your largest winners it takes to cover all losing trades. A small number means a few big winners carry the results.',
}

// Friendlier names for the reconciliation checks (the core's detail text stays underneath).
export const CHECK_LABELS = {
  data: 'File read',
  conflicts: 'No conflicting copies of the same fills',
  'fill-pairing': 'Overlapping files agree on their fills',
  'fill-pairing-unproven': 'Fills split across files',
  duplicates: 'Repeated rows',
  'row-pnl': "Each row's P&L matches its prices",
  reconstruction: 'Every fill pairs into a complete round trip',
  edges: 'What the export can show',
  'gross-total': "Round trips add up to the file's P&L",
  'ref-rows': 'Matches the row count you typed',
  'ref-gross': 'Matches the gross P&L you typed',
  'fees-stray': 'Every fee you typed is on a trading day',
  'fees-agree': 'Daily fees add up to the fee total you typed',
  fees: 'Fees',
  timezone: 'Time zone',
}

export const CHECK_DETAIL = {
  edges: "Tradovate's report lists closed trades only. A position that was already open when the export starts, or still open when it ends, cannot be seen. The first and last trade of each contract are marked.",
}

// What to do when a check fails. Never suggests editing the broker's export.
export const FAILURE_HELP = {
  conflicts: 'The same fills appear twice with different values (two overlapping files, or one account imported under two labels). Clear the session, then import one export per account under one label.',
  'fill-pairing': 'Two of your files hold the same executions paired differently, so adding them would count those executions twice. The CSV cannot say which is right, so no totals are shown and nothing was removed. Keep your files. Start a fresh account from Accounts & backup: this history stays as it is, archived, with its notes, fees and rates (they do not carry over to the fresh one). Import ONE export covering the whole date range, which pairs each fill once, then check its gross against your broker.',
  'row-pnl': "Tradovate's P&L on these rows does not match their own prices. Do not edit the CSV. Export the same dates from Tradovate again and import the new file. If the mismatch stays, the trade list remains available but totals stay withheld.",
  reconstruction: 'Some fills do not pair into complete round trips, usually because a position was open at the start or end of the export, or a row is missing. Export a date range that starts and ends flat, then import it again.',
  'gross-total': "The round trips do not add up to the file's rows. That points to a problem in the Lab, not in your export. Keep the CSV and your saved review and report it; do not change the file.",
  'ref-rows': "The row count you typed from Tradovate's summary differs from the file. Check the number you typed and that the summary covers the same dates, then correct or clear it.",
  'ref-gross': "The gross P&L you typed from Tradovate's summary differs from the file. Check the figure you typed and that the summary covers the same dates, then correct or clear it.",
  'fees-stray': 'A fee you typed is on a day with no trades. Clear that fee, or type it on the day the trade closed.',
  'fees-agree': 'Your daily fees do not add up to the fee total you typed. Correct one of your typed figures.',
}

// Classify an import outcome into one plain message. parsed = parsePerformanceCsv result (or null = unreadable).
// -> { kind, level, text }
export function classifyImport(parsed, fileName) {
  if (!parsed) {
    return { kind: 'unreadable', level: 'error', text: `${fileName} could not be read. Check that it is a CSV file and is not open in another program, then select it again.` }
  }
  if (!parsed.ok) {
    const msgs = parsed.errors.map((e) => e.message)
    if (msgs.some((m) => m === 'the file is empty')) {
      return { kind: 'empty-file', level: 'error', text: `${fileName} is empty. Nothing was imported.` }
    }
    if (msgs.some((m) => m.startsWith('not a supported report') || m.startsWith('the header repeats'))) {
      return { kind: 'unsupported', level: 'error', text: `${fileName} is not a Tradovate Performance report. Nothing was imported. In Tradovate, export the Performance report as CSV and select that file.` }
    }
    const n = parsed.errors.length
    return { kind: 'invalid-rows', level: 'error', text: `${fileName} has ${n} ${n === 1 ? 'row that does' : 'rows that do'} not fit the Performance format (listed below). Nothing was imported. Export the report again from Tradovate rather than editing the file.` }
  }
  if (!parsed.lots.length) {
    return { kind: 'no-trades', level: 'warn', text: `${fileName} has the report's column headings but no trades. Nothing was imported. Check the date range in Tradovate and export again.` }
  }
  return { kind: 'ok', level: 'ok', text: null }
}

// Long per-row notes from the core -> a short chip; the full sentence stays as the tooltip.
const NOTE_CHIPS = [
  [/^first trade of this contract in the data/, 'export start'],
  [/^last trade of this contract in the data/, 'export end'],
  [/^same-second fills on opposite sides/, 'same-second fills'],
  [/^partial exits fall on different trading days/, 'exits on several days'],
  [/^line (\d+): same-second lot/, (m) => `same-second fill (line ${m[1]})`],
  [/^reconstructed gross\/qty differs/, 'pairing mismatch'],
  [/^crosses 18:00 roll$/, 'crosses the 18:00 day roll'],
  [/^reversal in$/, 'reversal'],
]
export function noteChip(text) {
  for (const [re, label] of NOTE_CHIPS) {
    const m = text.match(re)
    if (m) return { label: typeof label === 'function' ? label(m) : label, title: text }
  }
  return { label: text, title: text }
}

// "$2430.00" inside core detail text -> "$2,430.00" (display only).
export const withThousands = (s) => String(s).replace(/(\$)(\d{4,})(\.\d{2})/g, (_, d, n, c) => d + Number(n).toLocaleString('en-US') + c)

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// Session window policy SW-3 (docs/cockpit2/SESSION_WINDOW_POLICY.md) — analytics labels: the window is the owner's
// choice, not an optimized or tested one, and the "session window" time-of-day buckets are the earlier A/B/C windows,
// unchanged (config.timeOfDayBuckets).
export const WINDOW_POLICY_NOTE = 'The session window now is 10:00 AM–3:00 PM ET on regular trading days — chosen by you on Oct 21, 2026, not optimized or tested. Trades outside it stay in every table.'
// Undo lives in the open page only (review S7 integration item 11)
export const UNDO_NOTE = 'Undo is available only while this page stays open: reloading, restoring a backup or a change in another tab clears it. Your saved decisions stay saved.'
export const STUDY_NOTE = 'Confirmed ideas only, each counted once. These describe what happened in your trades; they do not show that re-entering causes a result, and a small sample can easily be chance. Do not take extra trades to grow the sample.'
export const HISTORICAL_BUCKETS_NOTE = 'The session-window buckets are the earlier A/B/C windows (in use Jul 28–Oct 21, 2026), kept unchanged so results stay comparable.'
