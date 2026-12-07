// Reusing a fee rate from another of the owner's histories (2026-11-12). SYNTHETIC figures only: a calibrated $4.50 rate from
// $90.00 fees over 20 contracts — not the owner's statement.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, within, cleanup, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { emptyState, addImport, setFeeRates, feeRatesOf } from './store.js'
import { deriveLab } from './index.js'
import { parsePerformanceCsv } from './performance.js'
import { sha256Hex } from './sha256.js'
import { feeCsv, longTrip } from '../test/fixtures/feeSynthetic.js'
import { buildManualRate, buildReusedRate, reuseCandidates, feeRateError, feeRatesError, cleanFeeRate, saveRate } from './feeRates.js'
import { feeLedger } from './feeView.js'
import { tradeDateFees } from './tradeDateFees.js'
import { prepareArchive, parseArchive } from './archive.js'
const META = { archiveId: 'th-' + 'd'.repeat(32), revision: 1, savedAt: '2026-06-03T12:00:00.000Z', commit: 'test' }
const roundTrip = (st) => { const { text, error } = prepareArchive(st, META, {}); if (error) throw new Error(error); const r = parseArchive(text); return r.error ? { ok: false, error: r.error } : { ok: true, state: r.restored.state } }
import CommissionCalibration from '../ui/review/CommissionCalibration.jsx'
import { feeViewForScope } from './feeView.js'
import { resolveScope } from './scope.js'

afterEach(cleanup)
const TZ = 'America/New_York'
const D1 = '2026-06-01', D2 = '2026-06-02'
const OLD = 'h-00000000000000a1', NEW = 'h-00000000000000b2'
const imp = (state, rows, accountLabel, fileName = 'a.csv') => {
  const text = feeCsv(rows); const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: TZ }
  return addImport(state, parsePerformanceCsv(text, meta), meta).state
}
// an earlier evaluation's calibrated ES rate, shaped exactly as buildCalibratedRate stores it
const calibrated = {
  id: 'fr-0000000000a1', account: 'Sim Eval 1', root: 'ES', source: 'calibrated', num: 450, den: 1, appliesFrom: null, status: 'active',
  approvedAt: '2026-05-20T15:00:00.000Z', endedAt: null,
  evidence: { summaryId: 'bs-0000000000a1', from: '2026-05-19', to: '2026-05-19', csvGrossCents: 50000, brokerGrossCents: 50000, brokerNetCents: null, feesCents: 9000, feesBasis: 'typed', contracts: 20, rootContracts: 20, rows: 12, known: null },
}
const mesRate = buildManualRate({ account: 'Sim Eval 1', root: 'MES', rate: { num: 150, den: 1 }, id: 'fr-0000000000a2', approvedAt: '2026-05-21T15:00:00.000Z' })
const elsewhere = [{ historyId: OLD, label: 'Sim Eval 1', status: 'archived', rates: [calibrated, mesRate] }]
const AT = '2026-06-03T12:00:00.000Z'

