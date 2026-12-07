// Journal-consistency repair (provenanceVersion 2): a logged trade's verdict is the Session Check state; the engine's
// raw GO/NO-GO is kept only as labelled diagnostic provenance; a size the cockpit could not suggest is "not
// available", never 0 contracts. Legacy and v1 records are never rewritten and still render as before.

import { render, cleanup } from '@testing-library/react'
import { buildInputsSnapshot, journalVerdict, journalSize, sizeRecord, PROVENANCE_VERSION, ENGINE_DIAGNOSTIC_BASIS } from './provenance.js'
import { makeTradeDoc } from './schema.js'
import { evaluate } from '../engine/index.js'
import { buildEngineCtx } from '../session/engineInputs.js'
import { computeCockpitReads } from '../engine/reads/index.js'
import JournalPanel from '../ui/JournalPanel.jsx'

afterEach(cleanup)

const BLANK = { close: '', vwap: '', sigma: '', poc: '', vah: '', val: '', tickSize: 0.25, cvdPriceChange: '', cvdChange: '', cvdSwing: '' }
const ok = (count) => ({ count, source: 'override', status: 'ok' })
const CHECK = {
  incomplete: { state: 'incomplete', gates: { window: { state: 'pass' }, lossLimit: { state: 'incomplete' }, readiness: { state: 'incomplete' }, volatility: { state: 'incomplete' } } },
  complete: { state: 'complete', gates: { window: { state: 'pass' }, lossLimit: { state: 'pass' }, readiness: { state: 'pass' }, volatility: { state: 'pass' } } },
  failed: { state: 'failed', gates: { window: { state: 'fail' }, lossLimit: { state: 'pass' }, readiness: { state: 'pass' }, volatility: { state: 'pass' } } },
}

// One logged trade through the real engine + snapshot + record builder (the App's Log-trade path minus Firestore).
function logged({ atr = null, atrBaseline = null, balance = null, readiness = { focus: null, stress: null, sleep: null }, vix = null, check = CHECK.incomplete, timeET = 630 } = {}) {
  const reads = computeCockpitReads({ ...BLANK, atr: atr ?? '', atrBaseline: atrBaseline ?? '' })
  const sizing = balance == null ? { balance: null, source: null, status: 'suspended' } : { balance, source: 'override', status: 'ok' }
  const fullReadiness = ['focus', 'stress', 'sleep'].every((k) => readiness[k] != null) ? readiness : { focus: null, stress: null, sleep: null }
  const result = evaluate(buildEngineCtx({
    ctx: { instrument: 'MES', eveningWindowEnabled: false }, readiness: fullReadiness, vixBucket: vix, atrState: reads.atrState, atr,
    timeET, market: { status: 'open', reason: '' }, sizing, tradeCount: ok(0), dayLosses: ok(0),
  }))
  const inputsSnapshot = buildInputsSnapshot({
    ctx: { instrument: 'MES', atrPoints: atr ?? '', eveningWindowEnabled: false }, readsRaw: BLANK, reads, readiness, vix: { bucket: vix, source: vix ? 'user' : null },
    atr, atrBaseline, atrState: reads.atrState, sizing, tradeCount: ok(0), dayLosses: ok(0), check, timeET, tradeDate: '2026-10-14',
  })
  const doc = JSON.parse(JSON.stringify(makeTradeDoc({ ts: '2026-10-14T14:30:00Z', inputsSnapshot, result }))) // Firestore-safe round trip
  return { result, doc }
}
const panel = (entries) => render(<JournalPanel entries={entries} error="" onRecordOutcome={async () => {}} onDelete={async () => {}} />).container
const head = (c) => c.querySelector('.jr__head').textContent

describe('incomplete check: the engine says GO on missing inputs, the record does not', () => {
  const { result, doc } = logged() // nothing entered: the engine's gates ignore the blanks
  it('the engine really does say GO here (the case the repair exists for)', () => {
    expect(result.goNoGo).toBe('GO')
  })
  it('the record verdict is the Session Check state; top-level goNoGo / gatesState are null', () => {
    expect(doc.inputsSnapshot.provenanceVersion).toBe(PROVENANCE_VERSION)
    expect(PROVENANCE_VERSION).toBe(3) // 3 = account isolation (balanceAccount*); >= 2 keeps the record-level fields
    expect(doc.sessionCheckState).toBe('incomplete')
    expect(doc.goNoGo).toBeNull()
    expect(doc.gatesState).toBeNull()
    expect(doc.schemaVersion).toBe(2)
  })
  it('the raw engine output survives only as labelled diagnostic provenance', () => {
    expect(doc.engineDiagnostic.basis).toBe(ENGINE_DIAGNOSTIC_BASIS)
    expect(doc.engineDiagnostic.basis).toMatch(/^diagnostic only/)
    expect(doc.engineDiagnostic.goNoGo).toBe('GO')
    expect(doc.engineDiagnostic.gatesState).toEqual(result.gates)
  })
  it('the journal shows "checks incomplete" and never the engine GO', () => {
    const c = panel([{ id: 'n1', ...doc }])
    expect(c.querySelector('.jr__verdict').textContent).toBe('checks incomplete')
    expect(c.querySelector('.jr__check--incomplete')).toBeTruthy()
    expect(c.querySelector('.jr__go')).toBeNull()
    expect(head(c)).not.toMatch(/\bGO\b/)
  })
})

