// ReadsPanel (Phase C) — the trader enters the RAW numbers off their chart; the
// cockpit computes the four §1 Layer-1 reads via the shared pure /src/engine/reads
// functions. Only the ATR state reaches a session check (volatility); the rest is display + journal
// context (the grade that once consumed them is retired).
// Computed states are shown back so they can be sanity-checked against the chart.

import { NumberField } from './controls.jsx'
import { InfoTip } from './InfoTip.jsx'
import { readsAvailability } from '../journal/provenance.js'

const STATE_CLASS = {
  confirm: 'pd-good', divergence: 'pd-bad', flat: 'pd-mid',
  LOW: 'pd-mid', NORMAL: 'pd-good', HIGH: 'pd-warn', EXTREME: 'pd-bad',
}

// One-line plain-English hint per field: what it is + where to read it in Tradovate.
const HINTS = {
  close: 'Current price (last trade). Top of the chart, or the Data Box "Close".',
  vwap: 'Session volume-weighted average price — the VWAP line on your chart.',
  sigma:
    'Width of ONE VWAP standard-deviation band (the distance from VWAP to the ±1σ band). From your VWAP-bands indicator.',
  poc: 'Point of Control = the highest-volume price of the session. Yellow POC line / ccReadsT2B-histogram.',
  vah: 'Value Area High = top of the 70% volume area. VAH line on the histogram indicator.',
  val: 'Value Area Low = bottom of the 70% volume area. VAL line on the histogram indicator.',
  tickSize: 'Minimum price increment for this instrument (e.g. 0.25 for ES/NQ). Used for the at-POC tolerance.',
  cvdPriceChange: 'Price change over the last 15 bars: current close minus the close 15 bars ago.',
  cvdChange: 'CVD (Cumulative Delta) change over the last 15 bars: current CVD minus CVD 15 bars ago. From the CVD indicator.',
  cvdSwing: 'CVD range over the last 15 bars: highest CVD minus lowest CVD in that window.',
  atr: 'Average True Range in points, current value. Read off the ATR indicator.',
  atrBaseline:
    'The 20-session average of ATR — the "normal" volatility benchmark the current ATR is compared against.',
}

const READ_HINTS = {
  vwapZone:
    'Where price sits vs VWAP ±1σ/±2σ bands (e.g. "VWAP..+1" = between VWAP and the +1σ band). "above+2"/"below-2" = stretched.',
  profile:
    'Price location vs the value area: at-POC / above-VAH / below-VAL / inside-value. "at level" = not mid-value (feeds the structure strategies).',
  cvd:
    'confirm = CVD agrees with price direction · divergence = CVD opposes price beyond the swing threshold · flat = neither.',
  atrState:
    'Volatility regime vs the 20-session baseline: LOW <0.7× · NORMAL 0.7–1.3× · HIGH 1.3–2.0× · EXTREME >2.0× (EXTREME fails the volatility gate).',
}

function Computed({ label, value, cls, hint }) {
  return (
    <div className="reads-out__item">
      <div className="reads-out__cap">{label}{hint ? <InfoTip text={hint} label={label} /> : null}</div>
      <div className={`reads-out__val ${cls || ''}`}>{value}</div>
    </div>
  )
}

// atrInSessionCheck: the ATR + baseline inputs live in Session Check (step 2, the volatility check); this panel
// then shows the resulting ATR state read-only instead of a second, competing pair of inputs.
export default function ReadsPanel({ raw, setRaw, reads, atrInSessionCheck = false, atrReady = true }) {
  // a read is shown only when every input it needs was entered — never a value computed from blanks
  const avail = readsAvailability(raw)
  const NA = 'not entered'
  const num = (key, label, step = 0.25) => (
    <NumberField label={label} value={raw[key]} step={step} hint={HINTS[key]} placeholder="not entered" onChange={(v) => setRaw(key, v === '' ? '' : v)} />
  )

  return (
    <div className="panel">
      <h2>Market reads (advanced) — raw entry</h2>
      <div className="reads-hint">
        Type the raw numbers from your chart / the Tradovate indicator. The four §1 reads below are
        <b> computed</b> by the shared engine for display and the journal. Only the ATR state feeds a session
        check (volatility); the other reads affect no check.
      </div>

      <h3>Price</h3>
      <div className="field-row-3">
        {num('close', 'Close (price)')}
        {num('vwap', 'Session VWAP')}
        {num('sigma', 'VWAP σ (band)')}
      </div>

      <h3>Profile (value area)</h3>
      <div className="field-row-3">
        {num('poc', 'POC')}
        {num('vah', 'VAH')}
        {num('val', 'VAL')}
      </div>
      <div className="field-row">
        {num('tickSize', 'Tick size', 0.05)}
      </div>

      <h3>CVD (over last 15 bars)</h3>
      <div className="field-row-3">
        {num('cvdPriceChange', 'Price Δ (15-bar)', 0.25)}
        {num('cvdChange', 'CVD Δ (15-bar)', 1)}
        {num('cvdSwing', 'CVD swing (hi−lo)', 1)}
      </div>

      <h3>ATR</h3>
      {atrInSessionCheck ? (
        <div className="reads-hint">ATR and its baseline are entered in <b>Session Check › Step 2 · Market conditions</b> (they feed the volatility check). The ATR state below follows them.</div>
      ) : (
        <div className="field-row">
          {num('atr', 'ATR (points)')}
          {num('atrBaseline', 'ATR baseline (20-sess)')}
        </div>
      )}

      <h3>Computed reads (display only, except ATR state → volatility check)</h3>
      <div className="reads-out">
        <Computed label="VWAP zone" value={avail.vwapZone ? reads.vwapZone : NA} cls={avail.vwapZone ? '' : 'reads-na'} hint={READ_HINTS.vwapZone} />
        <Computed
          label="Profile"
          value={avail.profile ? `${reads.profileLoc}${reads.atLevel ? ' · at level' : ''}` : NA}
          cls={avail.profile ? '' : 'reads-na'}
          hint={READ_HINTS.profile}
        />
        <Computed label="CVD" value={avail.cvd ? `${reads.cvd.state} (${reads.cvd.slopeSign})` : NA} cls={avail.cvd ? STATE_CLASS[reads.cvd.state] : 'reads-na'} hint={READ_HINTS.cvd} />
        <Computed label="ATR state" value={atrReady ? reads.atrState : NA} cls={atrReady ? STATE_CLASS[reads.atrState] : 'reads-na'} hint={READ_HINTS.atrState} />
      </div>
      <div className="reads-readout">
        {avail.vwapZone && avail.profile && avail.cvd && atrReady ? reads.readout : 'The one-line readout appears once every read has its inputs.'}
      </div>
    </div>
  )
}
