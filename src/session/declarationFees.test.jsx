// Session Declaration fees (2026-11-12): one rule for the date, built on the fee selector through tradeDateFees. SYNTHETIC
// figures only. The declaration may FILL IN only the owner's own supplied figure for the whole date; estimates are shown,
// never filled in; a disagreement between the owner's figures fills in nothing.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, waitFor } from '@testing-library/react'
import { emptyState, addImport, setDayFee, setBrokerSummaries, setFeeRates } from '../review/store.js'
import { deriveLab } from '../review/index.js'
import { parsePerformanceCsv } from '../review/performance.js'
import { sha256Hex } from '../review/sha256.js'
import { feeCsv, longTrip } from '../test/fixtures/feeSynthetic.js'
import { buildManualRate, saveRate } from '../review/feeRates.js'
import { feeLedger } from '../review/feeView.js'
import { labDayCounts } from '../review/dayCounts.js'
import { tradeDateFees } from '../review/tradeDateFees.js'
import { declarationFeeOffer, prefillFromCsv, csvEvidenceOf, validateDeclaration, declarationRecord } from './declaration.js'
import { journalDayOf } from './sessionReconcile.js'
import SessionDeclaration from '../ui/session/SessionDeclaration.jsx'

afterEach(cleanup)
const TZ = 'America/New_York'
const D1 = '2026-05-04', D2 = '2026-05-05'
const AT = '2026-05-07T12:00:00.000Z'
let n = 100
const rid = () => `fr-${String(n++).padStart(12, '0')}`
const imp = (state, rows, accountLabel = 'Sim A', fileName = 'a.csv') => {
  const text = feeCsv(rows); const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: TZ }
  return addImport(state, parsePerformanceCsv(text, meta), meta).state
}
const rate = (account, cents, root = 'ES') => buildManualRate({ account, root, rate: { num: cents, den: 1 }, id: rid(), approvedAt: AT })
const summary = (o) => ({ id: 'bs-000000000001', account: 'Sim A', from: D1, to: D1, rows: null, grossCents: 35000, feesCents: 2250, netCents: null, winners: null, losers: null, note: '', enteredAt: AT, ...o })
// the Lab's published day rows, exactly as TradeReviewLab builds them (day counts + the date's fee resolution)
function rows(s) {
  const lab = deriveLab(s)
  const accounts = [...new Set(lab.lots.map((l) => l.accountLabel))]
  const ledgers = Object.fromEntries(accounts.map((a) => [a, feeLedger(lab, s, a)]))
  const c = labDayCounts(lab, null, s.external && s.external.dayFeesCents)
  return Object.fromEntries(Object.entries(c).map(([d, r]) => [d, { ...r, fee: tradeDateFees(ledgers, d) }]))
}
// D1: +350 gross, 5 ES contracts (2 + 3); D2: -100 gross, 1 ES contract
const base = () => imp(emptyState(), [longTrip({ qty: 2, pts: 2, day: D1 }), longTrip({ qty: 3, pts: 1, day: D1, at: '11:00:00', out: '11:01:00' }), longTrip({ qty: 1, pts: -2, day: D2 })])
const withRate = (s, ...rs) => setFeeRates(s, rs.reduce((l, r) => saveRate(l, r), []))

