// Session Check V3.2 (owner / PM 2026-11-17): Risk & size for the 16 curated futures + the evidence-assisted session
// declaration. SYNTHETIC figures only — every id, price, date, account name and fee is invented.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, waitFor } from '@testing-library/react'
import { ROOTS, INSTRUMENTS } from '../instruments/registry.js'
import { contractSpec, riskForStop, guardSizeSuggestion, riskRecord, readRisk, riskKey, contractGroups } from './contractRisk.js'
import { suggestSize } from '../engine/sizing.js'
import { sizeAvailability } from './sizeAvailability.js'
import { sizeRecord } from '../journal/provenance.js'
import { emptyState, addImport, setBrokerSummaries, setFeeRates } from '../review/store.js'
import { deriveLab } from '../review/index.js'
import { parsePerformanceCsv } from '../review/performance.js'
import { sha256Hex } from '../review/sha256.js'
import { feeCsv, longTrip } from '../test/fixtures/feeSynthetic.js'
import { buildManualRate, saveRate } from '../review/feeRates.js'
import { feeLedger } from '../review/feeView.js'
import { labDayCounts } from '../review/dayCounts.js'
import { tradeDateFees } from '../review/tradeDateFees.js'
import { declarationFeeOffer, prefillFromCsv, csvEvidenceOf, validateDeclaration, declarationRecord, ESTIMATE_SOURCE, evidenceMoney, emptyDeclarationForm } from './declaration.js'
import { journalDayOf } from './sessionReconcile.js'
import { eraseDeviceEntries } from './entryStore.js'
import SessionDeclaration from '../ui/session/SessionDeclaration.jsx'

afterEach(cleanup)

// ---------------------------------------------------------------- PART A · Risk & size
// the exchange's tick value per contract, in dollars (CME Group specifications, docs/cockpit2/FUTURES_INSTRUMENTS.md)
const TICK_VALUE = { ES: 12.5, MES: 1.25, NQ: 5, MNQ: 0.5, YM: 5, MYM: 0.5, RTY: 5, M2K: 0.5, GC: 10, MGC: 1, SI: 25, SIL: 5, CL: 10, MCL: 1, NG: 10, MNG: 1 }
const PAIRS = [['ES', 'MES', 10], ['NQ', 'MNQ', 10], ['YM', 'MYM', 10], ['RTY', 'M2K', 10], ['GC', 'MGC', 10], ['SI', 'SIL', 5], ['CL', 'MCL', 10], ['NG', 'MNG', 10]]

