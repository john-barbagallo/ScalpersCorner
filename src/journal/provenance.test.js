// S3 — journal provenance: untouched placeholders never reach a new journal record; legacy records still read.

import { buildInputsSnapshot, readsAvailability, hasProvenance, PROVENANCE_VERSION } from './provenance.js'
import { makeTradeDoc } from './schema.js'
import { byReadiness } from './calibration.js'
import { computeCockpitReads } from '../engine/reads/index.js'

const BLANK = { close: '', vwap: '', sigma: '', poc: '', vah: '', val: '', tickSize: 0.25, cvdPriceChange: '', cvdChange: '', cvdSwing: '' }
const base = (over = {}) => {
  const readsRaw = over.readsRaw || BLANK
  const atr = 'atr' in over ? over.atr : null
  const atrBaseline = 'atrBaseline' in over ? over.atrBaseline : null
  const reads = computeCockpitReads({ ...readsRaw, atr: atr ?? '', atrBaseline: atrBaseline ?? '' })
  return buildInputsSnapshot({
    ctx: { instrument: 'MES', atrPoints: 4, eveningWindowEnabled: false },
    readsRaw, reads, atr, atrBaseline, atrState: reads.atrState,
    readiness: over.readiness || { focus: null, stress: null, sleep: null },
    vix: over.vix || { bucket: null, source: null },
    sizing: { balance: null, source: null, status: 'suspended' },
    tradeCount: over.tradeCount || { count: null, source: null, status: 'unavailable' },
    dayLosses: over.dayLosses || { count: null, source: null, status: 'unavailable' },
    check: { state: 'incomplete', gates: { window: { state: 'pass' }, lossLimit: { state: 'incomplete' }, readiness: { state: 'incomplete' }, volatility: { state: 'incomplete' } } },
    timeET: 630, tradeDate: '2026-10-14',
  })
}

describe('buildInputsSnapshot — nothing entered', () => {
  const s = base()
  it('stores null + not-entered for every chart reading (no 5005 / 5000 / 5012 placeholders)', () => {
    for (const k of ['close', 'vwap', 'sigma', 'poc', 'vah', 'val', 'cvdPriceChange', 'cvdChange', 'cvdSwing']) {
      expect(s.readsRaw[k]).toBeNull()
      expect(s.readsProvenance[k]).toBe('not-entered')
    }
    expect(JSON.stringify(s)).not.toMatch(/5005|5012|4990/)
  })
  it('the tick size is an instrument default, labelled as such', () => {
    expect(s.readsRaw.tickSize).toBe(0.25)
    expect(s.readsProvenance.tickSize).toBe('default')
  })
  it('no computed read is stored without its inputs (the engine would have produced VWAP..+1 / inside-value / flat / NORMAL)', () => {
    expect(s.computedReads).toEqual({ vwapZone: null, profileLoc: null, atLevel: null, cvd: null, atrState: null })
    expect(s.atr).toEqual({ value: null, baseline: null, state: null, provenance: 'not-entered' })
  })
  it('readiness, VIX, counts and balance are explicitly not entered / not available', () => {
    expect(s.readiness).toBeNull()
    expect(s.readinessEntered).toEqual({ focus: null, stress: null, sleep: null })
    expect(s.regimeSignals.vixBucket).toBeNull()
    expect(s.vixSource).toBe('not-entered')
    expect(s.tradeCountProvenance).toBe('not-available')
    expect(s.balanceProvenance).toBe('not-available')
    expect(s.sessionCheck.state).toBe('incomplete')
    expect(s.provenanceVersion).toBe(PROVENANCE_VERSION)
  })
})

describe('buildInputsSnapshot — entered values keep their provenance', () => {
  const s = base({
    readsRaw: { ...BLANK, close: 5005, vwap: 5000, sigma: 5 },
    atr: 4, atrBaseline: 4,
    readiness: { focus: 7, stress: 3, sleep: 7 },
    vix: { bucket: 'NORMAL', source: 'feed' },
    tradeCount: { count: 1, source: 'override', status: 'ok' },
    dayLosses: { count: 0, source: 'live', status: 'stale' },
  })
  it('a real reading equal to an old placeholder is stored, because it was entered', () => {
    expect(s.readsRaw.close).toBe(5005)
    expect(s.readsProvenance.close).toBe('user-entered')
    expect(s.computedReads.vwapZone).toBe('VWAP..+1')
    expect(s.computedReads.profileLoc).toBeNull() // POC/VAH/VAL not entered
  })
  it('ATR state, readiness and VIX source are recorded', () => {
    expect(s.atr).toEqual({ value: 4, baseline: 4, state: 'NORMAL', provenance: 'user-entered' })
    expect(s.readiness).toEqual({ focus: 7, stress: 3, sleep: 7 })
    expect(s.vixSource).toBe('feed')
  })
  it('self-reported and stale broker counts are labelled, never as live broker data', () => {
    expect(s.tradeCountProvenance).toBe('self-reported')
    expect(s.dayLossesProvenance).toBe('broker-stale')
  })
  it('a partial readiness entry is kept per factor but not as a full readiness object', () => {
    const p = base({ readiness: { focus: 7, stress: null, sleep: 6 } })
    expect(p.readiness).toBeNull()
    expect(p.readinessEntered).toEqual({ focus: 7, stress: null, sleep: 6 })
  })
})

describe('compatibility with existing journal records (never rewritten)', () => {
  const legacy = { id: 'old', inputsSnapshot: { readiness: { focus: 7, stress: 3, sleep: 7 }, readsRaw: { close: 5005 }, timeET: 600 }, outcomeRecorded: true, outcome: { resultR: 1 } }
  const fresh = { id: 'new', inputsSnapshot: base(), outcomeRecorded: true, outcome: { resultR: -1 } }
  it('legacy records are recognised as provenance-unknown', () => {
    expect(hasProvenance(legacy)).toBe(false)
    expect(hasProvenance(fresh)).toBe(true)
  })
  it('readiness calibration: legacy readiness still buckets; a new record without ratings goes to n/a (not "OK")', () => {
    const rows = byReadiness([legacy, fresh])
    expect(rows.find((r) => r.bucket === 'Readiness OK').n).toBe(1)
    expect(rows.find((r) => r.bucket === 'Readiness n/a').n).toBe(1)
  })
  it('makeTradeDoc keeps the snapshot as given (shape unchanged, schemaVersion unchanged)', () => {
    const d = makeTradeDoc({ ts: '2026-10-14T14:30:00Z', inputsSnapshot: base(), result: { goNoGo: 'NO-GO', gates: {} } })
    expect(d.schemaVersion).toBe(2)
    expect(d.inputsSnapshot.provenanceVersion).toBe(PROVENANCE_VERSION)
  })
})

describe('readsAvailability', () => {
  it('needs every input of a read, and a positive sigma', () => {
    expect(readsAvailability({ close: 1, vwap: 1, sigma: 0 }).vwapZone).toBe(false)
    expect(readsAvailability({ close: 1, vwap: 1, sigma: 2 }).vwapZone).toBe(true)
    expect(readsAvailability({ cvdPriceChange: 0, cvdChange: 0, cvdSwing: 100 }).cvd).toBe(true)
  })
})
