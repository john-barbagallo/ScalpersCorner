// V2.3 MULTI-PLATFORM IMPORT — the supported-platform directory. DATA ONLY.
//
// What the app can and cannot import, per platform and report, with the evidence behind each claim. A report is
// "Supported" ONLY when its adapter is VALIDATED against an authentic export. Everything else says exactly what is
// missing. Export steps are written from the vendor's own documentation where it exists (sources listed, date
// checked); a step we could not confirm is not written. Research detail: docs/cockpit2/V2_3_IMPORT_RESEARCH.md.
//
// status: 'supported'  validated adapter: import and save
//         'reported'   saved as its own record type, never as trades rebuilt from fills (NinjaTrader Trades: reported
//                      trades; NinjaTrader Performance Summary: an account performance summary) — import/destinations.js
//         'preview'    adapter built from documentation + public authentic samples: the file is read and previewed,
//                      saving is refused until the trader's own de-identified export validates it (SAMPLE REQUIRED)
//         'not-yet'    researched, no adapter yet (SAMPLE REQUIRED or a later phase)

export const VERIFIED_ON = '2026-11-16'

import { ROOTS } from '../instruments/registry.js'

export const PLATFORMS = Object.freeze([
  {
    platform: 'tradovate',
    name: 'Tradovate',
    reports: [
      {
        report: 'Performance report (CSV)',
        status: 'supported',
        adapterId: 'tradovate-performance-v1',
        steps: ['In Tradovate, open the account reports and choose Performance.', 'Pick the account and the date range.', 'Download it as CSV and select that file here.'],
        notes: [
          'Each row pairs one buy fill with one sell fill (fill ids included), so trades and their order can be rebuilt.',
          'P&L in the file is gross (before commissions and fees); fees are entered separately.',
          'The file has no account or time-zone column: you choose the account and confirm the time zone.',
          `Contracts: ${ROOTS.join(', ')} (standard and micro S&P 500, Nasdaq-100, Dow, Russell 2000, gold, silver, WTI crude and natural gas, at CME Group's own contract sizes). Any other contract is refused with the reason.`,
        ],
      },
      { report: 'Orders, Fills, Cash History, Position History', status: 'not-yet', notes: ['Not read yet. Orders rows are whole orders (partial fills not visible); Cash History holds the fees. Export the Performance report instead.'] },
    ],
    sources: ['https://ninjatrader.my.site.com/tradovate/s/article/Tradovate-Account-Reports?language=en_US'],
  },
  {
    platform: 'ninjatrader',
    name: 'NinjaTrader Desktop',
    reports: [
      {
        report: 'Trade Performance — Trades (CSV)',
        status: 'reported',
        adapterId: 'ninjatrader-trades-v1',
        steps: ['Control Center > New > Trade Performance.', 'Filter to ONE account, set From / To, press Generate.', 'Open Trades, right-click the grid > Export > CSV.'],
        notes: [
          'Each row is a completed trade NinjaTrader paired itself; the executions behind it are not in the file, so order of fills, flat checks and giveback cannot be shown.',
          'Profit is net of commission (checked by arithmetic on public exports; the NinjaTrader help does not say); Commission (and fees in newer versions) are listed beside it.',
          'Times have no zone: confirm the zone set in Tools > Options > General.',
          'Can be kept as reported trades: the trades NinjaTrader matched itself, saved apart from your reconstructed trades and never added to them.',
        ],
      },
      {
        report: 'Executions (CSV)',
        status: 'supported',
        adapterId: 'ninjatrader-executions-v1',
        steps: ['Control Center > Executions tab (or Trade Performance > Executions).', 'Show ONE account, right-click the grid > Export > CSV.'],
        notes: [
          'One row per fill with its execution id and the position after it: trades are paired here (first in, first out) and checked against that position column.',
          'Fills of a position opened before, or still open after, the exported period are left out and listed.',
          'Saved with an identity check on every fill: an execution already saved (same id, same account, contract, side, time, price and size) is never counted twice; a fill whose id changed, or whose values differ, is held for your decision. Each fill shows how its identity is known: native ID (seen in 2+ exports), source fingerprint (one export) or reconciled by you. Nothing is broker-verified.',
          'Times have no zone: choose the zone set in NinjaTrader > Tools > Options > General. Commission is shown as the export states it, not applied to net.',
          'Saved to your trading history on this device and in its backup file. Sending these trades to the Journal stays off until it is separately enabled.',
        ],
      },
      { report: 'Trade Performance — Summary (CSV)', status: 'summary', notes: ['Recognised from its contents and saved as an account performance summary: totals for a period (net, gross, commission, counts) for the account you confirm, kept apart from your trades and never counted as trades. It holds no individual trades, times or contracts: export Executions or Trades for those.'] },
      { report: 'Orders (CSV)', status: 'not-yet', notes: ['Orders are not trades; use Trades or Executions.'] },
    ],
    sources: ['https://static.ninjatrader.com/support/helpGuides/nt8/performance_displays.htm', 'https://static.ninjatrader.com/support/helpGuides/nt8/executions_tab.htm', 'https://static.ninjatrader.com/support/helpGuides/nt8/using_trade_performance.htm'],
  },
  {
    platform: 'topstepx',
    name: 'TopstepX (ProjectX)',
    reports: [
      {
        report: 'Trades tab export (CSV)',
        status: 'preview',
        adapterId: 'topstepx-trades-v1',
        steps: ['In TopstepX, choose the account, open the Trades tab.', 'Press Export, choose the date range, Export.'],
        notes: [
          'Each row is a completed trade (one entry with several exits shows as several rows).',
          'PnL is gross; Fees are listed beside it (whether Fees includes commissions is not confirmed). Each time carries its own offset, so no time zone needs choosing.',
          'Not yet confirmed: whether Id stays the same in a later export of the same trades.',
          'The file has no account column: you choose the account.',
        ],
      },
      { report: 'Orders tab export', status: 'not-yet', notes: ['Orders are not trades; use the Trades tab.'] },
    ],
    sources: ['https://help.topstep.com/en/articles/14434175-topstepx'],
  },
  {
    platform: 'tradingview',
    name: 'TradingView',
    reports: [{ report: 'Order history (Download data, CSV)', status: 'not-yet', notes: ['Rows are orders (including cancelled ones) on continuous symbols such as NQ1!, with no account or P&L column. An authentic export from a broker-connected account is needed first.'] }],
    sources: ['https://www.tradingview.com/support/solutions/43000663814-how-can-i-download-trading-data/'],
  },
  {
    platform: 'rithmic',
    name: 'Rithmic R | Trader Pro',
    reports: [{ report: 'Orders History — Completed Orders (CSV)', status: 'not-yet', notes: ['No official documentation found; the exported columns depend on the grid set-up. An authentic de-identified export is needed first.'] }],
    sources: [],
  },
  {
    platform: 'sierrachart',
    name: 'Sierra Chart',
    reports: [{ report: 'Trade Activity Log — Export (tab-separated)', status: 'not-yet', notes: ['Documented per-fill export (UTC, unique fill ids). Prices can be written in the exchange\'s raw scale. Planned next, once an authentic export is available.'] }],
    sources: ['https://www.sierrachart.com/index.php?page=doc/TradeActivityLog.php'],
  },
  {
    platform: 'ibkr',
    name: 'Interactive Brokers',
    reports: [{ report: 'Flex Query — Trades', status: 'not-yet', notes: ['Later phase: the file layout depends on the query settings.'] }],
    sources: ['https://ibkrguides.com/reportingreference/reportguide/tradesfq.htm'],
  },
  {
    platform: 'mt5',
    name: 'MetaTrader 5',
    reports: [{ report: 'History report (HTML / XLSX)', status: 'not-yet', notes: ['Later phase.'] }],
    sources: ['https://www.metatrader5.com/en/terminal/help/trading_advanced/history_report'],
  },
])

export const statusLabel = (s) => (s === 'supported' ? 'Supported' : s === 'reported' ? 'Saved as reported trades' : s === 'summary' ? 'Saved as an account summary' : s === 'preview' ? 'Preview only — not validated yet' : 'Not yet')
