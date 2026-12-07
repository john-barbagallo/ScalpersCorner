// CSV round trips that MAY be offered to the Journal — PURE (no React/network/storage). Part of the Lab's import graph,
// so it must stay free of any cloud or journal module (src/test/review-privacy.test.js). It only describes trips; the
// Journal side (src/journal/csvSync.js, outside the Lab) matches them against the Journal and writes, and only when
// the trader confirms.
//
// Eligible = the whole history RECONCILES (recon.ok) and the round trip is complete (flat to flat) and NOT
// provisional. Everything else is listed with a reason and never offered:
//   - reconciliation failed  -> nothing is eligible (a failed reconciliation blocks every conclusion, here too)
//   - provisional            -> same-second ordering / a reconstruction doubt (trip.flags)
// Trips the imported files cannot prove complete (see completeness): a trip on the first or last trading day of a
// covered period is offered only after the trader's explicit flat check (owner override 2026-10-20); a trip spanning
// periods or carried in from an uncovered day is never offered.
//
// Identity (account-scoped, contract-aware): syncId = 'csv-' + SHA-256('csvsync-v1' | account label | contract |
// opening fill id), first 40 hex characters. A fill id is NOT assumed to be unique across accounts or contracts: the
// same number under another label or contract is another id. Within one stream a complete trip's opening fill is its
// own (a reversal fill closes one trip and opens the next, which then has a different opening fill), so the same trade
// has the same id in every CSV that contains all of it — repeated and overlapping imports, other tabs.

import { sha256Hex } from './sha256.js'
import { tradingDayOf } from './time.js'
import { lotUid } from './reconstruct.js'
import { adapters, canSave } from '../import/registry.js'
import { csvSourceForPlatform, journalSyncEnabledFor } from '../journal/csvSources.js'
import { platformOfFillId } from '../import/identity.js'
import { ntJournalEvidence, sourceAccountRef } from './ntJournalEvidence.js'
// saveable adapters with a Journal record kind AND whose Journal sync is switched on (csvSources.js NT_JOURNAL_SYNC_ENABLED)
const validatedJournalPlatforms = () => adapters().filter((a) => canSave(a) && a.platform !== 'tradovate' && csvSourceForPlatform(a.platform) && journalSyncEnabledFor(a.platform)).map((a) => a.platform)

const ID = /^\d+$/
// JSON encoding of the parts: unambiguous for any label text (no separator character can make two inputs collide)
export const syncIdOf = (trip) => 'csv-' + sha256Hex(JSON.stringify(['csvsync-v1', String(trip.accountLabel), String(trip.symbol), String(trip.legs[0].id)])).slice(0, 40)

// A deterministic fingerprint of what the Journal record would assert about the trade (fills, contract, direction,
// quantities, prices in ticks, times, gross). A later CSV that changes any of it gives a different fingerprint, which
// the Journal side reports as a conflict — a stored record is never rewritten.
export function tripFingerprint(trip) {
  const legs = trip.legs.map((l) => `${l.id}:${l.side}:${l.qty}:${l.priceTicks}:${l.ms}`).join(',')
  return [trip.symbol, trip.direction, trip.qty, trip.maxPosition, trip.grossCents, trip.entryMs, trip.exitMs, legs].join('|')
}

