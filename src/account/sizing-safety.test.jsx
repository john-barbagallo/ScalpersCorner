// Sizing safety (review HIGH, 2026-10-15): a negative live cash balance used to produce a NEGATIVE contract count.
// A balance sizing may use is a finite number above 0; anything else is INVALID (no count, a stated reason) or,
// when there is no balance at all, unavailable. Valid inputs size exactly as before (the engine is unchanged).

import { render, cleanup } from '@testing-library/react'
import { resolveSizingBalance, sizingBalanceProblem, liveBalanceFromSnapshot } from './balance.js'
import { buildEngineCtx } from '../session/engineInputs.js'
import { evaluate, suggestSize } from '../engine/index.js'
import { atrState } from '../engine/reads/index.js'
import SizeSuggestion from '../ui/SizeSuggestion.jsx'
import SelfReportField from '../ui/shell/SelfReportField.jsx'
import JournalPanel from '../ui/JournalPanel.jsx'
import { buildInputsSnapshot } from '../journal/provenance.js'
import { makeTradeDoc } from '../journal/schema.js'
import { buildExport, deserializeExport } from '../export/serialize.js'
import { computeCockpitReads } from '../engine/reads/index.js'

afterEach(cleanup)

const NOW = 1_700_000_000_000
// one broker account per amount (account isolation: sizing reads ONE of them — the only one, or the chosen one)
const snap = (amounts, ageMin = 1) => ({ connected: true, asOf: new Date(NOW - ageMin * 60000).toISOString(), accounts: amounts.map((_, i) => ({ id: i + 1, name: `ACCT-${i + 1}` })), balances: amounts.map((amount, i) => ({ accountId: i + 1, amount })) })
const counts = { count: 0, source: 'live', status: 'ok' }
const resolve = (c) => resolveSizingBalance({ snapshot: c.snapshot ?? null, override: c.override ?? null, accountId: c.accountId ?? null, nowMs: NOW })
function pipeline(c) {
  const sizing = resolve(c)
  const atr = 'atr' in c ? c.atr : 4
  const result = evaluate(buildEngineCtx({
    ctx: { instrument: c.instrument || 'MES', eveningWindowEnabled: false }, readiness: { focus: 7, stress: 3, sleep: 7 }, vixBucket: 'NORMAL',
    atrState: atrState(atr, 4), atr, timeET: 630, sizing, tradeCount: counts, dayLosses: counts,
  }))
  return { sizing, result }
}

