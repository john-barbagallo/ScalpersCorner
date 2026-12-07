// Generates demo-tradovate-performance.csv: SYNTHETIC round trips in the Tradovate "Performance" CSV format, for trying
// the Trade Review Lab. Deterministic (seeded PRNG): the same file on every run. No real trades, accounts or prices.
// Usage: node examples/demo-data/generate-demo-performance.mjs > examples/demo-data/demo-tradovate-performance.csv
let s = 20261206 >>> 0
const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32 }
const pick = (a) => a[Math.floor(rnd() * a.length)]
const pad = (n) => String(n).padStart(2, '0')
const stamp = (d, secs) => {
  const t = Math.round(secs)
  return `${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${d.getUTCFullYear()} ${pad(Math.floor(t / 3600))}:${pad(Math.floor(t / 60) % 60)}:${pad(t % 60)}`
}
const money = (c) => {
  const v = Math.abs(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const t = c < 0 ? `$(${v})` : `$${v}`
  return t.includes(',') ? `"${t}"` : t
}
const rows = ['symbol,_priceFormat,_priceFormatType,_tickSize,buyFillId,sellFillId,qty,buyPrice,sellPrice,pnl,boughtTimestamp,soldTimestamp,duration']
let fill = 800000000000
let price = 6000
const day = new Date(Date.UTC(2026, 10, 2)) // Monday 2 November 2026
for (let n = 0; n < 20;) {
  const dow = day.getUTCDay()
  const thanksgiving = day.getUTCMonth() === 10 && day.getUTCDate() === 26
  if (dow !== 0 && dow !== 6 && !thanksgiving) {
    n++
    let t = (9 * 60 + 35) * 60 + Math.floor(rnd() * 1200) // seconds after midnight, 09:35..09:55
    const trades = 2 + Math.floor(rnd() * 5)
    for (let k = 0; k < trades && t < (15 * 60 + 30) * 60; k++) {
      price += Math.round((rnd() - 0.5) * 40) / 4
      const long = rnd() < 0.55
      const qty = pick([1, 1, 1, 2, 2, 3])
      const ticks = Math.round((rnd() < 0.48 ? 1 : -1) * (2 + rnd() * 14)) // winner or loser, 2..16 ticks
      const entry = price
      const exit = price + (long ? ticks : -ticks) * 0.25
      const hold = 60 + Math.floor(rnd() * 1500) // whole seconds
      const buyId = ++fill
      const sellId = ++fill
      const buyT = long ? t : t + hold
      const sellT = long ? t + hold : t
      const buyP = long ? entry : exit
      const sellP = long ? exit : entry
      const pnlCents = Math.round((sellP - buyP) * 5 * qty * 100) // MES: $5 per point
      rows.push(['MESZ6', -2, 0, 0.25, buyId, sellId, qty, buyP.toFixed(2), sellP.toFixed(2), money(pnlCents),
        stamp(day, buyT), stamp(day, sellT), `${Math.floor(hold / 60)}min ${hold % 60}sec`].join(','))
      t += hold + 300 + Math.floor(rnd() * 3600)
    }
  }
  day.setUTCDate(day.getUTCDate() + 1)
}
process.stdout.write(rows.join('\n') + '\n')
