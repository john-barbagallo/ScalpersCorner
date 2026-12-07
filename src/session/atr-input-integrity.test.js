// ATR input integrity (2026-11-11): a manual ATR / baseline counts only as a finite number ABOVE 0. A typed 0, negative
// or unreadable value never completes the volatility check and is never stored or shown as an observed ATR state. The
// engine (gates, goNoGo, buckets, sizing) is unchanged: these tests pin its outputs for every valid input.
import { describe, it, expect } from 'vitest'
import { atrInputStatus, validAtrInput, atrPairReady, atrFieldError } from './atrInput.js'
import { sessionCheck } from './check.js'
import { buildEngineCtx } from './engineInputs.js'
import { evaluate } from '../engine/index.js'
import { computeCockpitReads } from '../engine/reads/index.js'
import { atrState } from '../engine/reads/atrState.js'
import { suggestSize } from '../engine/sizing.js'
import config from '../engine/config.js'
import { buildInputsSnapshot, sizeRecord } from '../journal/provenance.js'
import { entriesRecord, readEntries } from './entryStore.js'

describe('entry store — a typed ATR of 0 or below restores as typed (never voids the record)', () => {
  const day = '2026-11-11'
  const entry = (value) => ({ value, sessionKey: day, enteredAtMs: 1 })
  it('0, negative ATR and baseline restore with the other entries; non-finite still voids (unchanged)', () => {
    for (const [atr, base] of [[0, 4], [-2, 4], [4, -4], [-0.25, 0]]) {
      const r = readEntries(JSON.stringify(entriesRecord({ focus: entry(7), atr: entry(atr), atrBaseline: entry(base) }, day, 1)), day)
      expect(r.status).toBe('restored')
      expect([r.entries.focus.value, r.entries.atr.value, r.entries.atrBaseline.value]).toEqual([7, atr, base])
    }
    // a correctly SEALED record whose ATR is not a finite number reaches the domain rule and is still refused
    for (const v of ['abc', '']) {
      const r = readEntries(JSON.stringify(entriesRecord({ focus: entry(7), atr: entry(v) }, day, 1)), day)
      expect(r).toMatchObject({ status: 'invalid', why: 'entry' })
    }
    // an altered record is refused by the checksum (unchanged)
    const forged = JSON.parse(JSON.stringify(entriesRecord({ atr: entry(4) }, day, 1))); forged.entries.atr.value = 5
    expect(readEntries(JSON.stringify(forged), day)).toMatchObject({ status: 'invalid', why: 'checksum' })
  })
})

describe('atrInputStatus — the one validity rule', () => {
  it('blank is missing', () => {
    for (const v of [null, undefined, '', '   ']) expect(atrInputStatus(v)).toBe('missing')
  })
  it('zero, negative, non-finite, non-numeric and booleans are invalid', () => {
    for (const v of [0, -0, '0', -1, -0.25, '-3', NaN, Infinity, -Infinity, 'abc', '4pts', true, false, {}, []]) {
      expect(atrInputStatus(v)).toBe('invalid')
      expect(validAtrInput(v)).toBe(false)
    }
  })
  it('any finite number above 0 is valid, including the smallest tick and tiny values', () => {
    for (const v of [0.25, 0.01, 1e-9, 4, '4', '12.5', 1e6]) expect(atrInputStatus(v)).toBe('valid')
  })
  it('pair readiness needs both; field errors only for typed-but-unusable values', () => {
    expect(atrPairReady(4, 4)).toBe(true)
    for (const [a, b] of [[0, 4], [4, 0], [null, 4], [4, null], [-1, 4], [4, -1], [0, 0]]) expect(atrPairReady(a, b)).toBe(false)
    expect(atrFieldError('atr', 0)).toBe('Enter an ATR greater than zero.')
    expect(atrFieldError('atr', -2)).toBe('Enter an ATR greater than zero.')
    expect(atrFieldError('atrBaseline', 0)).toBe('Enter a baseline greater than zero.')
    for (const v of [null, '', 4, 0.25]) { expect(atrFieldError('atr', v)).toBeNull(); expect(atrFieldError('atrBaseline', v)).toBeNull() }
  })
})

// --- completion layer over the REAL (unchanged) engine -----------------------------------------------------------
const IN_WINDOW = 10 * 60 + 30
function run({ atr = 4, atrBaseline = 4, vix = 'NORMAL', instrument = 'MES', balance = 0 } = {}) {
  const readiness = { focus: 7, stress: 3, sleep: 7 }
  const reads = computeCockpitReads({ atr: atr ?? '', atrBaseline: atrBaseline ?? '' })
  const ctx = buildEngineCtx({
    ctx: { instrument }, readiness, vixBucket: vix, atrState: reads.atrState, atr, timeET: IN_WINDOW,
    market: { status: 'open', reason: '' }, sizing: { balance }, tradeCount: { count: 0 }, dayLosses: { count: 0 },
  })
  const result = evaluate(ctx)
  const check = sessionCheck(result, { readiness, vixBucket: vix, atr, atrBaseline, countsUnavailable: false, sizingAvailable: false })
  return { reads, result, check }
}

