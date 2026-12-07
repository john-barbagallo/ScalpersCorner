// @vitest-environment node
// Fixture 20: commission rates in the trading-history file, the device copy's format and the all-histories bundle; files from
// before rates existed; hostile content. SYNTHETIC data only.
import { describe, it, expect } from 'vitest'
import { emptyState, addImport, setFeeRates, feeRatesOf, setBrokerSummaries, setDayFee } from './store.js'
import { prepareArchive, parseArchive } from './archive.js'
import { parsePerformanceCsv } from './performance.js'
import { sha256Hex } from './sha256.js'
import { buildManualRate, buildCalibratedRate, assessCalibration, saveRate, deactivateRate } from './feeRates.js'
import { deriveLab } from './index.js'
import { feeLedger } from './feeView.js'
import { prepareHistoryBundle, verifyHistoryBundle, readZip } from './historyBundle.js'
import { buildPackage, parsePackage, applyPackage } from './package.js'
import { feeCsv, longTrip } from '../test/fixtures/feeSynthetic.js'

const D1 = '2026-05-04', D2 = '2026-05-05'
const AT = '2026-05-07T12:00:00.000Z'
const META = { archiveId: 'th-' + 'c'.repeat(32), revision: 1, savedAt: AT, commit: 'test' }
const base = () => {
  const text = feeCsv([longTrip({ qty: 10, pts: 1, day: D1 }), longTrip({ qty: 2, pts: 1, day: D2 })])
  const meta = { importId: sha256Hex(text), fileName: 'a.csv', accountLabel: 'Sim A', timeZone: 'America/New_York' }
  return addImport(emptyState(), parsePerformanceCsv(text, meta), meta).state
}
const summary = { id: 'bs-00000000000a', account: 'Sim A', from: D1, to: D1, rows: null, grossCents: 50000, feesCents: 4700, netCents: null, winners: null, losers: null, note: '', enteredAt: AT }
const rated = () => {
  const s = setBrokerSummaries(base(), [summary])
  const assessed = assessCalibration({ ...summary }, deriveLab(s), s)
  const cal = buildCalibratedRate(assessed, { root: 'ES', id: 'fr-00000000000a', approvedAt: AT, summaryId: summary.id })
  const man = buildManualRate({ account: 'Sim A', root: 'MES', rate: { num: 745, den: 2 }, id: 'fr-00000000000b', approvedAt: AT, appliesFrom: D2 })
  const old = deactivateRate([buildManualRate({ account: 'Sim A', root: 'MES', rate: { num: 100, den: 1 }, id: 'fr-00000000000c', approvedAt: AT })], 'fr-00000000000c', AT)
  return setFeeRates(s, [...saveRate([cal], man), ...old])
}
const roundTrip = (s) => {
  const { text, error } = prepareArchive(s, META, {})
  expect(error).toBeUndefined()
  const r = parseArchive(text)
  expect(r.error).toBeUndefined()
  return { text, restored: r.restored }
}

describe('fixture 20: the history file', () => {
  it('keeps every rate exactly: active, inactive, provenance and exact fractions', () => {
    const s = rated()
    const { restored } = roundTrip(s)
    expect(feeRatesOf(restored.state)).toEqual(feeRatesOf(s))
  })
  it('restores the same estimates and the same provenance', () => {
    const s = rated()
    const { restored } = roundTrip(s)
    const a = feeLedger(deriveLab(s), s, 'Sim A'), b = feeLedger(deriveLab(restored.state), restored.state, 'Sim A')
    expect(b.state).toBe(a.state)
    expect(b.feesCents).toBe(a.feesCents)
    expect(b.days).toEqual(a.days)
    expect(b.blocks).toEqual(a.blocks)
  })
  it('a history with no rates writes exactly the file it always wrote, and an old file restores with none', () => {
    const plain = setDayFee(base(), D1, 500)
    const emptied = setFeeRates(plain, [])
    expect(emptied).not.toHaveProperty('feeRates')
    const a = prepareArchive(plain, META, {}).text
    expect(prepareArchive(emptied, META, {}).text).toBe(a)
    expect(JSON.parse(a).payload).not.toHaveProperty('feeRates')
    const r = parseArchive(a)
    expect(feeRatesOf(r.restored.state)).toEqual([])
    expect(r.restored.state.external.dayFeesCents[D1]).toBe(500)
  })
  it('restoring is deterministic: the file replaces the session, including its rates, with no merge', () => {
    const withRates = roundTrip(rated()).restored.state
    expect(feeRatesOf(withRates)).toHaveLength(3)
    const without = parseArchive(prepareArchive(base(), META, {}).text).restored.state
    expect(feeRatesOf(without)).toEqual([]) // nothing carries over from what was on screen: the restore is the file's state
  })
  it('refuses a damaged file and a rate that was edited by hand', () => {
    const { text } = roundTrip(rated())
    const edited = JSON.parse(text)
    edited.payload.feeRates[0].appliesFrom = '2026-05-05'
    expect(parseArchive(JSON.stringify(edited)).error).toMatch(/checksum/)
  })
  it('a rate with hostile content is refused before it is ever used', () => {
    const s = rated()
    const bad = { ...s, feeRates: [{ ...s.feeRates[0], num: -5 }] }
    const r = prepareArchive(bad, META, {})
    expect(r.error).toBeTruthy()
  })
  it('stored rows and typed fees are byte-identical with and without rates: an overlay stores nothing in them', () => {
    const plain = setDayFee(setBrokerSummaries(base(), [summary]), D2, 300)
    const withRates = setFeeRates(plain, rated().feeRates)
    const pa = JSON.parse(prepareArchive(plain, META, {}).text).payload
    const pb = JSON.parse(prepareArchive(withRates, META, {}).text).payload
    for (const k of ['imports', 'lots', 'external', 'decisions', 'duplicates', 'conflicts', 'brokerSummaries']) expect(pb[k]).toEqual(pa[k])
  })
})

describe('fixture 20: the all-histories bundle', () => {
  it('carries the rates inside each history, verified', () => {
    const { text } = roundTrip(rated())
    const reg = { revision: 0, implicit: true, activeId: 'h-primary', histories: [{ id: 'h-primary', label: null, type: null, status: 'active', createdAt: null, archivedAt: null, broker: null }] }
    const res = prepareHistoryBundle(reg, { 'h-primary': { kind: 'ok', text } }, { createdAt: AT, commit: 'test' })
    expect(res.error).toBeUndefined()
    expect(verifyHistoryBundle(res.bytes).ok).toBe(true)
    const file = readZip(res.bytes).entries.find((e) => e.name.startsWith('histories/'))
    const restored = parseArchive(new TextDecoder().decode(file.bytes)).restored
    expect(feeRatesOf(restored.state)).toEqual(feeRatesOf(rated()))
  })
})

describe('the saved review', () => {
  it('holds no rates (like broker summaries): loading one leaves the history rates alone', () => {
    const s = rated()
    const pkgText = JSON.stringify(buildPackage(s, AT))
    expect(pkgText).not.toMatch(/feeRates/)
    const parsed = parsePackage(pkgText)
    const applied = applyPackage(s, parsed.pkg).state
    expect(feeRatesOf(applied)).toEqual(feeRatesOf(s))
  })
})
