// Trade Review Lab — FIFO flat->flat cycle pairing. PURE.
//
// ESM port of the cycle walk in functions/tradovate-core.js `pairRoundTrips` (the server copy is CommonJS in
// the deployed Functions package and cannot be imported by the browser bundle; moving it would touch deployed
// code). Kept behaviour-identical — src/test/review-fifo-parity.test.js runs BOTH on the same fixtures and
// requires the same cycles. Differences are deliberate and confined to the edges:
//   - the input is already sorted by the caller (time, then numeric fill id — see reconstruct.js), so the
//     Lab's tie-breaker is explicit instead of the server's string compare;
//   - prices are carried as integer TICKS and no commission model is applied (the server's ECON table has a
//     placeholder ES commission; the Lab never invents fees).
//
// fills: [{ id, side: 'buy'|'sell', qty, priceTicks, ms }] in execution order.
// -> { cycles: [{ dir, legs: [{ id, side, qty, priceTicks, ms }] }], open: cycle|null }
// A leg is the part of a fill that belongs to a cycle: a fill that crosses flat contributes one leg that
// closes the old cycle and one that opens the next.
export function pairCycles(fills) {
  const cycles = []
  let pos = 0
  let cycle = null
  const push = (f, take) => cycle.legs.push({ id: f.id, side: f.side, qty: take, priceTicks: f.priceTicks, ms: f.ms })
  for (const f of fills || []) {
    let qty = f.qty
    const s = f.side === 'buy' ? 1 : -1
    while (qty > 0) {
      if (pos === 0) {
        cycle = { dir: s > 0 ? 'long' : 'short', legs: [] }
        push(f, qty); pos += s * qty; qty = 0
      } else if (s === (pos > 0 ? 1 : -1)) {
        push(f, qty); pos += s * qty; qty = 0 // adding to the open side
      } else {
        const take = Math.min(qty, Math.abs(pos)) // reducing / closing
        push(f, take); pos += s * take; qty -= take
        if (pos === 0) { cycles.push(cycle); cycle = null } // flat -> cycle complete
      }
    }
  }
  return { cycles, open: cycle }
}