describe('the defect: a negative live balance no longer yields a negative contract count', () => {
  for (const [name, c] of [['live -$500', { snapshot: snap([-500]) }], ['live -$50,000', { snapshot: snap([-50000]) }], ['two accounts, the chosen one at -$60,000', { snapshot: snap([50000, -60000]), accountId: 2 }]]) {
    it(name, () => {
      const { sizing, result } = pipeline(c)
      expect(sizing).toMatchObject({ status: 'invalid', invalid: 'negative', balance: null, source: 'live' })
      expect(result.sizeSuggestion.contracts).toBe(0) // was -1 / -20 / -4
      const { container } = render(<SizeSuggestion size={result.sizeSuggestion} sizing={sizing} atr={4} />)
      expect(container.querySelector('.size-card')).toBeNull() // no contract count rendered
      expect(container.textContent).toMatch(/Sizing unavailable — The broker balance is negative \(-\$/)
    })
  }
})

describe('invalid-balance handling (resolver)', () => {
  const cases = [
    ['live $0', { snapshot: snap([0]) }, 'zero', 'live'],
    ['live NaN', { snapshot: snap([NaN]) }, 'non-finite', 'live'],
    ['live Infinity', { snapshot: snap([Infinity]) }, 'non-finite', 'live'],
    ['chosen account unreadable beside a good account', { snapshot: snap([50000, 'x']), accountId: 2 }, 'non-finite', 'live'],
    ['chosen account row with no amount', { snapshot: { connected: true, asOf: new Date(NOW).toISOString(), accounts: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }], balances: [{ accountId: 1, amount: 50000 }, { accountId: 2 }] }, accountId: 2 }, 'non-finite', 'live'],
    ['typed $0', { override: 0 }, 'zero', 'override'],
    ['typed -500', { override: -500 }, 'negative', 'override'],
    ['typed NaN', { override: NaN }, 'non-finite', 'override'],
    ['typed Infinity', { override: Infinity }, 'non-finite', 'override'],
    ['typed "abc" with a good live balance (no silent fallback)', { override: 'abc', snapshot: snap([50000]) }, 'non-finite', 'override'],
    ['typed true', { override: true }, 'non-finite', 'override'],
  ]
  for (const [name, c, problem, source] of cases) {
    it(`${name} -> invalid (${problem}), no balance, no count`, () => {
      const { sizing, result } = pipeline(c)
      expect(sizing).toMatchObject({ status: 'invalid', invalid: problem, source, balance: null })
      expect(sizing.reason).toMatch(/sizing unavailable/)
      expect(result.sizeSuggestion.contracts).toBe(0)
      expect(Number.isFinite(result.sizeSuggestion.contracts)).toBe(true)
    })
  }
  it('missing balance stays unavailable (suspended), unchanged', () => {
    expect(resolve({ snapshot: { connected: false } })).toMatchObject({ status: 'suspended', balance: null, source: null })
    expect(resolve({ snapshot: null })).toMatchObject({ status: 'suspended', balance: null })
    expect(resolve({ snapshot: snap([]) })).toMatchObject({ status: 'suspended', balance: null })
  })
  it('a valid typed balance still wins over an invalid live one, and the broker figure stays visible', () => {
    const r = resolve({ override: 50000, snapshot: snap([-500]) })
    expect(r).toMatchObject({ status: 'ok', source: 'override', balance: 50000, live: -500 })
  })
  it('the broker figure is kept for display when it is not usable for sizing', () => {
    expect(resolve({ snapshot: snap([-500]) }).live).toBe(-500)
    expect(resolve({ snapshot: snap([-500]) }).rejected).toBe(-500)
    expect(liveBalanceFromSnapshot(snap([50000, 'x']), 2)).toBeNull()
    expect(liveBalanceFromSnapshot(snap([50000, 'x']), 1)).toBe(50000) // another account's unreadable row does not affect this one
    expect(liveBalanceFromSnapshot(snap([50000, 'x']))).toBeNull() // two accounts, none chosen: never a sum
  })
  it('sizingBalanceProblem', () => {
    expect([null, '', -1, 0, NaN, Infinity, -Infinity, 'abc', true, 1, 0.01, 1e308].map(sizingBalanceProblem))
      .toEqual(['missing', 'missing', 'negative', 'zero', 'non-finite', 'non-finite', 'non-finite', 'non-finite', 'non-finite', null, null, null])
  })
})

describe('the sizing formula is unchanged for valid inputs', () => {
  it('fresh, stale and typed positive balances size exactly as the engine formula does', () => {
    for (const balance of [0.01, 1, 2500, 50000, 150000, 1e9, 1e308]) for (const atr of [0.25, 1, 4, 9.5, 30]) for (const instrument of ['MES', 'ES']) {
      for (const c of [{ snapshot: snap([balance]) }, { snapshot: snap([balance], 30) }, { override: balance }]) {
        const { sizing, result } = pipeline({ ...c, atr, instrument })
        expect(sizing.balance).toBe(balance)
        expect(result.sizeSuggestion).toEqual(suggestSize({ atrPoints: atr, balance, instrument }))
        expect(result.sizeSuggestion.contracts).toBeGreaterThanOrEqual(0)
      }
    }
  })
  it('a stale broker balance still sizes, flagged stale', () => {
    const { sizing, result } = pipeline({ snapshot: snap([50000], 30) })
    expect(sizing.status).toBe('stale')
    expect(result.sizeSuggestion.contracts).toBe(20)
    const { container } = render(<SizeSuggestion size={result.sizeSuggestion} sizing={sizing} atr={4} />)
    expect(container.textContent).toMatch(/Stale broker value/)
    expect(container.querySelector('.size-card__num').textContent).toBe('20')
  })
})