// Which trips the imported files PROVE complete, which need the trader's flat check, and which stay blocked
// (final review 2026-10-19; same-day owner override 2026-10-20). A Performance CSV lists CLOSED lots only and does not
// state its export range, so on its own it can never show (a) a position already open when the export range starts
// or (b) a runner still open when the file was downloaded — both can make smaller trips look complete.
//   - Covered periods are built per account label AND CONTRACT from each import's lot CLOSING times only (an earlier
//     ENTRY of a multi-day lot never extends coverage over a missing day; another contract never extends this one);
//     overlapping imports merge (lotImports: every import that contained a lot, duplicates included).
//   - PROVEN: the trip lies in one period and its entry and exit trading days are strictly inside the period's first
//     and last trading day — the files show the position before and after it.
//   - CHECK (owner flat check): the trip lies in one period but enters on its FIRST trading day (needs "start": the
//     export range began before the period's first entry and no position was open before it) and/or exits on its
//     LAST trading day (needs "end": no open position when the period's last file was downloaded). Nothing is
//     assumed: the trip is offered only after the trader confirms those facts for this account label, contract and
//     these files (src/ui/JournalSync.jsx); the record states the basis.
//   - BLOCKED ('export-edge'): the trip's closes are not inside one period (an export missing between them), or it
//     enters before the period's first trading day; and every START check of a period whose earliest trip entered
//     before its first trading day (the data itself shows a position carried in, so "flat at the start" is false).
// Residual (disclosed): a position whose other lots are outside every imported file cannot be seen in Performance data.
// Check key (Review V2 flat-boundary fix, 2026-11-15): an answer belongs to the exact statements it was given to. The
// key names the account label, contract, the period's first and last close, the files that hold those boundary closes
// (startIds + endIds) and, when one is open, the Lab history (the evaluation) — so an answer never reaches another
// evaluation, account label, contract, boundary or boundary file. A file whose every row in the period is ALREADY in a
// boundary file (an older or partial re-export of an interior day) adds no evidence and keeps the key. When any other
// file holds a row the boundary files do not (a new trade, a runner, an earlier entry — or a sign that the boundary
// export itself is missing rows), the key falls back to every file of the period (the pre-fix rule) and the question
// is asked again (financial review M1, 2026-11-15).
// legacyKey: the pre-fix key (every file of the period, no history) — an answer stored under it was given to exactly
// this evidence, so the App moves it to the new key once (never copies it between histories).
// -> { cls: Map(tripKey -> 'proven'|'check'|'blocked'), groups: Map(key -> group), tripGroup: Map(tripKey -> check) }
function completeness(trips, lots, lotImports, historyId = null) {
  const byImport = new Map() // importId + stream -> { stream, id, from, to } over lot closing times
  for (const l of lots || []) {
    const close = Math.max(Number(l.buyMs), Number(l.sellMs))
    if (!Number.isFinite(close)) continue
    const ids = (lotImports && lotImports[lotUid(l)]) || (l.source && l.source.importId ? [l.source.importId] : [])
    const stream = l.accountLabel + '::' + l.symbol
    for (const id of ids) {
      const k = id + '::' + stream
      const cur = byImport.get(k)
      if (!cur) byImport.set(k, { stream, id, from: close, to: close })
      else { cur.from = Math.min(cur.from, close); cur.to = Math.max(cur.to, close) }
    }
  }
  const periods = new Map() // stream -> merged [{ a, b, firstDay, lastDay, ids, startIds, endIds }]
  for (const x of byImport.values()) { if (!periods.has(x.stream)) periods.set(x.stream, []); periods.get(x.stream).push(x) }
  for (const [k, list] of periods) {
    list.sort((p, q) => p.from - q.from)
    const merged = []
    for (const x of list) {
      const m = merged[merged.length - 1]
      if (m && x.from <= m.b) { m.b = Math.max(m.b, x.to); m.parts.push(x) } else merged.push({ a: x.from, b: x.to, parts: [x] })
    }
    periods.set(k, merged.map((m) => ({
      a: m.a, b: m.b, firstDay: tradingDayOf(m.a), lastDay: tradingDayOf(m.b),
      ids: [...new Set(m.parts.map((x) => x.id))].sort(),
      startIds: [...new Set(m.parts.filter((x) => x.from === m.a).map((x) => x.id))].sort(), // file(s) holding the first close
      endIds: [...new Set(m.parts.filter((x) => x.to === m.b).map((x) => x.id))].sort(), // file(s) holding the last close
    })))
  }
  // per period: the earliest ENTRY of any lot closing inside it (a lot whose trip spans two periods included). An
  // entry before the period's first trading day is a position the data shows was carried in (financial review
  // 2026-10-20): the start check of that period is then false and never asked.
  const firstEntry = new Map()
  for (const l of lots || []) {
    const close = Math.max(Number(l.buyMs), Number(l.sellMs)), entry = Math.min(Number(l.buyMs), Number(l.sellMs))
    if (!Number.isFinite(close) || !Number.isFinite(entry)) continue
    const p = (periods.get(l.accountLabel + '::' + l.symbol) || []).find((q) => close >= q.a && close <= q.b)
    if (p) firstEntry.set(p, Math.min(firstEntry.get(p) ?? Infinity, entry))
    // a lot ENTERED inside a period that closes AFTER it: the data shows a position still open at the period's end, so
    // "no remaining position" is false and never asked (combined financial review L1, 2026-10-20)
    for (const q of periods.get(l.accountLabel + '::' + l.symbol) || []) if (entry <= q.b && close > q.b && tradingDayOf(entry) >= q.firstDay) q.openAtEnd = true
  }
  const cls = new Map(), tripGroup = new Map(), groups = new Map(), byPeriod = new Map()
  const placed = []
  for (const t of trips) {
    const ps = periods.get(t.accountLabel + '::' + t.symbol) || []
    const closes = t.legs.filter((l) => (l.side === 'buy') !== (t.direction === 'long')).map((l) => l.ms)
    const firstClose = closes.length ? Math.min(...closes) : t.exitMs
    const p = ps.find((q) => firstClose >= q.a && t.exitMs <= q.b)
    if (!p) { cls.set(t.tripKey, 'blocked'); continue }
    const entryDay = tradingDayOf(t.entryMs), exitDay = tradingDayOf(t.exitMs)
    if (entryDay < p.firstDay) { cls.set(t.tripKey, 'blocked'); placed.push({ t, p, carried: true }); continue }
    placed.push({ t, p, needsStart: entryDay === p.firstDay, needsEnd: exitDay === p.lastDay })
  }
  for (const { t, p } of placed) firstEntry.set(p, Math.min(firstEntry.get(p) ?? Infinity, t.entryMs))
  for (const x of placed) {
    if (x.carried) continue
    const { t, p, needsStart, needsEnd } = x
    if (!needsStart && !needsEnd) { cls.set(t.tripKey, 'proven'); continue }
    const fe = firstEntry.get(p)
    if (needsStart && tradingDayOf(fe) < p.firstDay) { cls.set(t.tripKey, 'blocked'); continue } // the data shows a carried position
    if (needsEnd && p.openAtEnd) { cls.set(t.tripKey, 'blocked'); continue } // the data shows a position open past the end
    const legacyKey = ['flat-v1', t.accountLabel, t.symbol, p.a, p.b, p.ids.join('+')].join('|')
    let g = byPeriod.get(legacyKey)
    if (!g) {
      g = {
        key: null, legacyKey, accountLabel: t.accountLabel, symbol: t.symbol, firstDay: p.firstDay, lastDay: p.lastDay, firstEntryMs: fe, firstCloseMs: p.a, lastCloseMs: p.b,
        startImportIds: p.startIds, endImportIds: p.endIds, importIds: p.ids, needsStart: false, needsEnd: false, trips: 0, period: p, held: [],
      }
      byPeriod.set(legacyKey, g)
    }
    g.needsStart = g.needsStart || needsStart
    g.needsEnd = g.needsEnd || needsEnd
    g.trips += 1
    g.held.push(t)
    cls.set(t.tripKey, 'check')
    tripGroup.set(t.tripKey, { group: g, needsStart, needsEnd })
  }
  const importsOf = (uid) => (lotImports && lotImports[uid]) || []
  for (const g of byPeriod.values()) {
    const p = g.period
    const boundary = [...new Set([...p.startIds, ...p.endIds])].sort()
    const inBoundary = (ids) => ids.some((id) => boundary.includes(id))
    let narrow = boundary.length < p.ids.length
    if (narrow) {
      // every row of this account label + contract that closes in the period is in a boundary file: the other files only
      // repeat rows the boundary files already hold (no new trade, row or earlier entry; no sign of a partial export)
      for (const l of lots || []) {
        if (l.accountLabel !== g.accountLabel || l.symbol !== g.symbol) continue
        const close = Math.max(Number(l.buyMs), Number(l.sellMs))
        if (!(close >= p.a && close <= p.b)) continue
        if (!inBoundary(importsOf(lotUid(l)))) { narrow = false; break }
      }
    }
    // and (belt and braces) every row of every trade the check covers is in a boundary file
    if (narrow) narrow = g.held.every((t) => (t.lotUids || []).length > 0 && t.lotUids.every((u) => inBoundary(importsOf(u))))
    const files = narrow ? boundary : p.ids
    g.key = ['flat-v1', g.accountLabel, g.symbol, p.a, p.b, files.join('+')].join('|') + (historyId ? '|h:' + historyId : '')
    g.boundaryOnly = narrow
    delete g.period
    delete g.held
    groups.set(g.key, g)
  }
  for (const [tripKey, x] of tripGroup) tripGroup.set(tripKey, { key: x.group.key, needsStart: x.needsStart, needsEnd: x.needsEnd })
  return { cls, groups, tripGroup }
}

