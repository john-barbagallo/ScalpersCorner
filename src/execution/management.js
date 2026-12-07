// EXECUTION INTELLIGENCE V1 — how a position was MANAGED, from its own fills. PURE.
//
// Input: one reconstructed round trip (review/reconstruct.js: legs in time order, each { id, side, qty, priceTicks, ms },
// entryAvg, maxPosition, tick, tickValueCents) and the history's lots (store.js: matched buy/sell pairs with fill ids and
// gross). Everything is EXECUTED quantity and REALIZED money. There is no market path here, so nothing about how far the
// position went against or for the trader while open (MAE / MFE / unrealized exposure) is — or can be — computed.
//
// -> { initialQty, peakQty, tradedQty, scaleIns: [{ atMin, qty, price }], partialExits: [{ atMin, qty, price }],
//      exits, holdMin, firstPartialMin | null, path: [{ atMin, side, qty, price, position }],
//      realizedByExit: [{ fillId, atMin, qty, grossCents }] | null, pointsPerContract, ticksPerContract, scaled }

export function tripManagement(trip, lots = {}) {
  const long = trip.direction === 'long'
  const opening = (l) => (l.side === 'buy') === long
  const t0 = trip.entryMs
  const min = (ms) => (ms - t0) / 60000
  // fills, merged by fill id (a fill's legs inside one trip are one execution), in time order
  const fills = []
  for (const l of trip.legs) {
    const f = fills.find((x) => x.id === l.id)
    if (f) f.qty += l.qty
    else fills.push({ id: l.id, ids: [l.id], side: l.side, qty: l.qty, ms: l.ms, ticksQty: l.priceTicks * l.qty, opening: opening(l) })
  }
  // financial review H1: the report has no order id, so several fills of ONE order (same side, same second, nothing in
  // between) cannot be told from a deliberate add. They are counted as ONE execution at their average price — an add or
  // a partial exit is only what happened in a LATER second. (Ids stay listed for the realized-by-exit lookup.)
  const execs = []
  for (const f of fills) {
    const prev = execs[execs.length - 1]
    if (prev && prev.side === f.side && prev.opening === f.opening && Math.floor(prev.ms / 1000) === Math.floor(f.ms / 1000)) {
      prev.qty += f.qty; prev.ticksQty += f.ticksQty; prev.ids.push(f.id)
    } else execs.push({ ...f, ids: [f.id] })
  }
  for (const x of execs) x.price = Number(((x.ticksQty / x.qty) * trip.tick).toFixed(8))
  let pos = 0
  const path = execs.map((f) => {
    pos += f.opening ? f.qty : -f.qty
    return { atMin: min(f.ms), side: f.side, qty: f.qty, price: f.price, position: pos, opening: f.opening, id: f.id, ids: f.ids, fills: f.ids.length }
  })
  const opens = path.filter((p) => p.opening)
  const closes = path.filter((p) => !p.opening)
  const scaleIns = opens.slice(1).map((p) => ({ atMin: p.atMin, qty: p.qty, price: p.price }))
  // a partial exit = a closing fill after which the position is still open
  const partialExits = closes.filter((p) => p.position !== 0).map((p) => ({ atMin: p.atMin, qty: p.qty, price: p.price }))
  // realized gross by closing execution, from the matched lots (exact, the report's own pairing); null if any lot is missing
  let realizedByExit = null
  const tripLots = (trip.lotUids || []).map((u) => lots[u])
  if (tripLots.length && tripLots.every(Boolean)) {
    const by = new Map()
    for (const lot of tripLots) {
      const closeId = String(long ? lot.sellFillId : lot.buyFillId)
      const c = by.get(closeId) || { fillId: closeId, qty: 0, grossCents: 0 }
      c.qty += lot.qty; c.grossCents += lot.grossCents
      by.set(closeId, c)
    }
    realizedByExit = closes.map((p) => {
      const parts = p.ids.map((i) => by.get(String(i)))
      if (parts.some((c) => !c)) return null
      return { fillId: String(p.id), atMin: p.atMin, qty: parts.reduce((a, c) => a + c.qty, 0), grossCents: parts.reduce((a, c) => a + c.grossCents, 0) }
    })
    if (realizedByExit.some((x) => !x) || realizedByExit.reduce((a, x) => a + x.grossCents, 0) !== trip.grossCents) realizedByExit = null
  }
  const pv = trip.tickValueCents / trip.tick
  return {
    initialQty: opens.length ? opens[0].qty : 0,
    peakQty: trip.maxPosition,
    tradedQty: trip.qty,
    scaleIns, partialExits, exits: closes.length,
    holdMin: min(trip.exitMs),
    firstPartialMin: partialExits.length ? partialExits[0].atMin : null,
    path,
    realizedByExit,
    pointsPerContract: trip.grossCents / (trip.qty * pv),
    ticksPerContract: trip.grossCents / (trip.qty * trip.tickValueCents),
    scaled: scaleIns.length > 0,
  }
}