describe('declarationFeeOffer — the precedence, from real Lab rows', () => {
  it('a one-day broker summary (the 12 Nov shape): filled in as the owner\'s supplied figure', () => {
    const r = rows(setBrokerSummaries(withRate(base(), rate('Sim A', 450)), [summary()]))[D1]
    expect(r.feesEntered).toBe(0) // nothing typed: the old rule found no fee here (the reported mismatch)
    expect(declarationFeeOffer(r)).toMatchObject({ kind: 'broker-summary', prefillCents: 2250, estimateCents: null })
    const p = prefillFromCsv(csvEvidenceOf(r), undefined, { feeOffer: declarationFeeOffer(r) })
    expect(p.form).toMatchObject({ fees: '22.50', gross: '350.00' })
    expect(p.form.sources.fees).toBe('lab')
    // stored like a typed figure: fromCsv stays trades / gross (the Firestore rules allow nothing else)
    const v = validateDeclaration({ ...p.form, losses: '0', sources: { ...p.form.sources, losses: 'you' }, confirmAll: true }).value
    expect(v).toMatchObject({ feesCents: 2250, netCents: 35000 - 2250, netDerived: true })
    expect(declarationRecord(v, 1).fromCsv).toEqual(['trades', 'gross'])
  })
  it('the next day, only a rate: an estimate — never filled in', () => {
    const r = rows(setBrokerSummaries(withRate(base(), rate('Sim A', 450)), [summary()]))[D2]
    expect(declarationFeeOffer(r)).toMatchObject({ kind: 'estimated', prefillCents: null, estimateCents: 450 })
    expect(prefillFromCsv(csvEvidenceOf(r), undefined, { feeOffer: declarationFeeOffer(r) }).form.fees).toBe('')
  })
  it('a typed fee for the date is the owner\'s whole-date figure: it wins over an estimate', () => {
    const r = rows(setDayFee(withRate(base(), rate('Sim A', 450)), D2, 777))[D2]
    expect(declarationFeeOffer(r)).toMatchObject({ kind: 'typed', prefillCents: 777 })
  })
  it('a one-day summary and a typed fee that disagree: conflict, nothing filled in', () => {
    const r = rows(setDayFee(setBrokerSummaries(base(), [summary()]), D1, 2000))[D1]
    const o = declarationFeeOffer(r)
    expect(o).toMatchObject({ kind: 'conflict', prefillCents: null })
    expect(prefillFromCsv(csvEvidenceOf(r), undefined, { feeOffer: o }).form.fees).toBe('')
  })
  it('two account labels, a summary for one only: unknown — one label\'s fee is never the whole date\'s', () => {
    const s = setBrokerSummaries(imp(base(), [longTrip({ qty: 1, pts: 1, day: D1, at: '13:00:00', out: '13:01:00' })], 'Sim B', 'b.csv'), [summary()])
    const o = declarationFeeOffer(rows(s)[D1])
    expect(o).toMatchObject({ kind: 'unknown', prefillCents: null })
    expect(o.accounts.map((a) => [a.account, a.state])).toEqual([['Sim A', 'supplied'], ['Sim B', 'unknown']])
  })
  it('a summary for each label of the date: their sum is filled in', () => {
    let s = imp(base(), [longTrip({ qty: 1, pts: 1, day: D1, at: '13:00:00', out: '13:01:00' })], 'Sim B', 'b.csv')
    s = setBrokerSummaries(s, [summary(), summary({ id: 'bs-000000000002', account: 'Sim B', grossCents: 5000, feesCents: 450 })])
    expect(declarationFeeOffer(rows(s)[D1])).toMatchObject({ kind: 'broker-summary', prefillCents: 2250 + 450 })
  })
  it('no source: unknown, never $0; an old row without "fee" keeps the typed-fee behaviour', () => {
    expect(declarationFeeOffer(rows(base())[D2])).toMatchObject({ kind: 'unknown', prefillCents: null })
    expect(declarationFeeOffer({ trades: 1, feesEntered: 1, feesCents: 300 })).toMatchObject({ kind: 'typed', prefillCents: 300 })
    expect(declarationFeeOffer({ trades: 1, feesEntered: 0, feesCents: null })).toMatchObject({ kind: 'unknown', prefillCents: null })
  })
})

