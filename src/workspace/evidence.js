// V2.2 LEGACY-DATA MIGRATION — which pre-workspace records can be attributed to an evaluation ON EVIDENCE. PURE.
//
// Rule (owner directive B): a record without an evalId is associated only when reliable evidence exists — never on its
// date or its account display label alone. Everything else is "Unassigned historical records" until the owner assigns
// it explicitly. Nothing here writes; the proposals are shown, counted and applied only by the owner.
//
// Evidence used:
//   * a CSV Journal entry (source 'tradovate-csv' or 'ninjatrader-csv', namespaced 'ninjatrader:<ID>' fill ids) lists the broker fills it was built from (importedFillIds) and the
//     account label. It is proposed for evaluation E when EVERY one of its fills is in the saved rows of a history on
//     this device linked to E, under that label — and in no history linked to another evaluation (ambiguous -> none).
//   * a day note or a day reflection (kept on this device under "label|day") is proposed for E when the history linked
//     to E has TRADES under that label on that day and no history linked to another evaluation does.
//   * nothing else carries evidence: manual Journal entries, broker drafts, and session declarations, commitments and their assessments stay unassigned until the owner chooses.

import { isEvalId, assignmentId, evalOf, UNASSIGNED } from './evaluations.js'
import { isCsvSourceValue } from '../journal/csvSources.js'

const labelKey = (l) => String(l ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
export const CSV_SOURCE = 'tradovate-csv'

// linked: [{ evalId, fills: Set('label|fillId'), labelDays: Set('label|day') }] — one per linked history on this device
// -> [evalId] the record's evidence points at (0, 1 or more)
function csvMatches(entry, linked) {
  const ids = Array.isArray(entry.importedFillIds) ? entry.importedFillIds.filter((f) => f != null && f !== '') : []
  const label = entry.accountLabel != null ? entry.accountLabel : entry.csvSource && entry.csvSource.accountLabel
  if (!ids.length || label == null) return []
  const k = labelKey(label)
  const full = new Set(), touched = new Set()
  for (const h of linked) {
    if (ids.every((f) => h.fills.has(k + '|' + String(f)))) full.add(h.evalId)
    if (ids.some((f) => h.fills.has(k + '|' + String(f)))) touched.add(h.evalId)
  }
  // fin review LOW: ANY of its fills in another evaluation's history makes it ambiguous
  return full.size === 1 && touched.size === 1 ? [...full] : touched.size > 1 ? [...touched] : []
}

// The cloud records' migration plan. records: { journal: [...], sessions: [...] (docs) }, assignments:
// Map from assignmentMap. -> { proposals: [{ collection, docId, evalId, evidence }], unassigned: [{ collection, docId,
// reason }], owned: n (already carry an evalId), assigned: n (already assigned) }
export function proposeCloud(records, linked, assignments = new Map()) {
  const proposals = [], unassigned = []
  let owned = 0, assigned = 0
  const list = linked.filter((h) => isEvalId(h.evalId))
  for (const col of ['journal', 'sessions']) {
    for (const r of (records && records[col]) || []) {
      if (!r || typeof r.id !== 'string' || !assignmentId(col, r.id)) continue
      if (isEvalId(r.evalId)) { owned++; continue }
      if (evalOf(col, r, assignments) !== UNASSIGNED) { assigned++; continue }
      if (col === 'journal' && isCsvSourceValue(r.source)) {
        const m = csvMatches(r, list)
        if (m.length === 1) { proposals.push({ collection: col, docId: r.id, evalId: m[0], evidence: `csv-fills:${(r.importedFillIds || []).length}` }); continue }
        unassigned.push({ collection: col, docId: r.id, reason: m.length > 1 ? 'ambiguous' : 'no-evidence' })
        continue
      }
      unassigned.push({ collection: col, docId: r.id, reason: 'no-evidence' })
    }
  }
  return { proposals, unassigned, owned, assigned }
}

// Device notes / reflections (ids 'label|day'). -> { proposals: [{ id, evalId }], unassigned: [id] }
export function proposeLocalDays(ids, linked) {
  const proposals = [], unassigned = []
  for (const id of ids || []) {
    const i = typeof id === 'string' ? id.lastIndexOf('|') : -1
    if (i <= 0) { unassigned.push(id); continue }
    const key = labelKey(id.slice(0, i)) + '|' + id.slice(i + 1)
    const hit = new Set(linked.filter((h) => isEvalId(h.evalId) && h.labelDays.has(key)).map((h) => h.evalId))
    if (hit.size === 1) proposals.push({ id, evalId: [...hit][0] })
    else unassigned.push(id)
  }
  return { proposals, unassigned }
}

const centsOf = (r) => (r && r.outcome && typeof r.outcome.pnl === 'number' && Number.isFinite(r.outcome.pnl) ? Math.round(r.outcome.pnl * 100) : null)
const grossOf = (r) => (r && r.roundTrip && typeof r.roundTrip.grossPnl === 'number' && Number.isFinite(r.roundTrip.grossPnl) ? Math.round(r.roundTrip.grossPnl * 100) : null)
// Journal totals per evaluation BEFORE and AFTER applying proposals (the owner sees both, and the sums must match the
// unchanged total). -> { before: Map(evalId|UNASSIGNED -> { records, netCents, grossCents }), after: Map, total }
export function migrationTotals(journal, assignments, proposals) {
  const proposed = new Map(assignments)
  for (const p of proposals) if (p.collection === 'journal') proposed.set(`journal~${p.docId}`, p.evalId)
  const sum = (am) => {
    const m = new Map()
    for (const r of journal || []) {
      const k = evalOf('journal', r, am)
      if (!m.has(k)) m.set(k, { records: 0, netCents: 0, grossCents: 0 })
      const x = m.get(k)
      x.records++
      x.netCents += centsOf(r) || 0
      x.grossCents += grossOf(r) || 0
    }
    return m
  }
  const total = { records: (journal || []).length, netCents: (journal || []).reduce((a, r) => a + (centsOf(r) || 0), 0), grossCents: (journal || []).reduce((a, r) => a + (grossOf(r) || 0), 0) }
  return { before: sum(assignments), after: sum(proposed), total }
}
// every record counted once, and the per-evaluation sums add up to the unchanged total
export function totalsBalance(map, total) {
  let records = 0, netCents = 0, grossCents = 0
  for (const x of map.values()) { records += x.records; netCents += x.netCents; grossCents += x.grossCents }
  return records === total.records && netCents === total.netCents && grossCents === total.grossCents
}
