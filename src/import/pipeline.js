// V2.3 MULTI-PLATFORM IMPORT — the ONE import pipeline, as a pure decision. PURE (no React, no storage, no network).
//
//   select platform -> choose CSV -> [detect] -> parse -> validate -> reconcile (per record) -> cross-source check
//   -> save gate -> 'ready' (the Lab's existing import: store.addImport, destination checks, other-history check)
//
// The UI only renders the plan; every rule lives here so it is tested without a browser:
//   - the trader's platform choice and the file must agree (the header decides what the file IS; a different
//     platform's file is named and never read as the chosen one)
//   - an adapter that is not validated against a real export PREVIEWS only: its plan can never be 'ready'
//   - the same activity from another source (another platform, or another report of the same platform) is HELD,
//     never merged or counted twice (crossSource.js)
//   - nothing here changes state: the caller dispatches 'import' only for a 'ready' plan

import { detectReport, adapterById, canSave } from './registry.js'
import { crossSourceOverlaps, crossSourceDecision } from './crossSource.js'
import { reconcileRecord } from './canonical.js'

export const TRADOVATE_ID = 'tradovate-performance-v1'

export const adapterLabel = (a) => (a ? `${a.platformLabel} ${a.reportLabel}` : '')
// short names that differ at the START (a 320 px select cuts the end): what the trader picks and taps
const SHORT = { 'tradovate-performance-v1': 'Tradovate — Performance', 'ninjatrader-trades-v1': 'NinjaTrader — Trades', 'ninjatrader-executions-v1': 'NinjaTrader — Executions', 'topstepx-trades-v1': 'TopstepX — Trades' }
export const shortLabel = (a) => (a ? SHORT[a.id] || adapterLabel(a) : '')
const labelOfId = (id) => adapterLabel(adapterById(id)) || id

// Every saved lot as source-neutral activity (the import that brought it names its adapter; records from before
// V2.3 have none and are Tradovate's)
export function existingActivity(state) {
  const byImport = new Map(state.imports.map((i) => [i.importId, i.variantId || TRADOVATE_ID]))
  return Object.values(state.lots).map((l) => ({
    adapterId: byImport.get(l.source.importId) || TRADOVATE_ID, accountLabel: l.accountLabel, root: l.root, direction: l.direction, qty: l.qty,
    entryMs: l.entryMs, exitMs: l.exitMs, entryPrice: l.direction === 'long' ? l.buyPrice : l.sellPrice, exitPrice: l.direction === 'long' ? l.sellPrice : l.buyPrice,
  }))
}
export const incomingActivity = (adapter, parsed) => (parsed.records || []).map((r) => ({
  adapterId: adapter.id, accountLabel: r.account.label, root: r.instrument.root, direction: r.direction, qty: r.qty,
  entryMs: r.entryMs, exitMs: r.exitMs, entryPrice: r.entryPrice, exitPrice: r.exitPrice,
}))

// Which adapter reads this file, given the platform the trader chose (an adapter id) — header only.
// -> { kind: 'use', adapter } | { kind: 'mismatch', chosen, detected } | { kind: 'choose', candidates }
//  | { kind: 'summary', summary }  (a NinjaTrader Performance summary, whatever was chosen: never parsed as trades)
//  | { kind: 'unknown', chosen, closest } | { kind: 'unreadable', message }
export function resolveAdapter(text, chosenId = TRADOVATE_ID) {
  const chosen = adapterById(chosenId)
  const det = detectReport(text)
  if (det.kind === 'unreadable') return { kind: 'unreadable', message: det.message }
  if (det.kind === 'summary') return { kind: 'summary', summary: det.summary }
  if (det.kind === 'ambiguous') {
    const pick = det.candidates.find((a) => a.id === chosenId)
    return pick ? { kind: 'use', adapter: pick } : { kind: 'choose', candidates: det.candidates }
  }
  if (det.kind === 'detected') {
    if (!chosen || det.adapter.id === chosen.id) return { kind: 'use', adapter: det.adapter }
    return { kind: 'mismatch', chosen, detected: det.adapter }
  }
  return { kind: 'unknown', chosen, closest: det.closest }
}

// The plan for one file read by one adapter into the current history.
//   meta: { importId, fileName, accountLabel, timeZone }   saveAllowed: the save gate (tests may pass their own)
// -> { kind: 'rejected', parsed }                   problems in the file (nothing saved)
//  | { kind: 'empty', parsed }                      the right headings, no trade
//  | { kind: 'preview', parsed, adapter, records, overlap, decision, recon }   readable, NOT saveable (not validated)
//  | { kind: 'held', parsed, adapter, decision }    validated, but the same activity came from another source
//  | { kind: 'ready', parsed, adapter }             go on to the Lab's import (destination + other-history checks)
export function planImport(state, adapter, text, meta, { saveAllowed = canSave } = {}) {
  const parsed = adapter.parse(text, meta)
  if (!parsed.ok) return { kind: 'rejected', parsed, adapter }
  if (!parsed.lots.length) return { kind: 'empty', parsed, adapter }
  const overlap = crossSourceOverlaps(existingActivity(state), incomingActivity(adapter, parsed))
  const decision = crossSourceDecision(overlap, labelOfId)
  if (!saveAllowed(adapter)) {
    const recon = (parsed.records || []).map(reconcileRecord)
    return { kind: 'preview', parsed, adapter, records: parsed.records || [], overlap, decision, recon }
  }
  if (decision.hold) return { kind: 'held', parsed, adapter, decision }
  return { kind: 'ready', parsed, adapter }
}