describe('Part A · the 16 contracts, from the registry', () => {
  it('every contract: tick size, tick value and point value (multiplier) exactly as the registry states them', () => {
    expect(ROOTS).toHaveLength(16)
    for (const r of ROOTS) {
      const s = contractSpec(r)
      expect(s.tick).toBe(INSTRUMENTS[r].tick)
      expect(s.pointValue).toBe(INSTRUMENTS[r].pointValue)
      expect(s.tickValueCents).toBe(Math.round(TICK_VALUE[r] * 100))
      expect(s.sizingSupported).toBe(r === 'ES' || r === 'MES')
    }
    expect(contractSpec('ZB')).toBeNull()
    expect(contractSpec('__proto__')).toBeNull()
  })
  it('standard vs micro: one standard moves the stated multiple of one micro, for every market', () => {
    for (const [std, micro, x] of PAIRS) {
      expect(contractSpec(std)).toMatchObject({ size: 'standard', pair: micro, pairRatio: x })
      expect(contractSpec(micro)).toMatchObject({ size: 'micro', pair: std })
      expect(1 / contractSpec(micro).pairRatio).toBe(x)
    }
    expect(contractGroups().map((g) => g.roots.map((x) => x.value))).toEqual(PAIRS.map(([a, b]) => [a, b]))
  })
  it('the dollar risk of a stop: ticks × tick value × contracts, in whole cents, for every contract', () => {
    for (const r of ROOTS) {
      const t = INSTRUMENTS[r].tick
      const res = riskForStop(r, String(+(10 * t).toFixed(6)), '3')
      expect(res).toMatchObject({ status: 'ok', stopTicks: 10, contracts: 3 })
      expect(res.riskPerContractCents).toBe(Math.round(TICK_VALUE[r] * 1000))
      expect(res.totalCents).toBe(Math.round(TICK_VALUE[r] * 3000))
    }
    // worked examples a trader can check by hand
    expect(riskForStop('ES', '4', '2')).toMatchObject({ stopTicks: 16, riskPerContractCents: 20000, totalCents: 40000 }) // 16 × $12.50 × 2
    expect(riskForStop('MGC', '2.5', '1')).toMatchObject({ stopTicks: 25, riskPerContractCents: 2500 }) // 25 × $1
    expect(riskForStop('NG', '0.025', '1')).toMatchObject({ stopTicks: 25, riskPerContractCents: 25000 }) // 25 × $10
    expect(riskForStop('SIL', '0.1', '4')).toMatchObject({ stopTicks: 20, riskPerContractCents: 10000, totalCents: 40000 }) // 20 × $5 × 4
  })
  it('inputs that would manufacture a number are refused with the reason', () => {
    expect(riskForStop('ES', '', '')).toEqual({ status: 'empty' })
    expect(riskForStop('ES', '1.1', '1')).toMatchObject({ status: 'invalid', field: 'stop' })
    expect(riskForStop('CL', '0.015', '1').error).toMatch(/CL moves in ticks of 0.01 points/)
    expect(riskForStop('ES', '0', '1')).toMatchObject({ status: 'invalid', field: 'stop' })
    expect(riskForStop('ES', '-2', '1')).toMatchObject({ status: 'invalid', field: 'stop' })
    expect(riskForStop('ES', '2', '0')).toMatchObject({ status: 'invalid', field: 'qty' })
    expect(riskForStop('ES', '2', '1.5')).toMatchObject({ status: 'invalid', field: 'qty' })
    expect(riskForStop('ES', '2', '501')).toMatchObject({ status: 'invalid', field: 'qty' })
    expect(riskForStop('ES', '', '2')).toMatchObject({ status: 'invalid', field: 'stop' })
    expect(riskForStop('ES', '2', '')).toMatchObject({ status: 'ok', totalCents: null })
    expect(riskForStop('XX', '2', '1')).toMatchObject({ status: 'invalid', field: 'root' })
    // phone keypads (a11y review): ".5", "0,25" and a trailing "." while typing
    expect(riskForStop('GC', '.5', '1')).toMatchObject({ status: 'ok', stopTicks: 5 })
    expect(riskForStop('ES', '0,25', '1')).toMatchObject({ status: 'ok', stopTicks: 1 })
    expect(riskForStop('ES', '1.', '1')).toEqual({ status: 'typing', field: 'stop' })
    expect(riskForStop('ES', 'abc', '1').error).toMatch(/^Type the stop as a number of points/)
    expect(riskForStop('ES', '1,000.5', '1')).toMatchObject({ status: 'invalid', field: 'stop' })
  })
})