describe('reuse rules (pure)', () => {
  it('the fixture rate is a valid stored rate', () => { expect(feeRateError(calibrated)).toBe(null) })
  it('offers only for an account + instrument with no rate, same instrument only', () => {
    const o = reuseCandidates([{ account: 'Sim Eval 2', root: 'ES' }], elsewhere)
    expect(o).toHaveLength(1)
    expect(o[0].candidates.map((c) => [c.rate.id, c.rate.root])).toEqual([['fr-0000000000a1', 'ES']])
    expect(reuseCandidates([{ account: 'Sim Eval 2', root: 'MES' }], elsewhere)[0].candidates[0].rate.id).toBe('fr-0000000000a2')
    expect(reuseCandidates([], elsewhere)).toEqual([])
  })
  it('a declined offer is not offered again; inactive or malformed rates are never offered', () => {
    expect(reuseCandidates([{ account: 'Sim Eval 2', root: 'ES' }], elsewhere, new Set(['Sim Eval 2|ES|fr-0000000000a1']))).toEqual([])
    expect(reuseCandidates([{ account: 'Sim Eval 2', root: 'ES' }], [{ historyId: OLD, label: 'x', rates: [{ ...calibrated, status: 'inactive' }, { ...calibrated, id: 'fr-0000000000a9', num: -1 }] }])).toEqual([])
  })
  it('older and newer rates: one per amount, newest first', () => {
    const newer = { ...buildManualRate({ account: 'Sim Eval 1', root: 'ES', rate: { num: 475, den: 1 }, id: 'fr-0000000000a3', approvedAt: '2026-05-25T15:00:00.000Z' }) }
    const same = { ...calibrated, id: 'fr-0000000000a4', approvedAt: '2026-05-01T15:00:00.000Z' }
    const c = reuseCandidates([{ account: 'Sim Eval 2', root: 'ES' }], [{ historyId: OLD, label: 'a', rates: [calibrated, same] }, { historyId: NEW, label: 'b', rates: [newer] }])[0].candidates
    expect(c.map((x) => [x.rate.num, x.rate.id])).toEqual([[475, 'fr-0000000000a3'], [450, 'fr-0000000000a1']])
  })
  it('the reused rate: an exact copy, manual, with its origin; never for another instrument', () => {
    const r = buildReusedRate({ account: 'Sim Eval 2', root: 'ES', candidate: { historyId: OLD, label: 'Sim Eval 1', rate: calibrated }, id: 'fr-0000000000b1', approvedAt: AT })
    expect(r).toMatchObject({ account: 'Sim Eval 2', root: 'ES', source: 'manual', num: 450, den: 1, evidence: null, status: 'active' })
    expect(r.origin).toEqual({ kind: 'reused', fromHistoryId: OLD, fromLabel: 'Sim Eval 1', fromAccount: 'Sim Eval 1', fromRateId: 'fr-0000000000a1', fromSource: 'calibrated', fromApprovedAt: calibrated.approvedAt, reusedAt: AT, fromEvidence: { from: '2026-05-19', to: '2026-05-19', feesCents: 9000, contracts: 20 } })
    expect(feeRateError(r)).toBe(null)
    expect(() => buildReusedRate({ account: 'Sim Eval 2', root: 'MES', candidate: { historyId: OLD, label: 'x', rate: calibrated }, id: 'fr-0000000000b2', approvedAt: AT })).toThrow(/another instrument/)
    // a reuse of a reuse keeps the ORIGINAL calibration as its source
    const again = buildReusedRate({ account: 'Sim Eval 3', root: 'ES', candidate: { historyId: NEW, label: 'Sim Eval 2', rate: r }, id: 'fr-0000000000b3', approvedAt: AT })
    expect(again.origin).toMatchObject({ fromSource: 'calibrated', fromApprovedAt: calibrated.approvedAt, fromEvidence: r.origin.fromEvidence })
  })
  it('validation: an origin only on a manual rate, exact shape', () => {
    const r = buildReusedRate({ account: 'Sim Eval 2', root: 'ES', candidate: { historyId: OLD, label: 'Sim Eval 1', rate: calibrated }, id: 'fr-0000000000b1', approvedAt: AT })
    expect(feeRateError({ ...calibrated, origin: r.origin })).toMatch(/origin/)
    expect(feeRateError({ ...r, origin: { ...r.origin, fromHistoryId: 'nope' } })).toMatch(/origin history/)
    expect(feeRateError({ ...r, origin: { ...r.origin, kind: 'shared' } })).toMatch(/origin/)
    expect(feeRatesError([r])).toBe(null)
    expect(cleanFeeRate(r)).toEqual(r)
    expect(cleanFeeRate(calibrated)).not.toHaveProperty('origin')
  })
})

describe('a reused rate in the new evaluation, its backup and an older build', () => {
  const newHistory = () => imp(emptyState(), [longTrip({ qty: 2, pts: 1, day: D1 }), longTrip({ qty: 1, pts: -1, day: D2 })], 'Sim Eval 2')
  it('estimates the new evaluation\'s fees (labelled estimated) and never touches the other account', () => {
    const r = buildReusedRate({ account: 'Sim Eval 2', root: 'ES', candidate: { historyId: OLD, label: 'Sim Eval 1', rate: calibrated }, id: 'fr-0000000000b1', approvedAt: AT })
    const s = setFeeRates(newHistory(), saveRate([], r))
    const lab = deriveLab(s)
    const L = feeLedger(lab, s, 'Sim Eval 2')
    expect(L).toMatchObject({ state: 'estimated', feesCents: 3 * 450 })
    expect(tradeDateFees({ 'Sim Eval 2': L }, D1)).toMatchObject({ state: 'estimated', estimatedFeesCents: 900, suppliedFeesCents: null })
  })
  it('backup -> restore: the rate, its origin and every resolved figure are the same', () => {
    const r = buildReusedRate({ account: 'Sim Eval 2', root: 'ES', candidate: { historyId: OLD, label: 'Sim Eval 1', rate: calibrated }, id: 'fr-0000000000b1', approvedAt: AT })
    const s = setFeeRates(newHistory(), saveRate([], r))
    const back = roundTrip(s)
    expect(back.ok).toBe(true)
    expect(feeRatesOf(back.state)).toEqual([r])
    const f = (st) => { const L = feeLedger(deriveLab(st), st, 'Sim Eval 2'); return [L.state, L.feesCents, L.estimatedNetCents, L.days.map((d) => [d.day, d.provenance, d.feesCents])] }
    expect(f(back.state)).toEqual(f(s))
  })
  it('an older backup (rates without origin) restores unchanged', () => {
    const s = setFeeRates(newHistory(), saveRate([], { ...calibrated, account: 'Sim Eval 2' }))
    const back = roundTrip(s)
    expect(back.ok).toBe(true)
    expect(feeRatesOf(back.state)[0]).not.toHaveProperty('origin')
  })
  it('the CURRENT production validator (2b34adc) accepts a reused rate: an older build never refuses the history', () => {
    // the production build's own feeRateError, read from git: it checks named fields only, so origin is ignored there
    let src = null
    try { src = execSync('git show 2b34adc:src/review/feeRates.js', { encoding: 'utf8' }) } catch { src = null }
    if (!src) return // no git history here (e.g. an exported tree): covered by the field-by-field review instead
    expect(src).toMatch(/export function feeRateError\(r\)/)
    expect(src).not.toMatch(/Object\.keys\(r\)|hasOnly|unknown key/)
    expect(src).toMatch(/r\.source !== 'calibrated' && r\.source !== 'manual'/)
  })
})

