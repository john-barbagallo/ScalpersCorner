// PROVENANCE DISCLOSURE for the Insights figures (review ruling 2026-10-26: manual trades are included, with accurate
// provenance disclosure). PURE, display only: which kinds of record a set of counted trades is made of.
//   manual    — trades you entered by hand (prices, size and outcome as typed; not broker-verified)
//   logged    — "Log trade" outcomes (a Session Check snapshot + the outcome you recorded; legacy ones included)
//   broker    — broker round trips imported with a verified account
//   csv       — CSV round trips the owner confirmed (Insights counts no other CSV trip — journal/csvConfirmState.js)

import { recordKind } from './journalView.js'

export function sourceMix(entries = []) {
  const mix = { manual: 0, logged: 0, broker: 0, csv: 0, total: 0 }
  for (const e of entries || []) {
    if (!e) continue
    const k = recordKind(e)
    if (k === 'manual') mix.manual++
    else if (k === 'roundtrip' || (e.source === 'tradovate-fill')) mix.broker++
    else if (k === 'csv') mix.csv++
    else mix.logged++
    mix.total++
  }
  return mix
}

const n = (x, one, many) => `${x} ${x === 1 ? one : many}`
// One sentence for the UI, or null when nothing is counted.
export function sourceMixText(mix) {
  if (!mix || !mix.total) return null
  const parts = [
    mix.manual ? `${n(mix.manual, 'manual trade', 'manual trades')} you entered (prices, size and outcome as you typed them — not broker-verified)` : null,
    mix.logged ? `${n(mix.logged, 'Log trade outcome', 'Log trade outcomes')} you recorded` : null,
    mix.broker ? `${n(mix.broker, 'broker round trip', 'broker round trips')} with a verified account` : null,
    mix.csv ? `${n(mix.csv, 'CSV round trip', 'CSV round trips')} you confirmed (prices and gross from your imported CSV; the account is a label you typed — not broker-verified)` : null,
  ].filter(Boolean)
  return `Counted here: ${parts.join(' · ')}.`
}