describe('Part A · the size suggestion stays ES / MES, exactly', () => {
  it('ES / MES: the engine result passes through untouched (same object) — parity across ATRs, balances and the cap', () => {
    for (const instrument of ['ES', 'MES']) {
      for (const [atrPoints, balance] of [[12, 50000], [4, 49421], [0.25, 100000], [30, 2500], ['', 50000]]) {
        const z = suggestSize({ atrPoints, balance, instrument })
        expect(guardSizeSuggestion(z, instrument)).toBe(z)
      }
    }
    expect(suggestSize({ atrPoints: 12, balance: 50000, instrument: 'MES' })).toMatchObject({ stopPts: 15, riskPerContract: 75, contracts: 6 })
    expect(suggestSize({ atrPoints: 12, balance: 50000, instrument: 'ES' })).toMatchObject({ stopPts: 15, riskPerContract: 750, contracts: 0 })
  })
  it('every other contract: NO size — never the engine\'s MES fallback, whatever the ATR and balance', () => {
    const engine = suggestSize({ atrPoints: 12, balance: 50000, instrument: 'NQ' })
    expect(engine.riskPerContract).toBe(75) // the frozen engine would size NQ as MES — this must never reach the screen
    for (const r of ROOTS.filter((x) => x !== 'ES' && x !== 'MES')) {
      const g = guardSizeSuggestion(suggestSize({ atrPoints: 12, balance: 50000, instrument: r }), r)
      expect(g).toMatchObject({ instrument: r, stopPts: null, riskPerContract: null, contracts: 0, unsupported: true })
      expect(sizeAvailability({ atr: 12, stopPts: g.stopPts, sizing: { status: 'ok', balance: 50000 }, instrument: r })).toEqual({ available: false, reason: 'instrument-not-sized' })
      // the Journal record says why — not "ATR gives no stop width"
      expect(sizeRecord({ instrument: r, atr: { value: 12 }, balance: 50000 }, g)).toMatchObject({ available: false, reason: 'instrument-not-sized', contracts: null })
    }
    expect(sizeAvailability({ atr: 12, stopPts: 15, sizing: { status: 'ok', balance: 50000 }, instrument: 'MES' })).toEqual({ available: true, reason: null })
    expect(sizeAvailability({ atr: 12, stopPts: 15, sizing: { status: 'ok', balance: 50000 } })).toEqual({ available: true, reason: null }) // callers that pass no contract: unchanged
  })
})

describe('Part A · this device, this trade date', () => {
  const D = '2026-11-17'
  it('round trip; another trade date, a damaged or tampered record, an unknown contract or an extra key restore nothing', () => {
    const raw = riskRecord(D, { root: 'MNQ', stop: '12.5', qty: '2' })
    expect(readRisk(raw, D)).toEqual({ root: 'MNQ', stop: '12.5', qty: '2', unit: 'points', budget: null })
    expect(readRisk(raw, '2026-11-18')).toBeNull()
    expect(readRisk(raw.replace('12.5', '22.5'), D)).toBeNull()
    expect(readRisk('{', D)).toBeNull()
    const forge = (body) => JSON.stringify({ ...body, check: sha256Hex(JSON.stringify(body)) })
    expect(readRisk(forge({ v: 1, tradeDate: D, root: 'ZB', stop: null, qty: null }), D)).toBeNull()
    expect(readRisk(forge({ v: 1, tradeDate: D, root: 'ES', stop: null, qty: null, balance: '5' }), D)).toBeNull()
    expect(readRisk(forge({ v: 1, tradeDate: D, root: 'ES', stop: null, qty: null }), D)).toEqual({ root: 'ES', stop: null, qty: null, unit: 'points', budget: null })
    expect(riskKey('not a scope')).toBeNull()
    // review L5: an unreadable stop / quantity is dropped alone — the contract is kept, never a silent return to MES
    const long = JSON.stringify((() => { const b = { v: 1, tradeDate: D, root: 'NQ', stop: 'x'.repeat(17), qty: '2' }; return { ...b, check: sha256Hex(JSON.stringify(b)) } })())
    expect(readRisk(long, D)).toEqual({ root: 'NQ', stop: null, qty: '2', unit: 'points', budget: null })
  })
  it('the record is per evaluation, and Erase removes every one of them (review M1)', () => {
    const u = 'u-' + 'a'.repeat(32), ev = `${u}~e-${'b'.repeat(16)}`
    expect(riskKey(ev)).toBe(`tc-sc-risk-${ev}`)
    const m = new Map([[riskKey(u), '1'], [riskKey(ev), '2'], ['tc-sc-risk-u-' + 'c'.repeat(32), 'other user'], ['unrelated', 'x']])
    const storage = { get length() { return m.size }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => (m.has(k) ? m.get(k) : null), removeItem: (k) => m.delete(k) }
    eraseDeviceEntries(storage, u)
    expect([...m.keys()]).toEqual(['tc-sc-risk-u-' + 'c'.repeat(32), 'unrelated'])
  })
})