describe('passing and failing checks', () => {
  it('a complete check with ATR and balance records the suggested size, labelled', () => {
    const { result, doc } = logged({ atr: 4, atrBaseline: 4, balance: 50000, readiness: { focus: 7, stress: 3, sleep: 7 }, vix: 'NORMAL', check: CHECK.complete })
    expect(doc.sessionCheckState).toBe('complete')
    expect(doc.goNoGo).toBeNull()
    expect(doc.engineDiagnostic.goNoGo).toBe(result.goNoGo)
    expect(doc.sizeSuggestion).toEqual({ available: true, reason: null, stopPts: 5, contracts: 20, label: 'suggestion — confirm before entry' })
    const c = panel([{ id: 'p1', ...doc }])
    expect(c.querySelector('.jr__verdict').textContent).toBe('checks complete')
    expect(c.querySelector('.jr__meta').textContent).toMatch(/· 20c ·/)
  })
  it('a failed check is recorded and shown as failed', () => {
    const { doc } = logged({ atr: 4, atrBaseline: 4, balance: 50000, readiness: { focus: 7, stress: 3, sleep: 7 }, vix: 'NORMAL', check: CHECK.failed, timeET: 1250 })
    expect(doc.sessionCheckState).toBe('failed')
    expect(doc.engineDiagnostic.goNoGo).toBe('NO-GO') // outside the windows
    const c = panel([{ id: 'f1', ...doc }])
    expect(c.querySelector('.jr__verdict').textContent).toBe('checks failed')
  })
  it('a snapshot without a check is "not recorded", never a pass', () => {
    const { doc } = logged({ check: null })
    expect(doc.sessionCheckState).toBe('not-recorded')
    expect(journalVerdict({ ...doc }).label).toBe('checks not recorded')
  })
})

describe('missing ATR / balance: not a zero-contract recommendation', () => {
  it('no ATR: size not available (reason recorded); the engine 0 stays diagnostic only', () => {
    const { result, doc } = logged({ balance: 50000 })
    expect(result.sizeSuggestion.contracts).toBe(0)
    expect(doc.sizeSuggestion).toEqual({ available: false, reason: 'atr-not-entered', stopPts: null, contracts: null })
    expect(doc.engineDiagnostic.sizeSuggestion).toEqual({ stopPts: 0, contracts: 0 })
    const c = panel([{ id: 'm1', ...doc }])
    expect(c.querySelector('.jr__meta').textContent).toMatch(/no size · ATR not entered/)
    expect(c.querySelector('.jr__meta').textContent).not.toMatch(/0c/)
  })
  it('ATR but no balance: the stop width is kept, the contract count is not available', () => {
    const { doc } = logged({ atr: 4, atrBaseline: 4 })
    expect(doc.sizeSuggestion).toEqual({ available: false, reason: 'balance-not-available', stopPts: 5, contracts: null })
    expect(journalSize(doc).label).toBe('no size · balance not available')
  })
  it('an ATR of 0 (or below one tick) gives no stop width: not available, never "0c"', () => {
    for (const atr of [0, 0.05]) { // 1.25 × 0.05 = 0.0625 rounds to a 0 stop
      const { result, doc } = logged({ atr, atrBaseline: 4, balance: 50000 })
      expect(result.sizeSuggestion.stopPts).toBe(0)
      expect(doc.sizeSuggestion).toEqual({ available: false, reason: 'no-stop-width', stopPts: null, contracts: null })
      expect(journalSize(doc).label).toBe('no size · ATR gives no stop width')
    }
  })
  it('a missing balance is not available; a balance of 0 or below is not usable for sizing (sizing safety)', () => {
    expect(sizeRecord({ atr: { value: 4 }, balance: null, balanceProvenance: 'self-reported' }, { stopPts: 5, contracts: 0 }).reason).toBe('balance-not-available')
    for (const balance of [0, -500]) {
      const r = sizeRecord({ atr: { value: 4 }, balance, balanceProvenance: 'broker-live' }, { stopPts: 5, contracts: balance < 0 ? -1 : 0 })
      expect(r).toEqual({ available: false, reason: 'balance-invalid', stopPts: 5, contracts: null })
    }
  })
  it('a stale broker balance still gives a size (as the live card shows it), with the stale state in the snapshot', () => {
    const reads = computeCockpitReads({ ...BLANK, atr: 4, atrBaseline: 4 })
    const sizing = { balance: 50000, source: 'live', status: 'stale' }
    const result = evaluate(buildEngineCtx({
      ctx: { instrument: 'MES', eveningWindowEnabled: false }, readiness: { focus: 7, stress: 3, sleep: 7 }, vixBucket: 'NORMAL', atrState: reads.atrState, atr: 4,
      timeET: 630, market: { status: 'open', reason: '' }, sizing, tradeCount: ok(0), dayLosses: ok(0),
    }))
    const inputsSnapshot = buildInputsSnapshot({
      ctx: { instrument: 'MES', atrPoints: 4, eveningWindowEnabled: false }, readsRaw: BLANK, reads, readiness: { focus: 7, stress: 3, sleep: 7 }, vix: { bucket: 'NORMAL', source: 'user' },
      atr: 4, atrBaseline: 4, atrState: reads.atrState, sizing, tradeCount: ok(0), dayLosses: ok(0), check: CHECK.complete, timeET: 630, tradeDate: '2026-10-14',
    })
    const doc = makeTradeDoc({ ts: 't', inputsSnapshot, result })
    expect(doc.sizeSuggestion).toMatchObject({ available: true, contracts: 20 })
    expect(doc.inputsSnapshot.balanceProvenance).toBe('broker-stale')
  })
})

