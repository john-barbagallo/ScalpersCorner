// DEV-ONLY entry for chart-preview.html: the V1.1 trade-chart prototype on SYNTHETIC trades and candles. The trades go
// through the accepted CSV parser and FIFO reconstruction; the candles come from candles.js syntheticSeries (invented
// prices, labelled as such). Not referenced by index.html, so it is not in the production build.
import { StrictMode, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import TradeChart from './ui/review/chart/TradeChart.jsx'
import { parsePerformanceCsv } from './review/performance.js'
import { emptyState, addImport } from './review/store.js'
import { deriveLab } from './review/index.js'
import { syntheticSeries } from './review/candles.js'
import { databentoToSeries, parseCandlePack, seriesForTrip, OHLCV_1M_RTYPE } from './review/candlePack.js'
import './ui/theme/tokens.css'
import './index.css'
import './ui/theme/components.css'
import './ui/theme/screens/workspace.css'
import './ui/theme/screens/today.css'
import './ui/theme/screens/check.css'
import './ui/theme/screens/review.css'
import './ui/theme/screens/journal.css'
import './ui/theme/screens/insights.css'
import './ui/review/chart/chart-prototype.css'

const HEADER = 'symbol,_priceFormat,_priceFormatType,_tickSize,buyFillId,sellFillId,qty,buyPrice,sellPrice,pnl,boughtTimestamp,soldTimestamp,duration'
const ROWS = [
  // scale-in long: buy 1 @6450.00 10:02, buy 1 @6448.50 10:06, sell 1 @6452.00 10:14, sell 1 @6455.25 10:21
  'ESZ6,-2,0,0.25,950000000001,950000000003,1,6450.00,6452.00,$100.00,10/14/2026 10:02:10,10/14/2026 10:14:40,12min 30sec',
  'ESZ6,-2,0,0.25,950000000002,950000000004,1,6448.50,6455.25,$337.50,10/14/2026 10:06:05,10/14/2026 10:21:15,15min 10sec',
  // reversal: buy 1 @6460.00 11:03; sell 2 @6457.50 11:09 (closes long, opens short); buy 1 @6454.75 11:16
  'ESZ6,-2,0,0.25,950000000005,950000000006,1,6460.00,6457.50,$(125.00),10/14/2026 11:03:00,10/14/2026 11:09:30,6min 30sec',
  'ESZ6,-2,0,0.25,950000000007,950000000006,1,6454.75,6457.50,$137.50,10/14/2026 11:16:20,10/14/2026 11:09:30,6min 50sec',
]
const CSV = [HEADER, ...ROWS].join('\n') + '\n'

// INVENTED records in the shape of a Databento ohlcv-1m JSON response (1e-9 fixed-point prices, ns timestamps), run
// through the real adapter checks: the adapter path end to end, without any provider, key or network.
function databentoShapedSample(day) {
  const from = day + 13 * 3600000 + 30 * 60000, to = day + 15 * 3600000 + 30 * 60000
  const s = syntheticSeries({ contract: 'ESZ6', fromMs: from, toMs: to, startPrice: 6451, seed: 23 })
  const fx = (p) => String(BigInt(Math.round(p * 4)) * 250000000n)
  const records = s.bars.filter((b) => (b.t / 60000) % 17 !== 5) // some quiet minutes print no bar
    .map((b) => ({ hd: { ts_event: String(BigInt(b.t) * 1000000n), rtype: OHLCV_1M_RTYPE, publisher_id: 1, instrument_id: 4200001 }, open: fx(b.o), high: fx(b.h), low: fx(b.l), close: fx(b.c), volume: String(b.v ?? 0) }))
  const iso = (ms) => new Date(ms).toISOString()
  const r = databentoToSeries({
    request: { dataset: 'GLBX.MDP3', schema: 'ohlcv-1m', stype_in: 'raw_symbol', symbols: 'ESZ6', start: iso(from), end: iso(to) },
    records, mappings: [{ raw_symbol: 'ESZ6', intervals: [{ start_date: '2026-10-14', end_date: '2026-10-15', symbol: '4200001' }] }],
    retrievedAt: 'SYNTHETIC', licence: 'SYNTHETIC sample — not market data',
  })
  return r.ok ? { ...r.series, entitlement: 'synthetic', provider: { id: 'synthetic', name: 'Synthetic (Databento-shaped)' } } : null
}

function Preview() {
  const lab = useMemo(() => {
    const meta = { importId: 'synthetic-chart-preview', fileName: 'synthetic-chart.csv', accountLabel: 'Synthetic', timeZone: 'America/New_York' }
    return deriveLab(addImport(emptyState(), parsePerformanceCsv(CSV, meta), meta).state)
  }, [])
  const [i, setI] = useState(0)
  const trip = lab.trips[i]
  const day = Date.UTC(2026, 9, 14)
  const series = useMemo(() => {
    const s = syntheticSeries({
      contract: 'ESZ6', fromMs: day + 13 * 3600000, toMs: day + 16 * 3600000, startPrice: 6451, seed: 11,
      gaps: [{ from: day + 14 * 3600000 + 38 * 60000, to: day + 14 * 3600000 + 41 * 60000 }], // a provider gap 10:38–10:41 ET
    })
    // a provider that prints bars only on trades: 09:47–09:49 ET had no trades (inside the delivered coverage), while the
    // 10:38–10:41 gap lies OUTSIDE the delivered coverage and stays "no data"
    const quiet = day + 13 * 3600000 + 47 * 60000
    return {
      ...s, barsOnlyOnTrades: true,
      bars: s.bars.filter((b) => b.t < quiet || b.t >= quiet + 2 * 60000),
      coverage: [{ from: day + 13 * 3600000, to: day + 14 * 3600000 + 38 * 60000 }, { from: day + 14 * 3600000 + 41 * 60000, to: day + 16 * 3600000 }],
    }
  }, [day])
  const wrong = useMemo(() => ({ ...series, instrument: { root: 'ES', contract: 'ESH7' } }), [series])
  const dbShaped = useMemo(() => databentoShapedSample(day), [day])
  // a candle pack chosen here lives in this tab's memory only (candle storage is HELD, ruling D4)
  const [pack, setPack] = useState(null) // { name, series } | { name, errors }
  const onPack = (e) => {
    const f = e.target.files && e.target.files[0]
    if (!f) return
    f.text().then((text) => { const r = parseCandlePack(text); setPack(r.ok ? { name: f.name, series: r.series } : { name: f.name, errors: r.errors }) })
  }
  const fromPack = pack && pack.series ? seriesForTrip(pack.series, trip) : null
  return (
    <div className="app">
      <div className="lab-notice lab-notice--warn" role="note">PROTOTYPE · SYNTHETIC trades and SYNTHETIC candles — not market data. No provider is connected.</div>
      <label className="field" style={{ margin: '8px 0', maxWidth: 420 }}>
        <span className="field__label">Synthetic trade</span>
        <select value={i} onChange={(e) => setI(Number(e.target.value))}>
          {lab.trips.map((t, k) => <option key={t.tripKey} value={k}>{t.direction} {t.qty} {t.symbol} · {t.legs.length} legs · {t.reversalIn ? 'reversal in' : t.reversalOut ? 'reversal out' : 'flat to flat'}</option>)}
        </select>
      </label>
      <TradeChart key={trip.tripKey} series={series} trip={trip} levels={[{ label: 'Support', price: 6446.5 }, { label: 'Prior high', price: 6461.25 }]} title="Synthetic trade" />
      <TradeChart series={wrong} trip={trip} title="Same trade, candles for another contract (refused)" />
      {dbShaped ? <TradeChart key={`db${trip.tripKey}`} series={dbShaped} trip={trip} title="Same trade, Databento-shaped SYNTHETIC response through the adapter checks" /> : <div className="lab-notice lab-notice--warn">The Databento-shaped sample did not pass the adapter checks.</div>}
      <div className="lab-section">
        <label className="field" style={{ maxWidth: 420 }}>
          <span className="field__label">Import a candle pack (this tab only, never saved)</span>
          <input type="file" accept=".json,application/json" onChange={onPack} />
        </label>
        {pack && pack.errors ? <div className="lab-notice lab-notice--warn" role="status">{pack.name} was refused: {pack.errors.join('; ')}</div> : null}
        {fromPack && fromPack.reason ? <div className="lab-notice lab-notice--info" role="status">{fromPack.reason}</div> : null}
        {fromPack && fromPack.series ? <TradeChart key={`pack${trip.tripKey}`} series={fromPack.series} trip={trip} title={`From ${pack.name}`} /> : null}
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')).render(<StrictMode><Preview /></StrictMode>)