describe('no input produces a negative or non-finite size (pipeline fuzz)', () => {
  it('2,000 random balance / ATR combinations, typed and live', () => {
    let seed = 7
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
    const weird = [0, -0, -1, -1e9, NaN, Infinity, -Infinity, '', 'x', null, undefined, true, 1e308, 1e-9]
    const pick = () => (rnd() < 0.4 ? weird[Math.floor(rnd() * weird.length)] : (rnd() - 0.3) * 200000)
    for (let i = 0; i < 2000; i++) {
      const bal = pick(); const atr = pick()
      const c = rnd() < 0.5 ? { override: bal, atr } : { snapshot: snap([bal]), atr }
      const { sizing, result } = pipeline(c)
      const s = result.sizeSuggestion
      expect(Number.isFinite(s.contracts) && s.contracts >= 0).toBe(true)
      expect(Number.isFinite(s.stopPts) && s.stopPts >= 0).toBe(true)
      if (sizing.balance == null) expect(['suspended', 'invalid']).toContain(sizing.status)
      else expect(sizing.balance > 0 && Number.isFinite(sizing.balance)).toBe(true)
    }
  })
  it('an invalid ATR (0, negative, unreadable) gives no stop width, never a negative stop', () => {
    for (const atr of [0, -4, NaN, Infinity, 'x', 1e308]) {
      const { result } = pipeline({ override: 50000, atr })
      expect(result.sizeSuggestion.stopPts).toBe(0) // was -5 for ATR -4
      expect(result.sizeSuggestion.contracts).toBe(0)
    }
  })
})

describe('UI: the broker figure beside the balance field', () => {
  it('a negative broker balance is shown as the broker reports it, marked not usable for sizing', () => {
    const { container } = render(<SelfReportField label="Account balance ($)" value={null} onChange={() => {}} broker={{ value: -500, status: 'invalid', ageMs: 60000 }} format={(x) => (x < 0 ? '-$' : '$') + Math.abs(x)} tradeDate="2026-10-15" />)
    expect(container.textContent).toMatch(/Broker: -\$500 · 1m old · not usable for sizing/)
  })
  it('an unreadable broker balance reads "unreadable", not a dash', () => {
    const { container } = render(<SelfReportField label="Account balance ($)" value={null} onChange={() => {}} broker={{ value: null, status: 'invalid', ageMs: 60000 }} format={String} tradeDate="2026-10-15" />)
    expect(container.textContent).toMatch(/Broker: unreadable · 1m old · not usable for sizing/)
  })
  it('a record stored as "available" on a balance of 0 or below never reads as a size in the journal', () => {
    const entry = { id: 'x', ts: 't', direction: '', inputsSnapshot: { provenanceVersion: 2, atr: { value: 4 }, balance: 0, balanceProvenance: 'broker-live', sessionCheck: { state: 'complete' } }, sizeSuggestion: { available: true, stopPts: 5, contracts: 0 } }
    const { container } = render(<JournalPanel entries={[entry]} error="" onRecordOutcome={async () => {}} onDelete={async () => {}} />)
    expect(container.querySelector('.jr__meta').textContent).toMatch(/no size · balance not usable/)
  })
  it('$0 and unreadable balances say why', () => {
    for (const [c, re] of [[{ override: 0 }, /The balance you entered is \$0\./], [{ snapshot: snap(['x']) }, /The broker balance could not be read as a number\./]]) {
      const { sizing, result } = pipeline(c)
      const { container } = render(<SizeSuggestion size={result.sizeSuggestion} sizing={sizing} atr={4} />)
      expect(container.textContent).toMatch(re)
      expect(container.querySelector('.size-card')).toBeNull()
      cleanup()
    }
  })
})