// A fill held by more than one trip is allowed only at a reversal inside one stream (the crossing fill closes one trip
// and opens the next). Any other sharing -- the same fill id under two account labels or contracts with different
// pairs -- makes every trip holding it NOT eligible (its identity and size cannot be trusted).
function sharedFillTrips(trips) {
  const byFill = new Map()
  for (const t of trips) for (const id of new Set(t.legs.map((l) => String(l.id)))) { if (!byFill.has(id)) byFill.set(id, []); byFill.get(id).push(t) }
  const bad = new Set()
  for (const [id, holders] of byFill) {
    if (holders.length < 2) continue
    const sameStream = holders.length === 2 && holders[0].accountLabel === holders[1].accountLabel && holders[0].symbol === holders[1].symbol
    const reversal = sameStream &&
      holders.some((h) => String(h.legs[0].id) === id && h.reversalIn) && holders.some((h) => String(h.legs[h.legs.length - 1].id) === id && h.reversalOut)
    if (!reversal) for (const h of holders) bad.add(h.tripKey)
  }
  return bad
}

// lab = deriveLab(state) (its lots give the covered periods);
// meta = { historyId, readOnly, lotImports: state.lotImports, imports: state.imports (file names for the flat check),
//          state: the saved history itself (NinjaTrader Executions: proven spans + identity, review/ntJournalEvidence.js) }
// -> { reconciled, historyId, readOnly,
//      candidates: [...]  PROVEN complete by the imported files (completeness: { basis: 'covered-days' })
//      pending: [...]     the same shape + check: { key, needsStart, needsEnd } — offered only after the flat check
//      checks: [group]    one per account label + contract + covered period: what to confirm, with times and files
//      ineligible: [{ tripKey, symbol, accountLabel, exitMs, reason }]
//      watch: [...]       the same shape for ineligible trips with readable fill ids (never offered): the Journal side
//                         compares them with stored records, so a trade stored earlier that a later file now reads
//                         differently (a runner or carry revealed by the next day's file) is a conflict to review }
export function journalCandidates(lab, meta = {}) {
  // platforms whose round trips may become Journal records: validated adapters with a Journal record kind (tests may
  // pass meta.journalPlatforms to exercise the path; the app never does)
  const journalPlatforms = Array.isArray(meta.journalPlatforms) ? meta.journalPlatforms : validatedJournalPlatforms()
  const out = { reconciled: Boolean(lab && lab.recon && lab.recon.ok), historyId: meta.historyId || null, readOnly: Boolean(meta.readOnly), candidates: [], pending: [], checks: [], ineligible: [], watch: [] }
  const trips = (lab && lab.trips) || []
  const { cls, groups, tripGroup } = completeness(trips, lab && lab.lots, meta.lotImports, meta.historyId || null)
  const shared = sharedFillTrips(trips)
  // NinjaTrader Executions: completeness from the export's own Position column, identity confidence per fill, disputes
  const nt = trips.some((t) => t.platform === 'ninjatrader') ? ntJournalEvidence(meta.state, trips) : null
  const used = new Set()
  for (const t of trips) {
    const base = { tripKey: t.tripKey, symbol: t.symbol, accountLabel: t.accountLabel, direction: t.direction, qty: t.qty, exitMs: t.exitMs }
    if (!out.reconciled) { out.ineligible.push({ ...base, reason: 'reconciliation-failed' }); continue }
    // V2.3 / Slice 2: a round trip read from another platform stays in the Review and analytics; it is offered to the
    // Journal ONLY when that platform's adapter is VALIDATED and has a Journal record kind (journal/csvSources.js:
    // NinjaTrader Executions -> 'ninjatrader-csv'). Today no other adapter is validated, so none is offered. Listed with
    // its reason, never relabelled as Tradovate.
    if (t.platform && !journalPlatforms.includes(t.platform)) { out.ineligible.push({ ...base, reason: 'other-platform', platform: t.platform }); continue }
    const ids = [...new Set(t.legs.map((l) => String(l.id)))]
    const c = cls.get(t.tripKey) || 'blocked'
    // the first reason that applies is shown; an unreadable fill id also keeps the trip out of the watch list
    const pre = t.provisional ? 'provisional' : shared.has(t.tripKey) ? 'shared-fill' : null
    // every fill id must be the trip's OWN platform's: Tradovate's bare digits, or 'ninjatrader:<ID>' (import/identity.js)
    const idOk = (x) => (t.platform ? platformOfFillId(x) === t.platform : ID.test(x))
    if (!t.legs.length || !ids.every(idOk)) { out.ineligible.push({ ...base, reason: pre || 'fill-ids' }); continue }
    const shape = {
      ...base,
      syncId: syncIdOf(t),
      openFillId: String(t.legs[0].id),
      closeFillId: String(t.legs[t.legs.length - 1].id),
      fingerprint: tripFingerprint(t),
      fillIds: ids, // execution order, each fill once (as broker round trips store them: first = opening, last = closing)
      maxPosition: t.maxPosition,
      entryMs: t.entryMs,
      entryAvg: t.entryAvg,
      exitAvg: t.exitAvg,
      grossCents: t.grossCents,
      tickValueCents: t.tickValueCents,
      openingFills: t.openingFills,
      closingFills: t.closingFills,
      legs: t.legs.length,
      reversalIn: Boolean(t.reversalIn),
      reversalOut: Boolean(t.reversalOut),
      atExportEdge: c === 'check', // true for a same-day trade the files alone do not prove (its basis says how it passed)
      tradingDay: t.tradingDay,
      // provenance: which imported file(s) and lines the trade was read from (the file's SHA-256, never its content)
      sources: (t.sourceLines || []).map((s) => ({ importId: s.importId, line: s.line })),
      ...(t.platform ? { platform: t.platform } : {}), // Tradovate candidates keep their exact shape
    }
    if (t.platform === 'ninjatrader') {
      // never through the Performance CSV's covered-days / flat-check route: a NinjaTrader trip is complete only when its
      // fills are exactly one flat-to-flat span the export's Position column proves (review/ntJournalEvidence.js)
      const span = nt && nt.spanOf(t)
      const identity = nt && nt.identityOf(t)
      const dispute = nt && nt.disputeOf(t)
      const ntReason = pre || (dispute ? 'identity-conflict' : !span ? 'not-position-proven' : !identity ? 'identity-unknown' : null)
      const ntShape = { ...shape, atExportEdge: false, ...(identity ? { identity } : {}), ...(span ? { sourceAccount: sourceAccountRef(span.fileAccount), provenBy: { importId: span.importId, fileName: span.fileName }, timeZone: span.timeZone } : {}) }
      if (ntReason) { out.ineligible.push({ ...base, reason: ntReason, platform: t.platform, ...(dispute ? { disputedBy: dispute.fileName } : {}) }); out.watch.push({ ...ntShape, atExportEdge: true, reason: ntReason }); continue }
      out.candidates.push({ ...ntShape, completeness: { basis: 'source-position', verifiedBy: 'source', brokerVerified: false, importId: span.importId } })
      continue
    }
    const reason = pre ||
      // reconstruct.js marks the first/last trip of each contract in ALL the data: never proven by the files alone
      (c === 'blocked' || (c === 'proven' && t.atExportEdge) ? 'export-edge' : null)
    if (reason) { out.ineligible.push({ ...base, reason }); out.watch.push({ ...shape, atExportEdge: true, reason }); continue }
    if (c === 'proven') out.candidates.push({ ...shape, completeness: { basis: 'covered-days' } })
    else { const g = tripGroup.get(t.tripKey); used.add(g.key); out.pending.push({ ...shape, check: g }) }
  }
  const nameOf = new Map((meta.imports || []).map((i) => [i.importId || i.id, i.fileName]))
  const files = (ids) => ids.map((id) => nameOf.get(id) || 'an imported file')
  // middleFiles: the period's files that hold no boundary close (named so Review can say why an answer still applies)
  for (const g of groups.values()) {
    if (used.has(g.key)) out.checks.push({ ...g, startFiles: files(g.startImportIds), endFiles: files(g.endImportIds), middleFiles: files(g.importIds.filter((id) => !g.startImportIds.includes(id) && !g.endImportIds.includes(id))) })
  }
  out.fileNames = Object.fromEntries(nameOf)
  out.checks.sort((a, b) => a.firstEntryMs - b.firstEntryMs || (a.key < b.key ? -1 : 1))
  out.pending.sort((a, b) => a.exitMs - b.exitMs || (a.syncId < b.syncId ? -1 : 1))
  out.candidates.sort((a, b) => a.exitMs - b.exitMs || (a.syncId < b.syncId ? -1 : 1))
  return out
}