describe('legacy and v1 records are never rewritten and still render', () => {
  it('makeTradeDoc on a legacy snapshot (no provenanceVersion) keeps the original §7 shape exactly', () => {
    const d = makeTradeDoc({ ts: 't', inputsSnapshot: { readiness: { focus: 7 } }, result: { goNoGo: 'GO', gates: { window: { pass: true } }, sizeSuggestion: { stopPts: 5, contracts: 3 } } })
    expect(d.goNoGo).toBe('GO')
    expect(d.gatesState).toEqual({ window: { pass: true } })
    expect(d.sizeSuggestion).toEqual({ stopPts: 5, contracts: 3 })
    expect(d).not.toHaveProperty('sessionCheckState')
    expect(d).not.toHaveProperty('engineDiagnostic')
  })
  it('legacy GO / NO-GO / imported round-trip rows keep their stored verdicts and sizes', () => {
    const c = panel([
      { id: 'a', grade: 'A', strategy: 'S2', goNoGo: 'GO', direction: 'long', sizeSuggestion: { stopPts: 5, contracts: 3 }, ts: '2026-06-01T15:00:00Z' },
      { id: 'b', grade: 'none', strategy: 'S1', goNoGo: 'NO-GO', direction: 'short', sizeSuggestion: { stopPts: 0, contracts: 0 }, ts: '2026-06-02T15:00:00Z' },
      { id: 'c', grade: 'none', strategy: 'round-trip: MESZ6', goNoGo: '', direction: 'short', sizeSuggestion: { stopPts: 4, contracts: 2 }, ts: '2026-10-01T15:00:00Z', source: 'tradovate-roundtrip' },
    ])
    // the Journal groups by trade date (newest first), so rows are found by their stored setup, not by position
    const byTitle = (t) => [...c.querySelectorAll('.jr__head')].find((h) => h.querySelector('.jr__strategy').textContent === t)
    const rows = [byTitle('S2'), byTitle('S1'), byTitle('Short 2 × MESZ6')]
    expect(rows[0].querySelector('.jr__verdict').className).toMatch(/jr__go/)
    expect(rows[0].querySelector('.jr__verdict').textContent).toBe('GO')
    expect(rows[0].querySelector('.jr__meta').textContent).toMatch(/· 3c ·/)
    expect(rows[1].querySelector('.jr__verdict').className).toMatch(/jr__nogo/)
    expect(rows[1].querySelector('.jr__meta').textContent).toMatch(/· 0c ·/) // a legacy stored 0 is shown as stored
    expect(rows[2].querySelector('.jr__meta').textContent).toMatch(/· 2c ·/)
    expect(rows[2].querySelector('.jr__verdict')).toBeNull() // a round trip carries no gate verdict (its stored goNoGo is '')
  })
  it('a v1 record (top-level engine GO, snapshot check incomplete, no ATR) shows the check and "no size"', () => {
    const v1 = {
      id: 'v1', strategy: null, direction: '', ts: '2026-10-14T14:30:00Z', goNoGo: 'GO', gatesState: {}, sizeSuggestion: { stopPts: 0, contracts: 0 },
      inputsSnapshot: { provenanceVersion: 1, atr: { value: null }, balance: null, balanceProvenance: 'not-available', sessionCheck: { state: 'incomplete', gates: {} } },
    }
    expect(journalVerdict(v1)).toEqual({ kind: 'check', state: 'incomplete', label: 'checks incomplete' })
    const c = panel([v1])
    expect(c.querySelector('.jr__verdict').textContent).toBe('checks incomplete')
    expect(c.querySelector('.jr__meta').textContent).toMatch(/no size · ATR not entered/)
    expect(c.querySelector('.jr__go')).toBeNull()
  })
})
