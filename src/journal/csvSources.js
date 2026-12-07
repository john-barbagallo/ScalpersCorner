// UNIVERSAL FUTURES IMPORT, Slice 2 — the Journal's CSV-sourced record kinds. PURE: no imports, no React, no network.
//
// A CSV round trip in the cloud Journal names the platform its fills came from in its `source` (immutable under the rules):
//   'tradovate-csv'    Tradovate Performance CSV — Tradovate fill ids (bare digits). The only kind written before Slice 2.
//   'ninjatrader-csv'  NinjaTrader Executions CSV — NinjaTrader's own execution ids, namespaced 'ninjatrader:<ID>'
//                      (import/identity.js), so they can never equal a Tradovate id. The deployed rules (plan-plus-nt,
//                      ruleset b38a3162 = firestore.rules ef0ea55e) accept this source with csvSource.platform 'ninjatrader'.
//                      A round trip is offered only when the export's Position column proves it flat-to-flat and every
//                      fill's identity is accounted for (review/ntJournalEvidence.js); the record carries that provenance.
// Reports without execution ids (NinjaTrader Trades, TopstepX Trades) have no Journal kind: a record needs fill identity.
// NinjaTrader Performance (account summary) is an aggregate record, never individual Journal trades.
// THE single switch for NinjaTrader Journal sync. ON since the NinjaTrader Cloud Journal activation (2026-11-21, local
// candidate): the rules are live, and the eligibility + write path were proven together against them in the emulators
// (src/journal/ntJournal.emulator.js). Setting it back to false withdraws the offer; records already written stay.
export const NT_JOURNAL_SYNC_ENABLED = true
export const journalSyncEnabledFor = (platform) => (platform == null || platform === 'tradovate' ? true : platform === 'ninjatrader' ? NT_JOURNAL_SYNC_ENABLED : false)
export const TRADOVATE_CSV = 'tradovate-csv'
export const NINJATRADER_CSV = 'ninjatrader-csv'
export const CSV_SOURCES = Object.freeze([TRADOVATE_CSV, NINJATRADER_CSV])
export const isCsvSourceValue = (s) => CSV_SOURCES.includes(s)
const BY_PLATFORM = Object.freeze({ ninjatrader: NINJATRADER_CSV })
// the Journal source for a trip's platform (null = Tradovate, the original CSV) -> source | null (no Journal kind)
export const csvSourceForPlatform = (platform) => (platform == null ? TRADOVATE_CSV : Object.prototype.hasOwnProperty.call(BY_PLATFORM, platform) ? BY_PLATFORM[platform] : null)
