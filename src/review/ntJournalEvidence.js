// NinjaTrader Executions -> cloud Journal: what the SAVED history proves about each reconstructed round trip. PURE (no
// React, storage or network). Part of the Lab's import graph (review/journalCandidates.js), so it imports only pure modules.
//
// A NinjaTrader Executions export states the account POSITION after every execution. The adapter cuts each contract's
// fills into flat-to-flat spans that this column proves (flat before the span's first fill, flat after its last one,
// every step adding up — import/adapters/ninjatraderExecutions.js). So, unlike a Tradovate Performance CSV (closed lots
// only, no export range), a NinjaTrader round trip does not need a later export or a flat check to be known complete:
//   source-position  the trip lies inside one proven flat-to-flat span of a saved export, and the history's round trips
//                    in that span hold exactly its fills (a reversal splits one span into two round trips). Source-stated (the
//                    export's own Position column), never broker-verified; the record says which export proved it.
// A NinjaTrader trip that is not exactly one such span is never offered (it is listed with its reason).
//
// Identity confidence is carried, per fill, from the saved history (import/executionIdentity.js fillProvenance):
//   native-id    the same execution ID with the same economics in 2+ saved exports
//   fingerprint  seen in one export so far
//   manual       the trader reconciled it (a re-numbered ID linked to it, or added as a different execution)
// The trip's level is the weakest of its fills; the counts per level go into the record. Nothing is "broker-verified".
//
// Disputed fills: while ANY span of a newer export is held in the Lab (same ID with other values, saved fills paired
// differently, a possibly re-numbered or ambiguous execution), every saved fill it may refer to is disputed — and every
// saved trip holding one is held here too: never offered to the Journal while the hold is open.

import { fillProvenance, heldExecutions, readImport, isExecutionImport, weakest, savedFills, executionFingerprint, PROVENANCE } from '../import/executionIdentity.js'

const keyOf = (ids) => [...new Set(ids.map(String))].sort().join(',')

// the file's own Account column, shown ON THIS DEVICE (Journal sync) so it is never mistaken for the destination label:
// its last 4 characters. Nothing derived from it goes into the cloud record (security review M1: the label is in the record,
// and NinjaTrader account ids are short, so even a tail + hash would let the full id be recovered).
export function sourceAccountRef(fileAccount) {
  if (fileAccount == null || fileAccount === '') return null
  const s = String(fileAccount)
  return { tail: s.length > 4 ? '…' + s.slice(-4) : s }
}

