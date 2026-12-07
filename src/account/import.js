// F2 — journal-import helpers (app side). PURE. Fills → draft journal entries, deduped against what's
// already in the JOURNAL (real trades). Fills stay entirely separate from the Shadow Ledger (paper exam) —
// no shared collection, no crossover. A draft only becomes a journal entry when the owner confirms + annotates.

// fill ids already imported into the journal (entries carry importedFillId).
export function importedFillIds(journalEntries) {
  return (journalEntries || []).map((e) => e && e.importedFillId).filter((v) => v != null)
}

// fills not yet imported (dedupe vs journal + intra-batch), preserving input order.
export function pendingFills(fills, journalEntries) {
  const seen = new Set(importedFillIds(journalEntries))
  const local = new Set()
  const out = []
  for (const f of fills || []) {
    const id = f && f.fillId
    if (id == null || seen.has(id) || local.has(id)) continue
    local.add(id)
    out.push(f)
  }
  return out
}

// round-trip drafts already imported (entries carry importedTripKey).
export function importedTripKeys(journalEntries) {
  return (journalEntries || []).map((e) => e && e.importedTripKey).filter((v) => v != null)
}

// fill ids already inside confirmed round trips (entries carry importedFillIds)
export function importedRoundTripFillIds(journalEntries) {
  const ids = new Set()
  for (const e of journalEntries || []) for (const id of (e && Array.isArray(e.importedFillIds) ? e.importedFillIds : [])) ids.add(String(id))
  return ids
}
// Does a draft share a fill with a confirmed round-trip entry? A fill that CROSSES flat (a reversal: sell 2 while long 1)
// legitimately sits in two consecutive trips — the LAST fill of the closing trip and the FIRST fill of the next one — so
// that boundary fill alone is not an overlap. Any other shared fill is.
function confirmedFillIndex(journalEntries) {
  const byId = new Map() // fill id -> [{ first, last }] of the confirmed entries holding it
  for (const e of journalEntries || []) {
    const ids = e && Array.isArray(e.importedFillIds) ? e.importedFillIds.map(String) : []
    for (const id of ids) {
      if (!byId.has(id)) byId.set(id, [])
      byId.get(id).push({ first: ids[0], last: ids[ids.length - 1], contract: contractOf(e.importedTripKey) })
    }
  }
  return byId
}
// tripKey = contractId:firstFillId:lastFillId — a reversal never changes contract
const contractOf = (tripKey) => (tripKey == null ? null : String(tripKey).split(':')[0])
function overlapsEntry(d, ids, id, e) {
  const first = ids[0], last = ids[ids.length - 1]
  const sameContract = e.contract != null && e.contract === contractOf(d.tripKey)
  const reversalBoundary = sameContract && ids.length > 1 && ((id === first && e.last === id && e.first !== id) || (id === last && e.first === id && e.last !== id))
  return !reversalBoundary
}
function sharesConfirmedFill(d, byId) {
  const ids = Array.isArray(d.fillIds) ? d.fillIds.map(String) : []
  return ids.some((id) => (byId.get(id) || []).some((e) => overlapsEntry(d, ids, id, e)))
}

// the confirmed entries' tripKeys that hold a draft back (same rule as above), for the Account panel's note
export function holdingTripKeys(d, journalEntries) {
  const ids = d && Array.isArray(d.fillIds) ? d.fillIds.map(String) : []
  const keys = []
  for (const e of journalEntries || []) {
    const eids = e && Array.isArray(e.importedFillIds) ? e.importedFillIds.map(String) : []
    if (!eids.length) continue
    const span = { first: eids[0], last: eids[eids.length - 1], contract: contractOf(e.importedTripKey) }
    if (ids.some((id) => eids.includes(id) && overlapsEntry(d, ids, id, span)) && e.importedTripKey != null) keys.push(e.importedTripKey)
  }
  return keys
}

// round-trip drafts not yet imported (dedupe vs journal by tripKey + intra-batch), input order preserved. A draft that
// shares a fill with a confirmed journal entry (other than a reversal's boundary fill) is never offered (fill-pairing
// repair: history that used to be paired across accounts or contracts re-derives into new trips whose fills are already
// in the journal — never import twice).
export function pendingRoundTrips(drafts, journalEntries) {
  const seen = new Set(importedTripKeys(journalEntries))
  const byId = confirmedFillIndex(journalEntries)
  const local = new Set()
  const out = []
  for (const d of Array.isArray(drafts) ? drafts : []) {
    const k = d && d.tripKey
    if (k == null || seen.has(k) || local.has(k)) continue
    if (sharesConfirmedFill(d, byId)) continue
    local.add(k)
    out.push(d)
  }
  return out
}

// drafts held back because some of their fills are already in a confirmed journal entry (shown as a count)
export function overlappingRoundTrips(drafts, journalEntries) {
  const seen = new Set(importedTripKeys(journalEntries))
  const byId = confirmedFillIndex(journalEntries)
  return (Array.isArray(drafts) ? drafts : []).filter((d) => d && d.tripKey != null && !seen.has(d.tripKey) && sharesConfirmedFill(d, byId))
}