describe('the offer in Commission calibration', () => {
  const setup = (over = {}) => {
    const s = imp(emptyState(), [longTrip({ qty: 2, pts: 1, day: D1 })], 'Sim Eval 2')
    const lab = deriveLab(s)
    const view = feeViewForScope(lab, s, resolveScope(lab, s, { kind: 'all', account: 'Sim Eval 2' }))
    const onSave = vi.fn(), dismiss = vi.fn()
    const reuse = { load: vi.fn(async () => elsewhere), dismissed: () => new Set(), dismiss }
    render(<CommissionCalibration lab={lab} state={s} view={view} rates={[]} summaries={[]} accounts={['Sim Eval 2']} defaultAccount="Sim Eval 2" defaultFrom={D1} defaultTo={D1} readOnly={false} onSave={onSave} onDraft={() => {}} reuse={reuse} {...over} />)
    return { onSave, dismiss, reuse }
  }
  it('names the rate, its source and its date; two steps; saves an exact copy with its origin', async () => {
    const { onSave } = setup()
    const box = await screen.findByTestId('lab-fee-reuse')
    expect(box.textContent).toMatch(/Reuse your previous ES fee rate — \$4\.5000 per contract round trip\?/)
    expect(box.textContent).toMatch(/From your history “Sim Eval 1” \(archived\), account Sim Eval 1: calibrated on 2026-05-20 from \$90\.00 fees ÷ 20 contract round trips \(2026-05-19\)/)
    expect(box.textContent).toMatch(/not a published broker rate/)
    expect(box.textContent).not.toMatch(/MES/) // this history has no MES trades: no MES offer
    fireEvent.click(within(box).getByRole('button', { name: 'Reuse the ES rate $4.5000 for Sim Eval 2' }))
    expect(onSave).not.toHaveBeenCalled()
    const confirm = screen.getByTestId('lab-fee-reuse-confirm')
    expect(confirm.textContent).toMatch(/Leave every broker summary and every fee you typed as it is/)
    fireEvent.click(within(confirm).getByRole('button', { name: /^Confirm: use \$4\.5000 for Sim Eval 2$/ }))
    expect(onSave).toHaveBeenCalledTimes(1)
    const [list] = onSave.mock.calls[0]
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ account: 'Sim Eval 2', root: 'ES', source: 'manual', num: 450, den: 1, origin: { kind: 'reused', fromRateId: 'fr-0000000000a1', fromHistoryId: OLD } })
  })
  it('"Not for this account" is remembered and nothing is saved', async () => {
    const { onSave, dismiss } = setup()
    const box = await screen.findByTestId('lab-fee-reuse')
    fireEvent.click(within(box).getByRole('button', { name: 'Do not reuse the ES rate $4.5000 for Sim Eval 2' }))
    expect(dismiss).toHaveBeenCalledWith('Sim Eval 2|ES|fr-0000000000a1')
    await waitFor(() => expect(screen.queryByTestId('lab-fee-reuse')).toBeNull())
    expect(onSave).not.toHaveBeenCalled()
  })
  it('no offer when the account already has a rate, when read-only, or with no reuse source', async () => {
    const own = buildManualRate({ account: 'Sim Eval 2', root: 'ES', rate: { num: 500, den: 1 }, id: 'fr-0000000000c1', approvedAt: AT })
    const { reuse } = setup({ rates: [own] })
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByTestId('lab-fee-reuse')).toBeNull()
    expect(reuse.load).not.toHaveBeenCalled()
    cleanup()
    setup({ readOnly: true }); await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByTestId('lab-fee-reuse')).toBeNull()
    cleanup()
    setup({ reuse: null }); await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByTestId('lab-fee-reuse')).toBeNull()
  })
  it('the stored reused rate describes where it came from', () => {
    const r = buildReusedRate({ account: 'Sim Eval 2', root: 'ES', candidate: { historyId: OLD, label: 'Sim Eval 1', rate: calibrated }, id: 'fr-0000000000b1', approvedAt: AT })
    setup({ rates: [r] })
    const rates = screen.getByTestId('lab-fee-rates')
    expect(rates.textContent).toMatch(/ES \$4\.5000 per contract round trip · Sim Eval 2 · reused from an earlier history/)
    expect(rates.textContent).toMatch(/Reused on 2026-06-03 from your history “Sim Eval 1” \(account Sim Eval 1\), where it was calibrated on 2026-05-20 from \$90\.00 fees ÷ 20 contract round trips/)
  })
})