// ---------------------------------------------------------------- PART B · evidence-assisted declaration
const TZ = 'America/New_York'
const D1 = '2026-05-04'
const AT = '2026-05-07T12:00:00.000Z'
let n = 500
const rid = () => `fr-${String(n++).padStart(12, '0')}`
const imp = (state, rows, accountLabel = 'Sim A', fileName = 'a.csv') => {
  const text = feeCsv(rows); const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: TZ }
  return addImport(state, parsePerformanceCsv(text, meta), meta).state
}
const rate = (account, cents, root) => buildManualRate({ account, root, rate: { num: cents, den: 1 }, id: rid(), approvedAt: AT })
const withRate = (s, ...rs) => setFeeRates(s, rs.reduce((l, r) => saveRate(l, r), []))
const summary = (o) => ({ id: 'bs-000000000009', account: 'Sim A', from: D1, to: D1, rows: null, grossCents: -875, feesCents: 1000, netCents: null, winners: null, losers: null, note: '', enteredAt: AT, ...o })
function rows(s) {
  const lab = deriveLab(s)
  const accounts = [...new Set(lab.lots.map((l) => l.accountLabel))]
  const ledgers = Object.fromEntries(accounts.map((a) => [a, feeLedger(lab, s, a)]))
  const c = labDayCounts(lab, null, s.external && s.external.dayFeesCents)
  return Object.fromEntries(Object.entries(c).map(([d, r]) => [d, { ...r, fee: tradeDateFees(ledgers, d) }]))
}
// D1, one account: MES +2 pts × 1 ($10), NQ −1 pt × 1 (−$20), MES +0.25 × 1 ($1.25) -> 3 trips, 1 gross loser, −$8.75 gross
const mixed = () => imp(emptyState(), [
  longTrip({ sym: 'MESM6', qty: 1, pts: 2, day: D1, at: '10:00:00', out: '10:01:00' }),
  longTrip({ sym: 'NQM6', qty: 1, pts: -1, day: D1, at: '10:05:00', out: '10:06:00', px: 20000 }),
  longTrip({ sym: 'MESM6', qty: 1, pts: 0.25, day: D1, at: '10:10:00', out: '10:11:00' }),
])