describe('sessionCheck — ATR = 0 no longer completes the check', () => {
  it('control: a valid ATR with everything else passing is complete', () => {
    const { check, result } = run()
    expect(check.state).toBe('complete')
    expect(result.goNoGo).toBe('GO')
  })

  it('ATR 0 with every other check passing -> volatility INCOMPLETE, overall incomplete, named as invalid', () => {
    const { check } = run({ atr: 0 })
    expect(check.gates.volatility.state).toBe('incomplete')
    expect(check.state).toBe('incomplete')
    expect(check.gates.volatility.missing).toContain('atr')
    expect(check.gates.volatility.text).toBe('ATR must be greater than zero')
  })

  it('negative ATR, and every invalid ATR, behaves exactly like a blank one for completeness', () => {
    for (const atr of [-1, -0.25, '-3', NaN, Infinity, 'abc']) {
      const { check } = run({ atr })
      expect(check.gates.volatility.state).toBe('incomplete')
      expect(check.state).not.toBe('complete')
    }
    expect(run({ atr: null }).check.gates.volatility.text).toBe('not entered for this session: ATR')
  })

  it('the engine itself is untouched: its gate and goNoGo for ATR 0 are what they were (LOW, pass, GO) — only the verdict changes', () => {
    const { reads, result, check } = run({ atr: 0 })
    expect(reads.atrState).toBe('LOW') // engine read unchanged (ratio 0)
    expect(result.gates.volatility.pass).toBe(true) // engine gate unchanged: only EXTREME fails
    expect(result.goNoGo).toBe('GO') // engine goNoGo unchanged (diagnostic; the verdict is the check)
    expect(result.sizeSuggestion.stopPts).toBe(0) // the sizing guard already refused a stop width
    expect(check.state).toBe('incomplete')
  })

  it('a day that would classify EXTREME with the real ATR: real ATR fails; ATR 0 typed instead is incomplete, never complete', () => {
    const real = run({ atr: 9, atrBaseline: 4 })
    expect(real.reads.atrState).toBe('EXTREME')
    expect(real.check.gates.volatility.state).toBe('fail')
    expect(real.check.state).toBe('failed')
    const zero = run({ atr: 0, atrBaseline: 4 })
    expect(zero.check.state).toBe('incomplete')
    expect(zero.check.state).not.toBe('complete')
  })

  it('a valid ATR after a zero restores normal completeness at once (pure function of the inputs)', () => {
    expect(run({ atr: 0 }).check.state).toBe('incomplete')
    expect(run({ atr: 0.25, atrBaseline: 0.25 }).check.state).toBe('complete')
    expect(run({ atr: 4 }).check.state).toBe('complete')
  })

  it('baseline missing or 0 (or negative) -> incomplete; 0 / negative named as invalid, blank as not entered', () => {
    expect(run({ atrBaseline: null }).check.gates.volatility.text).toBe('not entered for this session: ATR baseline')
    for (const b of [0, -4]) {
      const { check } = run({ atrBaseline: b })
      expect(check.gates.volatility.state).toBe('incomplete')
      expect(check.gates.volatility.text).toBe('ATR baseline must be greater than zero')
    }
    expect(run({ atr: 0, atrBaseline: 0 }).check.gates.volatility.text).toBe('ATR and ATR baseline must be greater than zero')
    expect(run({ atr: 0, atrBaseline: null, vix: null }).check.gates.volatility.text)
      .toBe('not entered for this session: VIX, ATR baseline · ATR must be greater than zero')
  })

  it('an entered value that breaches still FAILS (VIX HIGH with ATR 0): invalid input never hides a breach', () => {
    expect(run({ atr: 0, vix: 'HIGH' }).check.gates.volatility.state).toBe('fail')
    expect(run({ atr: Infinity, vix: 'HIGH' }).check.gates.volatility.state).toBe('fail')
  })

  it('a non-finite ATR: the engine reads EXTREME (unchanged) but that is no observation -> incomplete, named invalid', () => {
    const { reads, result, check } = run({ atr: Infinity })
    expect(reads.atrState).toBe('EXTREME') // engine unchanged
    expect(result.gates.volatility.pass).toBe(false) // engine unchanged (goNoGo stays NO-GO)
    expect(result.goNoGo).toBe('NO-GO')
    expect(check.gates.volatility.state).toBe('incomplete')
    expect(check.gates.volatility.text).toBe('ATR must be greater than zero')
  })
})