describe('journal persistence and backup/export', () => {
  const BLANK = { close: '', vwap: '', sigma: '', poc: '', vah: '', val: '', tickSize: 0.25, cvdPriceChange: '', cvdChange: '', cvdSwing: '' }
  function record(c) {
    const { sizing, result } = pipeline(c)
    const reads = computeCockpitReads({ ...BLANK, atr: 4, atrBaseline: 4 })
    const inputsSnapshot = buildInputsSnapshot({
      ctx: { instrument: 'MES', atrPoints: 4, eveningWindowEnabled: false }, readsRaw: BLANK, reads, readiness: { focus: 7, stress: 3, sleep: 7 },
      vix: { bucket: 'NORMAL', source: 'user' }, atr: 4, atrBaseline: 4, atrState: reads.atrState, sizing, tradeCount: counts, dayLosses: counts,
      check: { state: 'complete', gates: { window: { state: 'pass' } } }, timeET: 630, tradeDate: '2026-10-15',
    })
    return JSON.parse(JSON.stringify(makeTradeDoc({ ts: '2026-10-15T14:30:00Z', inputsSnapshot, result })))
  }
  it('a negative broker balance is recorded as refused, with the figure, and no size', () => {
    const d = record({ snapshot: snap([-500]) })
    expect(d.inputsSnapshot).toMatchObject({ balance: null, balanceStatus: 'invalid', balanceInvalid: 'negative', balanceRejected: -500, balanceProvenance: 'broker-live' })
    expect(d.sizeSuggestion).toEqual({ available: false, reason: 'balance-invalid', stopPts: 5, contracts: null })
    expect(d.engineDiagnostic.sizeSuggestion.contracts).toBe(0) // the engine never saw the negative balance
  })
  it('a typed $0 and an unreadable broker balance are recorded the same way', () => {
    expect(record({ override: 0 }).inputsSnapshot).toMatchObject({ balanceInvalid: 'zero', balanceRejected: 0, balanceProvenance: 'self-reported' })
    expect(record({ snapshot: snap(['x']) }).inputsSnapshot).toMatchObject({ balanceInvalid: 'non-finite', balanceRejected: null })
    expect(record({ override: 0 }).sizeSuggestion.reason).toBe('balance-invalid')
  })
  it('valid balances are recorded as before (fresh, stale, typed)', () => {
    expect(record({ snapshot: snap([50000]) }).sizeSuggestion).toMatchObject({ available: true, contracts: 20 })
    expect(record({ snapshot: snap([50000], 30) }).sizeSuggestion).toMatchObject({ available: true, contracts: 20 })
    expect(record({ override: 50000 }).inputsSnapshot).toMatchObject({ balanceInvalid: null, balanceRejected: null })
  })
  it('the journal list says "no size · balance not usable" and the backup export keeps every field', () => {
    const d = { id: 'neg', ...record({ snapshot: snap([-500]) }) }
    const { container } = render(<JournalPanel entries={[d]} error="" onRecordOutcome={async () => {}} onDelete={async () => {}} />)
    expect(container.querySelector('.jr__meta').textContent).toMatch(/no size · balance not usable/)
    expect(container.querySelector('.jr__meta').textContent).not.toMatch(/-1c|0c/)
    const exp = buildExport({ journal: [{ id: d.id, data: d }] }, { exportedAt: 'x', appCommit: 't' })
    const doc = exp.collections.journal.docs[0].data
    expect(doc.sizeSuggestion).toEqual({ available: false, reason: 'balance-invalid', stopPts: 5, contracts: null })
    expect(doc.inputsSnapshot.balanceInvalid).toBe('negative')
    const back = deserializeExport(JSON.parse(JSON.stringify(exp)), (s, n) => ({ seconds: s, nanoseconds: n }))
    expect(back.journal[0].data).toEqual(d)
  })
})