describe('SessionDeclaration — fees shown and filled in by the same rule', () => {
  const j = (d) => journalDayOf([], d)
  const open = () => fireEvent.click(screen.getByRole('button', { name: 'Declare this session' }))
  const form = () => screen.getByRole('form')
  it('one-day broker summary: fees filled in and named; net derived; nothing estimated', async () => {
    const r = rows(setBrokerSummaries(withRate(base(), rate('Sim A', 450)), [summary()]))[D1]
    render(<SessionDeclaration tradeDate={D1} journal={j(D1)} csvRow={r} onConfirm={vi.fn()} />)
    open()
    await waitFor(() => expect(within(form()).getByLabelText(/^Fees and commission/).value).toBe('22.50'))
    expect(document.querySelector('.ss-prefill').textContent).toMatch(/and the fees from your broker summary for this date \(user-supplied\)/)
    expect(screen.getByTestId('sd-coverage').textContent).toMatch(/the fees from your broker summary for this date \(user-supplied\)/)
    expect(screen.getByTestId('sd-coverage').textContent).not.toMatch(/Not known from the CSV: .*fees and net/)
    expect(screen.queryByTestId('sd-fee-estimate')).toBeNull()
  })
  it('estimate only: shown with its rate and estimated net, the field stays empty', async () => {
    const r = rows(withRate(base(), rate('Sim A', 450)))[D2]
    render(<SessionDeclaration tradeDate={D2} journal={j(D2)} csvRow={r} onConfirm={vi.fn()} />)
    open()
    const note = await screen.findByTestId('sd-fee-estimate')
    // the rate's real source is named (here a rate the owner set by hand), never called calibrated (review M3)
    expect(note.textContent).toMatch(/Estimated fees: \$4\.50 \(estimated net −\$104\.50\) — estimated from your fee rate \(ES \$4\.5000, set by you\)/)
    expect(note.textContent).toMatch(/an estimate is not saved with a declaration/) // V3.2 fee provenance: shown, never saved
    expect(within(form()).getByLabelText(/^Fees and commission/).value).toBe('')
  })
  it('conflict: both figures named, nothing filled in', async () => {
    const r = rows(setDayFee(setBrokerSummaries(base(), [summary()]), D1, 2000))[D1]
    render(<SessionDeclaration tradeDate={D1} journal={j(D1)} csvRow={r} onConfirm={vi.fn()} />)
    open()
    expect((await screen.findByTestId('sd-fee-conflict')).textContent).toMatch(/broker summary \(\$22\.50\) and the fee you typed in the Lab \(\$20\.00\)/)
    expect(within(form()).getByLabelText(/^Fees and commission/).value).toBe('')
  })
  it('several labels, one unknown: names it and why; nothing filled in', async () => {
    const s = setBrokerSummaries(imp(base(), [longTrip({ qty: 1, pts: 1, day: D1, at: '13:00:00', out: '13:01:00' })], 'Sim B', 'b.csv'), [summary()])
    render(<SessionDeclaration tradeDate={D1} journal={j(D1)} csvRow={rows(s)[D1]} onConfirm={vi.fn()} />)
    open()
    const t = (await screen.findByTestId('sd-fee-unknown')).textContent
    expect(t).toMatch(/Sim B — no broker summary, typed fee or approved rate/)
    expect(t).toMatch(/A figure for only some accounts is not filled in for the whole date/)
  })
  it('a stored declaration keeps the owner\'s own fees: reopening does not refill them from the Lab', async () => {
    const r = rows(setBrokerSummaries(base(), [summary()]))[D1]
    const v = validateDeclaration({ trades: '2', losses: '0', gross: '350', fees: '30', net: '', confirmAll: true, sources: {} }).value
    render(<SessionDeclaration tradeDate={D1} journal={j(D1)} csvRow={r} session={{ tradeDate: D1, declaration: declarationRecord(v, 1) }} onConfirm={vi.fn()} onReopen={vi.fn(async () => {})} />)
    fireEvent.click(screen.getByRole('button', { name: 'Review or correct' }))
    await waitFor(() => expect(within(form()).getByLabelText(/^Fees and commission/).value).toBe('30.00'))
  })
})

describe('the fee resolution survives the Lab -> shell bridge (the browser journey caught it being dropped)', () => {
  it('published day rows keep their fee; the declaration offer read from the bridge equals the Lab\'s', async () => {
    const bridge = await import('../ui/review/labBridge.js')
    const r = rows(setBrokerSummaries(withRate(base(), rate('Sim A', 450)), [summary()]))
    bridge.setLabDayCounts(r, { scope: 'synthetic', historyId: null })
    const got = bridge.getLabDayCounts()
    expect(got[D1].fee).toMatchObject({ day: D1, state: 'supplied', suppliedFeesCents: 2250 })
    expect(declarationFeeOffer(got[D1])).toEqual(declarationFeeOffer(r[D1]))
    expect(declarationFeeOffer(got[D2])).toMatchObject({ kind: 'estimated', estimateCents: 450 })
    expect(got[D2].fee.accounts[0].rates[0]).toMatchObject({ root: 'ES', text: '$4.5000' })
    // a malformed fee is dropped, never half-kept: the row falls back to the typed-fee behaviour
    bridge.setLabDayCounts({ [D1]: { ...r[D1], fee: { ...r[D1].fee, suppliedFeesCents: 1.5 } } })
    expect(bridge.getLabDayCounts()[D1].fee).toBeUndefined()
    bridge.setLabDayCounts(null)
  })
})