describe('Part B · what the CSV holds for the date', () => {
  it('a mixed-contract day: round trips per contract, gross losing trips (before fees), gross P&L', () => {
    const r = rows(mixed())[D1]
    expect(r).toMatchObject({ trades: 3, losersGross: 1, grossCents: -875, byRoot: { MES: 2, NQ: 1 }, byAccount: { 'Sim A': 3 } })
  })
  it('the Lab bridge publishes the per-contract counts to the shell (registry roots only, summing to the trades)', async () => {
    const { setLabDayCounts, getLabDayCounts } = await import('../ui/review/labBridge.js')
    setLabDayCounts({ [D1]: { ...rows(mixed())[D1] } })
    expect(getLabDayCounts()[D1].byRoot).toEqual({ MES: 2, NQ: 1 })
    setLabDayCounts({ [D1]: { ...rows(mixed())[D1], byRoot: { MES: 2, ZZ: 1 } } }) // an unknown root: the whole map is withheld
    expect(getLabDayCounts()[D1].byRoot).toBeUndefined()
    setLabDayCounts(null)
  })
  it('saved commission rates are used only for their own contract: an MES rate never estimates the NQ trade', () => {
    const onlyMes = rows(withRate(mixed(), rate('Sim A', 100, 'MES')))[D1]
    const o1 = declarationFeeOffer(onlyMes)
    expect(o1.kind).not.toBe('estimated')
    expect(o1.estimateCents).toBeNull()
    expect(evidenceMoney(csvEvidenceOf(onlyMes), o1)).toMatchObject({ fees: { kind: 'unknown', cents: null }, net: { kind: 'unknown', cents: null } })
    // both contracts rated, each for its own contract: an estimate for the whole date
    const both = rows(withRate(mixed(), rate('Sim A', 100, 'MES'), rate('Sim A', 300, 'NQ')))[D1]
    const o2 = declarationFeeOffer(both)
    expect(o2.kind).toBe('estimated')
    expect(o2.estimateCents).toBeGreaterThan(0)
    expect(evidenceMoney(csvEvidenceOf(both), o2)).toEqual({ grossCents: -875, fees: { kind: 'estimated', cents: o2.estimateCents }, net: { kind: 'estimated', cents: -875 - o2.estimateCents } })
  })
  it('supplied (a one-day broker summary for the whole date) vs estimated vs missing — each kept as what it is', () => {
    const sup = rows(setBrokerSummaries(mixed(), [summary()]))[D1]
    const o = declarationFeeOffer(sup)
    expect(o).toMatchObject({ kind: 'broker-summary', prefillCents: 1000 })
    expect(evidenceMoney(csvEvidenceOf(sup), o)).toEqual({ grossCents: -875, fees: { kind: 'supplied', cents: 1000, source: 'broker-summary' }, net: { kind: 'supplied', cents: -1875 } })
    expect(evidenceMoney(csvEvidenceOf(rows(mixed())[D1]), declarationFeeOffer(rows(mixed())[D1]))).toMatchObject({ fees: { kind: 'unknown' }, net: { kind: 'unknown' } })
    expect(evidenceMoney(null, null)).toEqual({ grossCents: null, fees: { kind: 'unknown', cents: null }, net: { kind: 'unknown', cents: null } })
  })
  it('same date, two accounts: one supplied by its summary, one only by a rate -> estimated for the date (never the one label as the whole)', () => {
    const s = setBrokerSummaries(withRate(imp(mixed(), [longTrip({ sym: 'ESM6', qty: 1, pts: 1, day: D1, at: '13:00:00', out: '13:01:00' })], 'Sim B', 'b.csv'), rate('Sim B', 450, 'ES')), [summary()])
    const r = rows(s)[D1]
    expect(r.byAccount).toEqual({ 'Sim A': 3, 'Sim B': 1 })
    expect(r.byRoot).toEqual({ MES: 2, NQ: 1, ES: 1 })
    const o = declarationFeeOffer(r)
    expect(o).toMatchObject({ kind: 'estimated', prefillCents: null, estimateCents: 1000 + 450 })
    expect(prefillFromCsv(csvEvidenceOf(r), undefined, { feeOffer: o }).form.fees).toBe('') // never filled in on its own
  })
  it('provisional (partial) coverage: nothing prefilled, no money supported', () => {
    const ev = { ...csvEvidenceOf(rows(mixed())[D1]), provisional: 1 }
    expect(prefillFromCsv(ev, undefined, {}).blocked).toBe('provisional')
    expect(evidenceMoney(ev, null).grossCents).toBeNull()
  })
})

describe('Part B · fee provenance: an estimate is shown, never saved (owner / PM gate 2026-11-17)', () => {
  it('the save path refuses a fee labelled as an estimate; a typed, blank or supplied fee saves as before', () => {
    const r = rows(mixed())[D1]
    const p = prefillFromCsv(csvEvidenceOf(r), undefined, {})
    const base = { ...p.form, losses: '1', sources: { ...p.form.sources, losses: 'you' }, confirmAll: true }
    const est = validateDeclaration({ ...base, fees: '14.50', sources: { ...base.sources, fees: ESTIMATE_SOURCE } })
    expect(est.ok).toBe(false)
    expect(est.errors.fees).toMatch(/An estimated fee cannot be saved as your declared fees/)
    // the owner's statement figure — even the same amount — is theirs
    expect(validateDeclaration({ ...base, fees: '14.50', sources: { ...base.sources, fees: 'you' } }).value).toMatchObject({ feesCents: 1450, netCents: -875 - 1450, netDerived: true })
    // no fees: declared without them — no fee and no net invented
    const blank = validateDeclaration(base).value
    expect(blank).toMatchObject({ trades: 3, losses: 1, grossCents: -875, feesCents: null, netCents: null, netDerived: false })
    expect(declarationRecord(blank, 1)).toMatchObject({ feesCents: null, netCents: null, fromCsv: ['trades', 'gross'] })
    // a one-day broker summary (supplied) still fills in and saves as the owner's supplied figure
    const sup = rows(setBrokerSummaries(mixed(), [summary()]))[D1]
    const ps = prefillFromCsv(csvEvidenceOf(sup), undefined, { feeOffer: declarationFeeOffer(sup) })
    expect(ps.form).toMatchObject({ fees: '10.00', sources: { fees: 'lab' } })
    expect(validateDeclaration({ ...ps.form, losses: '1', sources: { ...ps.form.sources, losses: 'you' }, confirmAll: true }).value).toMatchObject({ feesCents: 1000, netCents: -1875 })
  })
  it('an estimated offer never fills the fees field', () => {
    const one = rows(withRate(mixed(), rate('Sim A', 100, 'MES'), rate('Sim A', 300, 'NQ')))[D1]
    expect(declarationFeeOffer(one).kind).toBe('estimated')
    const f = prefillFromCsv(csvEvidenceOf(one), undefined, { feeOffer: declarationFeeOffer(one) }).form
    expect(f.fees).toBe('')
    expect(f.sources.fees).toBeUndefined()
  })
})

