// Trade Review Lab — matched lots -> fills -> completed round trips. PURE, deterministic.
//
// The layers are kept distinct (never interchangeable):
//   1. CSV source row          — kept verbatim on each lot (lot.source)
//   2. matched lot             — one buy fill vs one sell fill for qty (a Performance row)
//   3. fill                    — rebuilt by merging lots that share a fill id (qty summed)
//   4. leg / partial exit      — the part of a fill inside one round trip (a fill crossing flat = two legs)
//   5. completed round trip    — a flat -> ... -> flat cycle on ONE account + ONE contract
//   6. trade idea              — only ever user-confirmed (ideas.js), never built here
//
// Position boundaries come from the fills the report itself names: a fill's full quantity is the sum of the
// lots it appears on, so the position path is the real one for every fill whose contracts were all closed
// inside the exported range. Whatever cannot be supported is FLAGGED, never guessed.

import { pairCycles } from './fifo.js'
import { compareIds } from './performance.js'
import { tradingDayOf, etCalendarDayOf } from './time.js'
import { platformOfLot } from '../import/identity.js'

export const lotUid = (lot) => `${lot.accountLabel}::${lot.lotKey}`
const streamKey = (lot) => `${lot.accountLabel}::${lot.symbol}`

// Merge one stream's lots into fills. A fill id that disagrees with itself (side, price, time) is a conflict.
function lotsToFills(lots, issues, account, symbol) {
  const byId = new Map()
  let conflict = false
  const add = (lot, id, side, price, ms, tie) => {
    const priceTicks = Math.round(price / lot.tick)
    const f = byId.get(id)
    // tie: a fill's place inside its own second as the SOURCE proved it (NinjaTrader's Position column); absent for
    // Tradovate, whose same-second order stays the fill-id order (unchanged)
    if (!f) { byId.set(id, { id, side, priceTicks, ms, qty: lot.qty, lotUids: [lotUid(lot)], ...(tie != null ? { tie } : {}) }); return }
    if (f.side !== side || f.priceTicks !== priceTicks || f.ms !== ms) {
      conflict = true
      issues.push({
        kind: 'fill-conflict', severity: 'error', account, symbol,
        message: `fill ${id} appears with different side/price/time on lines ${lot.source.line} and earlier rows — this contract's trades are not reconstructed`,
      })
      return
    }
    f.qty += lot.qty
    f.lotUids.push(lotUid(lot))
  }
  for (const lot of lots) {
    add(lot, lot.buyFillId, 'buy', lot.buyPrice, lot.buyMs, lot.buyTie)
    add(lot, lot.sellFillId, 'sell', lot.sellPrice, lot.sellMs, lot.sellTie)
  }
  const fills = [...byId.values()].sort((a, b) => a.ms - b.ms || (a.tie ?? 0) - (b.tie ?? 0) || compareIds(a.id, b.id))
  return { fills, conflict }
}