// state: the Lab's saved trading history (imports with their verbatim files, lots, identityLinks); trips: its round trips
// -> { spanOf(trip) -> { importId, fileName, fileAccount } | null, identityOf(trip) -> { level, fills } | null,
//      disputeOf(trip) -> reason | null }
export function ntJournalEvidence(state, trips) {
  if (!state || !Array.isArray(state.imports) || !state.imports.some(isExecutionImport)) return null
  const lots = state.lots || {}
  // every proven flat-to-flat span of every saved NinjaTrader Executions export: its fill set, and each fill's span. A span
  // may hold several round trips — a reversal crosses zero inside it (Position "1 L" -> "1 S") without going flat.
  const spans = new Map(), spanOfFill = new Map()
  for (const imp of state.imports) {
    const r = readImport(imp)
    if (!r) continue
    for (const seg of r.parsed.segments || []) {
      const k = imp.accountLabel + '::' + seg.symbol + '::' + keyOf(seg.fillIds)
      if (spans.has(k)) continue
      spans.set(k, { key: k, timeZone: imp.timeZone || null, fills: new Set(seg.fillIds.map(String)), lots: new Set(seg.lotKeys.map((lk) => imp.accountLabel + '::' + lk)), importId: imp.importId, fileName: imp.fileName, fileAccount: (r.byFill.get(seg.fillIds[0]) || {}).fileAccount ?? null })
      for (const id of seg.fillIds) {
        const fk = imp.accountLabel + '::' + seg.symbol + '::' + id
        if (!spanOfFill.has(fk)) spanOfFill.set(fk, new Set())
        spanOfFill.get(fk).add(k)
      }
    }
  }
  const tripIds = (t) => [...new Set((t.fillIds || t.legs.map((l) => l.id)).map(String))]
  // the ONE span that holds every fill of the trip (two exports with the same span agree on its key)
  const spanKeyOf = (t) => {
    let keys = null
    for (const id of tripIds(t)) {
      const ks = spanOfFill.get(t.accountLabel + '::' + t.symbol + '::' + id)
      if (!ks) return null
      keys = keys ? new Set([...keys].filter((k) => ks.has(k))) : new Set(ks)
      if (!keys.size) return null
    }
    return keys && keys.size === 1 ? [...keys][0] : null
  }
  // trips: the history's round trips. A trip is proven when it lies in one span AND the history's trips in that span
  // together hold exactly the span's fills AND its matched lots (nothing of the span is missing, nothing outside it is
  // mixed in — financial review L1: fills alone could hide a missing lot)
  const proven = new Map()
  const bySpan = new Map()
  for (const t of trips || []) {
    if (t.platform !== 'ninjatrader') continue
    const k = spanKeyOf(t)
    if (!k) continue
    if (!bySpan.has(k)) bySpan.set(k, [])
    bySpan.get(k).push(t)
  }
  for (const [k, ts] of bySpan) {
    const span = spans.get(k)
    const held = new Set(ts.flatMap(tripIds))
    const heldLots = new Set(ts.flatMap((t) => t.lotUids || []))
    const same = (a, b) => a.size === b.size && [...b].every((x) => a.has(x))
    if (same(held, span.fills) && same(heldLots, span.lots)) for (const t of ts) proven.set(t.tripKey, span)
  }
  const prov = fillProvenance({ ...state, lots })
  // saved fills a newer export disputes (see the header). ANY held span counts while it is held (financial review H1): its
  // conflicting / saved / linked fills, the saved fill an id-changed fill may be, and for an ambiguous fill every saved
  // fill with its fingerprint — an unresolved hold may say the saved trade was not what the history reads (e.g. the newer
  // export's Position column shows the position was not flat where the saved trade ended).
  const disputed = new Map()
  const savedByFp = new Map()
  const fpOf = (label) => { if (!savedByFp.has(label)) { const m = new Map(); for (const sf of savedFills({ ...state, lots }, label).values()) { const k = executionFingerprint(label, sf); if (!m.has(k)) m.set(k, []); m.get(k).push(sf.fillId) } savedByFp.set(label, m) } return savedByFp.get(label) }
  const mark = (label, id, h) => { if (id && !disputed.has(label + '::' + id)) disputed.set(label + '::' + id, { fileName: h.fileName, status: h.segment.status }) }
  for (const h of heldExecutions({ ...state, lots })) {
    for (const f of h.segment.fills) {
      if (f.status === 'conflict' || f.status === 'saved') mark(h.accountLabel, f.fillId, h)
      if (f.status === 'linked' || f.status === 'id-changed') mark(h.accountLabel, f.savedFillId, h)
      if (f.status === 'ambiguous') for (const id of fpOf(h.accountLabel).get(f.fp) || []) mark(h.accountLabel, id, h)
    }
  }
  return {
    spanOf: (t) => proven.get(t.tripKey) || null,
    identityOf: (t) => {
      const fills = { [PROVENANCE.NATIVE_ID]: 0, [PROVENANCE.FINGERPRINT]: 0, [PROVENANCE.MANUAL]: 0 }
      let level = null
      for (const id of new Set((t.fillIds || t.legs.map((l) => l.id)).map(String))) {
        const p = prov.get(t.accountLabel + '::' + id)
        if (!p) return null // a fill the saved history cannot account for: never offered
        fills[p.level]++
        level = level ? weakest(level, p.level) : p.level
      }
      return level ? { level, fills } : null
    },
    disputeOf: (t) => {
      for (const id of new Set((t.fillIds || t.legs.map((l) => l.id)).map(String))) {
        const d = disputed.get(t.accountLabel + '::' + id)
        if (d) return d
      }
      return null
    },
  }
}