describe('Part B · the declaration screen', () => {
  const j = (d) => journalDayOf([], d)
  const twoRates = () => rows(withRate(mixed(), rate('Sim A', 100, 'MES'), rate('Sim A', 300, 'NQ')))[D1]
  it('before it is opened: the CSV facts with their provenance — source history, contracts, gross losers apart, money by kind', () => {
    render(<SessionDeclaration tradeDate={D1} journal={j(D1)} csvRow={twoRates()} csvSource="Eval 7" onConfirm={vi.fn()} />)
    expect(screen.getByTestId('sd-cover-source').textContent).toMatch(/From Eval 7 — this evaluation's history on this device\. One history is not every account/)
    expect(screen.getByTestId('sd-cover-roots').textContent).toBe('Contracts: MES (2 round trips), NQ (1 round trip).')
    expect(screen.getByTestId('sd-cover-losers').textContent).toMatch(/^Gross losing round trips: 1 of 3 \(before fees\)\. This is not your after-commission count/)
    expect(screen.getByTestId('sd-cover-money').textContent).toMatch(/Gross P&L −\$8\.75 \(CSV, before fees\) · fees \$[\d.]+ estimated from your approved rates · net −\$[\d.]+ \(estimated — uses estimated fees\)/)
  })
  it('estimated fees are shown with their estimated net, never filled in or offered for saving; declaring without fees saves no fee and no net', async () => {
    const onConfirm = vi.fn(async () => {})
    const r = twoRates()
    const est = declarationFeeOffer(r).estimateCents
    render(<SessionDeclaration tradeDate={D1} journal={j(D1)} csvRow={r} onConfirm={onConfirm} />)
    fireEvent.click(screen.getByRole('button', { name: 'Declare this session' }))
    const form = screen.getByRole('form')
    expect(within(form).getByLabelText(/^Fees and commission/).value).toBe('')
    const note = screen.getByTestId('sd-fee-estimate').textContent
    expect(note).toContain(`Estimated fees: $${(est / 100).toFixed(2)} (estimated net −$`)
    expect(note).toMatch(/Shown for reference only — an estimate is not saved with a declaration: a saved declaration cannot yet mark a fee as estimated, so it would read later as fees you supplied\. Type the fees from your statement, or leave them blank and declare without them\./)
    expect(within(form).queryByRole('button', { name: /estimate/i })).toBeNull()
    fireEvent.click(within(form).getByRole('button', { name: '1 is my count after commission' }))
    fireEvent.click(within(form).getByLabelText(/These are all my trades/))
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm session complete' }))
    await waitFor(() => expect(onConfirm).toHaveBeenCalled())
    expect(onConfirm.mock.calls[0][0]).toMatchObject({ trades: 3, losses: 1, grossCents: -875, feesCents: null, netCents: null, fromCsv: ['trades', 'gross'] })
  })
  it('save and reload: the stored declaration shows only what was declared; the estimate stays evidence beside it', () => {
    const r = twoRates()
    const pf = prefillFromCsv(csvEvidenceOf(r), undefined, {}).form
    const v = validateDeclaration({ ...pf, losses: '1', sources: { ...pf.sources, losses: 'you' }, confirmAll: true }).value
    const session = { declaration: declarationRecord(v, 1), csvEvidence: csvEvidenceOf(r) }
    expect(Object.keys(session.csvEvidence)).not.toContain('feesCents') // no estimate is stored with the evidence either
    render(<SessionDeclaration tradeDate={D1} session={session} journal={j(D1)} csvRow={r} onConfirm={vi.fn()} />)
    expect(document.querySelector('.ss-table').textContent).toMatch(/Net P&L—/) // declared without fees: no net invented
    fireEvent.click(screen.getByRole('button', { name: 'Review or correct' }))
    expect(within(screen.getByRole('form')).getByLabelText(/^Fees and commission/).value).toBe('')
    expect(screen.getByTestId('sd-fee-estimate')).toBeTruthy() // still shown as an estimate, still not filled in
  })
  it('supplied fees are named by their real source: the owner\'s own per-account figures are never called a broker summary (fin review L1)', () => {
    const r = rows(mixed())[D1]
    const fee = { day: D1, state: 'supplied', suppliedFeesCents: 900, estimatedFeesCents: null, grossCents: -875, accounts: [{ account: 'Sim A', state: 'supplied', source: 'typed', reason: null, feesCents: 900, grossCents: -875, summaryFeesCents: null, typedFeesCents: 900 }] }
    const row = { ...r, fee }
    expect(declarationFeeOffer(row)).toMatchObject({ kind: 'supplied', prefillCents: 900 })
    render(<SessionDeclaration tradeDate={D1} journal={j(D1)} csvRow={row} onConfirm={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Declare this session' }))
    const texts = [document.querySelector('.ss-prefill').textContent, screen.getAllByTestId('sd-coverage').map((x) => x.textContent).join(' ')].join(' ')
    expect(texts).toMatch(/the fees from your own figures for this date \(user-supplied\)/)
    expect(texts).not.toMatch(/broker summary/)
  })
  it('an existing declaration with supplied fees keeps them as saved (backward compatible; never relabelled)', () => {
    const session = { declaration: { status: 'complete', trades: 3, losses: 1, grossCents: -875, feesCents: 1000, netCents: -1875, netDerived: true, basis: 'csv-prefill', fromCsv: ['trades', 'gross'], revision: 2 }, csvEvidence: csvEvidenceOf(rows(mixed())[D1]) }
    render(<SessionDeclaration tradeDate={D1} session={session} journal={j(D1)} csvRow={rows(mixed())[D1]} onConfirm={vi.fn()} />)
    expect(document.querySelector('.ss-table').textContent).toMatch(/Net P&L−\$18\.75 \(gross − fees\)/)
    fireEvent.click(screen.getByRole('button', { name: 'Review or correct' }))
    const fees = within(screen.getByRole('form')).getByLabelText(/^Fees and commission/)
    expect(fees.value).toBe('10.00')
    expect(fees.closest('.mt-field').querySelector('.ss-src').textContent).toBe('saved')
  })
  it('a confirmed declaration is never rewritten by a newer CSV: the change is named, the stored figures stay', () => {
    const oldRow = rows(mixed())[D1]
    const session = { declaration: { status: 'complete', trades: 3, losses: 1, grossCents: -875, feesCents: 500, netCents: -1375, netDerived: true, basis: 'csv-prefill', fromCsv: ['trades', 'gross'], revision: 1 }, csvEvidence: csvEvidenceOf(oldRow) }
    const newer = rows(imp(mixed(), [longTrip({ sym: 'MESM6', qty: 1, pts: -1, day: D1, at: '14:00:00', out: '14:01:00' })], 'Sim A', 'later.csv'))[D1]
    const onConfirm = vi.fn()
    render(<SessionDeclaration tradeDate={D1} session={session} journal={j(D1)} csvRow={newer} onConfirm={onConfirm} />)
    expect(screen.getByTestId('sd-newer-csv').textContent).toMatch(/Your CSV for this date changed since you confirmed: it now shows 4 round trips, −\$13\.75 gross, 2 losing before fees\. Your declaration is unchanged/)
    expect(document.querySelector('.ss-table').textContent).toMatch(/Trades3/) // the stored declaration and its stored evidence
    expect(onConfirm).not.toHaveBeenCalled()
    expect(screen.queryByTestId('sd-coverage')).toBeNull() // no prefill offer over a confirmed declaration
  })
})