// Build round trips from (already de-duplicated) lots.
// -> { trips, issues, lotTrip: { [lotUid]: tripKey } }
export function buildTrades(lots) {
  const issues = []
  const trips = []
  const lotTrip = {}

  const streams = new Map()
  for (const lot of lots || []) {
    const k = streamKey(lot)
    if (!streams.has(k)) streams.set(k, [])
    streams.get(k).push(lot)
  }

  for (const [, sLots] of [...streams.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const { accountLabel: account, symbol, tick, tickValueCents } = sLots[0]
    // V2.3: one contract's fills from two platforms cannot be put in one order (their ids and clocks are independent):
    // refused, never interleaved. The import path holds such a file before it is saved; this is the last line.
    const platforms = [...new Set(sLots.map(platformOfLot))]
    if (platforms.length > 1) {
      issues.push({ kind: 'mixed-platforms', severity: 'error', account, symbol, message: `${symbol} on ${account} has fills from ${platforms.join(' and ')} — one contract's trades are never rebuilt from two platforms` })
      continue
    }
    const { fills, conflict } = lotsToFills(sLots, issues, account, symbol)
    if (conflict) continue

    // same-second opposite-side fills: their relative order is decided by fill id, so any trip containing
    // one is PROVISIONAL (the source cannot prove which came first).
    const tieIds = new Set()
    for (let i = 0; i < fills.length; i++) {
      for (let j = i + 1; j < fills.length && fills[j].ms === fills[i].ms; j++) {
        if (fills[j].side !== fills[i].side) { tieIds.add(fills[i].id); tieIds.add(fills[j].id) }
      }
    }

    const { cycles, open } = pairCycles(fills)
    if (open) {
      issues.push({
        kind: 'open-position', severity: 'error', account, symbol,
        message: `${symbol} does not return to flat — its last position is incomplete in this report`,
      })
    }

    const streamTrips = []
    let prevIds = null
    for (const c of cycles) {
      const long = c.dir === 'long'
      let buyQ = 0, buyN = 0, sellQ = 0, sellN = 0, pos = 0, maxPos = 0
      const openIds = [], closeIds = []
      for (const l of c.legs) {
        if (l.side === 'buy') { buyQ += l.qty; buyN += l.qty * l.priceTicks; pos += l.qty } else { sellQ += l.qty; sellN += l.qty * l.priceTicks; pos -= l.qty }
        maxPos = Math.max(maxPos, Math.abs(pos))
        const opening = (l.side === 'buy') === long
        const list = opening ? openIds : closeIds
        if (!list.includes(l.id)) list.push(l.id)
      }
      const qty = long ? buyQ : sellQ
      const fillIds = [...new Set(c.legs.map((l) => l.id))]
      const first = c.legs[0], last = c.legs[c.legs.length - 1]
      const trip = {
        tripKey: `${account}|${symbol}|${first.id}|${last.id}`,
        accountLabel: account,
        symbol,
        direction: c.dir,
        tick,
        tickValueCents,
        qty,
        maxPosition: maxPos,
        entryMs: first.ms,
        exitMs: last.ms,
        entryAvg: ((long ? buyN : sellN) / qty) * tick,
        exitAvg: ((long ? sellN : buyN) / qty) * tick,
        grossCents: (sellN - buyN) * tickValueCents,
        legs: c.legs.map((l) => ({ ...l, price: l.priceTicks * tick })),
        fillIds,
        openingFills: openIds.length,
        closingFills: closeIds.length,
        reversalIn: !!(prevIds && prevIds.has(first.id)),
        reversalOut: false,
        tieOrdered: fillIds.some((id) => tieIds.has(id)),
        lotUids: [],
        reportedPnlCents: 0, // null once any of its rows comes from a report that states no P&L (V2.3)
        ...(platforms[0] !== 'tradovate' ? { platform: platforms[0] } : {}),
        sourceLines: [],
        tradingDay: tradingDayOf(last.ms),
        entryTradingDay: tradingDayOf(first.ms),
        calendarDayEt: etCalendarDayOf(last.ms),
        crossesSession: tradingDayOf(first.ms) !== tradingDayOf(last.ms),
        crossesMidnight: etCalendarDayOf(first.ms) !== etCalendarDayOf(last.ms),
        provisional: false,
        flags: [], // reconstruction doubts -> provisional
        notes: [], // disclosures (export edges, exits on several days)
        exitsSpanDays: false,
        atExportEdge: false,
      }
      if (trip.reversalIn && streamTrips.length) streamTrips[streamTrips.length - 1].reversalOut = true
      prevIds = new Set(fillIds)
      streamTrips.push(trip)
    }

    // Attribute every lot to exactly one trip: the trip holding BOTH its fills inside its time span.
    // Indexed by fill id (same candidates, same order as scanning every trip) so a long history stays linear —
    // equivalence with the original scan is tested against a frozen copy (src/review/reconstruct-perf.test.js).
    const tripsByFill = new Map()
    const fillSets = streamTrips.map((t) => new Set(t.fillIds))
    streamTrips.forEach((t, i) => { for (const id of fillSets[i]) { if (!tripsByFill.has(id)) tripsByFill.set(id, []); tripsByFill.get(id).push(i) } })
    for (const lot of sLots) {
      const hits = (tripsByFill.get(lot.buyFillId) || []).filter((i) => fillSets[i].has(lot.sellFillId))
        .map((i) => streamTrips[i]).filter((t) => lot.entryMs >= t.entryMs && lot.exitMs <= t.exitMs)
      if (hits.length !== 1) {
        issues.push({
          kind: 'lot-unassigned', severity: 'error', account, symbol,
          message: `row on line ${lot.source.line} (${lot.lotKey}) maps to ${hits.length} reconstructed trips — reconstruction cannot be trusted for ${symbol}`,
        })
        continue
      }
      const t = hits[0]
      t.lotUids.push(lotUid(lot))
      t.reportedPnlCents = t.reportedPnlCents == null || lot.reportedPnlCents == null ? null : t.reportedPnlCents + lot.reportedPnlCents
      t.sourceLines.push({ importId: lot.source.importId, fileName: lot.source.fileName, line: lot.source.line })
      lotTrip[lotUid(lot)] = t.tripKey
      if (lot.directionFromIdOrder) t.flags.push(`line ${lot.source.line}: same-second lot, direction from fill-id order`)
    }

    // rows assigned to each trip, summed once per stream (integer cents / contracts: order-independent)
    const assigned = new Map()
    for (const l of sLots) {
      const k = lotTrip[lotUid(l)]
      if (k === undefined) continue
      const a = assigned.get(k) || { gross: 0, qty: 0 }
      a.gross += l.grossCents
      a.qty += l.qty
      assigned.set(k, a)
    }
    for (const t of streamTrips) {
      const lotGross = assigned.get(t.tripKey)?.gross ?? 0
      const lotQty = assigned.get(t.tripKey)?.qty ?? 0
      if (lotGross !== t.grossCents || lotQty !== t.qty) {
        t.flags.push('reconstructed gross/qty differs from the rows assigned to it')
        issues.push({
          kind: 'trip-mismatch', severity: 'error', account, symbol,
          message: `trip ${t.tripKey}: rows sum to ${lotGross / 100} USD / ${lotQty} contracts, reconstruction gives ${t.grossCents / 100} USD / ${t.qty}`,
        })
      }
      if (t.tieOrdered) t.flags.push('same-second fills on opposite sides — order taken from fill ids (provisional)')
      t.provisional = t.flags.length > 0
      // Disclosures (not reconstruction doubts, so not "provisional"):
      const closeDays = new Set(t.legs.filter((l) => (l.side === 'buy') !== (t.direction === 'long')).map((l) => tradingDayOf(l.ms)))
      t.exitsSpanDays = closeDays.size > 1
      if (t.exitsSpanDays) t.notes.push('partial exits fall on different trading days — all P&L is counted on the final exit day')
      t.sourceLines.sort((a, b) => a.line - b.line)
    }
    // A fill's size is the sum of its rows IN THIS DATA: a position already open when the export starts, or
    // still open when it ends, can look smaller (and flat) at the edges. The report cannot show it, so the
    // first and last round trip of each contract are marked.
    if (streamTrips.length) {
      streamTrips[0].atExportEdge = true
      streamTrips[0].notes.push('first trade of this contract in the data — if a position was open at the export start, it may be truncated')
      const last = streamTrips[streamTrips.length - 1]
      last.atExportEdge = true
      last.notes.push('last trade of this contract in the data — contracts closed after the export end are not included')
    }
    trips.push(...streamTrips)
  }

  trips.sort((a, b) => a.entryMs - b.entryMs || (a.tripKey < b.tripKey ? -1 : a.tripKey > b.tripKey ? 1 : 0))
  return { trips, issues, lotTrip }
}

// tripKey -> trip on a NULL-PROTOTYPE object, so a key that names a built-in ("constructor", "toString") from
// a loaded review package can never resolve to a phantom trip.
export function indexTrips(trips) {
  const m = Object.create(null)
  for (const t of trips) m[t.tripKey] = t
  return m
}