describe('policy unchanged — thresholds at their exact boundaries (valid inputs)', () => {
  it('LOW <0.7 · NORMAL 0.7–1.3 · HIGH 1.3–2.0 · EXTREME >2.0; only EXTREME fails', () => {
    expect(config.atrBuckets).toEqual({ lowBelow: 0.7, normalUpTo: 1.3, highUpTo: 2.0 })
    const cases = [[6.99, 'LOW', 'pass'], [7, 'NORMAL', 'pass'], [13, 'NORMAL', 'pass'], [13.01, 'HIGH', 'pass'], [20, 'HIGH', 'pass'], [20.01, 'EXTREME', 'fail']]
    for (const [atr, state, want] of cases) {
      const { reads, check } = run({ atr, atrBaseline: 10 })
      expect(reads.atrState).toBe(state)
      expect(check.gates.volatility.state).toBe(want)
    }
  })
  it('the engine read without a baseline is still NORMAL (fallback) — never shown as observed (pair not ready)', () => {
    expect(atrState(4, 0)).toBe('NORMAL')
    expect(atrPairReady(4, 0)).toBe(false)
    expect(atrPairReady(4, null)).toBe(false)
  })
})

describe('policy unchanged — sizing formula and risk (golden)', () => {
  it('ATR 12: stop 15 (1.25 × ATR on the 0.25 tick); $750 per ES contract, $75 per MES contract', () => {
    expect(config.sizing.k).toBe(1.25)
    expect(config.sizing.tickSize).toBe(0.25)
    expect(config.sizing.pointValue).toMatchObject({ ES: 50, MES: 5 })
    const es = run({ atr: 12, instrument: 'ES', balance: 49421 }).result.sizeSuggestion
    expect(es).toMatchObject({ stopPts: 15, riskPerContract: 750, contracts: 0, label: 'suggestion — confirm before entry' })
    const mes = run({ atr: 12, instrument: 'MES', balance: 49421 }).result.sizeSuggestion
    expect(mes).toMatchObject({ stopPts: 15, riskPerContract: 75, contracts: 6 })
  })
  it('every valid ATR produces the same engine result as the engine called directly (no behaviour change)', () => {
    for (const atr of [0.25, 1, 4, 6.99, 7, 12, 12.1, 13.01, 20.01, 40]) {
      for (const instrument of ['ES', 'MES']) {
        const { result } = run({ atr, atrBaseline: 10, instrument, balance: 50000 })
        expect(result.sizeSuggestion).toEqual(suggestSize({ atrPoints: atr, balance: 50000, instrument }))
        expect(result.gates.volatility.pass).toBe(atrState(atr, 10) !== 'EXTREME')
      }
    }
  })
})

describe('journal snapshot — an invalid ATR is never stored as an observed state', () => {
  const snap = (atr, atrBaseline) => buildInputsSnapshot({
    ctx: { instrument: 'MES', atrPoints: atr }, readsRaw: {}, reads: computeCockpitReads({}), readiness: null, vix: null,
    atr, atrBaseline, atrState: computeCockpitReads({ atr: atr ?? '', atrBaseline: atrBaseline ?? '' }).atrState,
    sizing: null, tradeCount: null, dayLosses: null, check: null, timeET: IN_WINDOW, tradeDate: '2026-11-11',
  })
  it('valid pair: state stored, user-entered (unchanged)', () => {
    expect(snap(4, 4).atr).toEqual({ value: 4, baseline: 4, state: 'NORMAL', provenance: 'user-entered' })
    expect(snap(4, 4).computedReads.atrState).toBe('NORMAL')
  })
  it('ATR 0: kept as typed, no state, labelled invalid; size reads "no stop width" (unchanged)', () => {
    const s = snap(0, 4)
    expect(s.atr).toEqual({ value: 0, baseline: 4, state: null, provenance: 'invalid' })
    expect(s.computedReads.atrState).toBeNull()
    expect(sizeRecord(s, { stopPts: 0, contracts: 0 })).toMatchObject({ available: false, reason: 'no-stop-width' })
  })
  it('baseline 0 or negative ATR: no state, invalid; nothing typed: not-entered (unchanged)', () => {
    expect(snap(4, 0).atr).toEqual({ value: 4, baseline: 0, state: null, provenance: 'invalid' })
    expect(snap(-2, 4).atr).toEqual({ value: -2, baseline: 4, state: null, provenance: 'invalid' })
    expect(snap(null, null).atr).toEqual({ value: null, baseline: null, state: null, provenance: 'not-entered' })
    expect(snap(4, null).atr).toEqual({ value: 4, baseline: null, state: null, provenance: 'not-entered' })
  })
})
