// Universal futures, Slice 1 — the curated major futures on the trusted Tradovate Performance save path. SYNTHETIC only:
// every expected figure comes from fixtures/futuresSynthetic.js OFFICIAL (CME specs typed independently of the registry),
// never from the code under test.
import { describe, it, expect } from 'vitest'
import { INSTRUMENTS, ROOTS, SIZING_ROOTS, POINT_VALUES, TICK_SIZES, parseContract, rootOfInstrument, contractMonthOf, sameFamily, onTick, sizingSupported, familyOf, priceDigits, pointDigits, priceDigitsOfSymbol, pointValueText } from './registry.js'
import config from '../engine/config.js'
import { POINT_VALUE_USD as FROZEN_BASE_POINT_VALUES } from '../review/config.js'
import { parsePerformanceCsv, symbolRoot } from '../review/performance.js'
import { emptyState, addImport } from '../review/store.js'
import { deriveLab } from '../review/index.js'
import { sha256Hex } from '../review/sha256.js'
import { journalCandidates } from '../review/journalCandidates.js'
import { executionSnapshot } from '../review/executionSnapshot.js'
import { performanceView, ALL, progress, tripMeasures } from '../review/performanceAnalytics.js'
import { prepareArchive, parseArchive } from '../review/archive.js'
import { assessCalibration } from '../review/feeRates.js'
import { grossToleranceCents, FEE_ROOTS } from '../review/feeConfig.js'
import { contractOf } from '../review/tradeDetail.js'
import { csvJournalDoc } from '../journal/csvSync.js'
import { csvFacts, validateCsvConfirm, csvRootOf } from '../journal/csvConfirm.js'
import { csvConfirmState, tradeSpanOf } from '../journal/csvConfirmState.js'
import { instrumentRootOf, journalFacets, matches, EMPTY_FILTERS } from '../journal/journalFilters.js'
import { parseNtInstrument } from '../import/adapters/ninjatraderCommon.js'
import { OFFICIAL, LEVEL, CONTRACT, futRow, futCsv, grossCentsOf, nextFillId } from '../test/fixtures/futuresSynthetic.js'

const TZ = 'America/New_York'
const META = { archiveId: 'th-' + 'f'.repeat(32), revision: 1, savedAt: '2026-11-17T12:00:00.000Z', commit: 'test' }
const parse = (rows, accountLabel = 'Sim F') => parsePerformanceCsv(futCsv(rows), { importId: 'i', fileName: 'f.csv', accountLabel, timeZone: TZ })
const imp = (s, rows, fileName, accountLabel = 'Sim F') => {
  const text = futCsv(rows)
  const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: TZ }
  const parsed = parsePerformanceCsv(text, meta)
  expect(parsed.errors).toEqual([])
  return addImport(s, parsed, meta)
}
const D1 = '2026-11-09', D2 = '2026-11-10', D3 = '2026-11-11'
// a long or short round trip of `ticks` ticks per contract on root at the root's level
const trip = (root, { ticks = 4, qty = 1, dir = 'long', day = D2, at = '10:00:00', out = '10:03:00', sym = CONTRACT[root] } = {}) => {
  const o = OFFICIAL[root]
  const p0 = LEVEL[root], p1 = Math.round((p0 + ticks * o.tick) / o.tick) * o.tick
  return dir === 'long'
    ? futRow({ sym, buy: nextFillId(), sell: nextFillId(), qty, bp: p0, sp: p1, day, at, out })
    : futRow({ sym, buy: nextFillId(), sell: nextFillId(), qty, bp: p1, sp: p0, day, at: out, out: at })
}

describe('the instrument registry = the official CME specifications', () => {
  it('holds exactly the 16 curated roots (8 markets, standard + micro)', () => {
    expect([...ROOTS].sort()).toEqual(Object.keys(OFFICIAL).sort())
    expect(new Set(ROOTS.map(familyOf)).size).toBe(8)
    for (const f of new Set(ROOTS.map(familyOf))) expect(ROOTS.filter((r) => familyOf(r) === f).map((r) => INSTRUMENTS[r].size).sort()).toEqual(['micro', 'standard'])
  })
  it.each(Object.keys(OFFICIAL))('%s: point value, tick and tick value', (root) => {
    const o = OFFICIAL[root], i = INSTRUMENTS[root]
    expect(i.pointValue).toBe(o.pv)
    expect(i.tick).toBe(o.tick)
    expect(i.tickValueCents).toBe(Math.round(o.tickUsd * 100))
    expect(POINT_VALUES[root]).toBe(o.pv)
    expect(TICK_SIZES[root]).toBe(o.tick)
  })
  it('ES and MES equal the frozen engine sizing config and the frozen review base (no drift)', () => {
    for (const r of ['ES', 'MES']) { expect(POINT_VALUES[r]).toBe(config.sizing.pointValue[r]); expect(POINT_VALUES[r]).toBe(FROZEN_BASE_POINT_VALUES[r]); expect(TICK_SIZES[r]).toBe(config.sizing.tickSize) }
    expect(Object.keys(config.sizing.pointValue).sort()).toEqual([...SIZING_ROOTS].sort())
  })
  it('size suggestions are ES / MES only; every other root says sizing is unavailable', () => {
    expect(ROOTS.filter(sizingSupported).sort()).toEqual(['ES', 'MES'])
  })
  it('fee rates may be set for every supported root, and only those', () => {
    expect([...FEE_ROOTS].sort()).toEqual([...ROOTS].sort())
  })
})

describe('contract symbols', () => {
  it('reads roots with digits and longest-first (M2K, MNQ never NQ, SIL never SI, MES never ES)', () => {
    expect(parseContract('M2KZ6')).toEqual({ root: 'M2K', month: 'Z', yearDigits: '6' })
    expect(parseContract('MNQZ6').root).toBe('MNQ')
    expect(parseContract('SILH27').root).toBe('SIL')
    expect(parseContract('MNGF7').root).toBe('MNG')
    expect(parseContract('ZBZ6')).toBeNull() // not curated: never guessed
    expect(parseContract('NQ')).toBeNull()
    for (const [raw, want] of [['MESZ6', 'MES'], ['ESZ6', 'ES'], ['SIZ6', 'SI'], ['SILZ6', 'SIL'], ['mnq', 'MNQ'], ['NQ 2 lots', 'NQ'], ['M2K', 'M2K'], ['SILVER', null], ['ZBZ6', null], ['', null]]) expect(rootOfInstrument(raw)).toBe(want)
    expect(symbolRoot('M2KZ6')).toBe('M2K')
  })
  it('contract months: listed months only; one-digit year resolved from the trade date', () => {
    expect(contractMonthOf('CLF7', '2026-12-10')).toEqual({ root: 'CL', month: 'January', year: 2027 })
    expect(contractMonthOf('NGX6', '2026-10-20')).toEqual({ root: 'NG', month: 'November', year: 2026 })
    expect(contractMonthOf('MGCZ6', '2026-11-10')).toEqual({ root: 'MGC', month: 'December', year: 2026 })
    expect(contractMonthOf('MGCX6', '2026-10-20')).toEqual({ root: 'MGC', month: 'November', year: 2026 }) // 3 consecutive months are listed
    expect(contractMonthOf('NQX6', '2026-10-01')).toBeNull() // equity index: quarterly only
    expect(contractMonthOf('ESZ26', '2026-11-10')).toEqual({ root: 'ES', month: 'December', year: 2026 })
    expect(contractOf('M2KZ6', Date.parse('2026-11-10T15:00:00Z'))).toEqual({ root: 'M2K', month: 'December', year: 2026 })
    expect(contractOf('ESZ6', Date.parse('2026-10-16T13:00:00Z'))).toEqual({ root: 'ES', month: 'December', year: 2026 }) // unchanged
  })
  it('NinjaTrader instrument names map to the same roots (shared registry)', () => {
    expect(parseNtInstrument('MNQ 12-26')).toMatchObject({ root: 'MNQ', symbol: 'MNQZ26' })
    expect(parseNtInstrument('M2K DEC26')).toMatchObject({ root: 'M2K', symbol: 'M2KZ26' })
    expect(parseNtInstrument('ZB 12-26')).toMatchObject({ unsupported: true })
  })
  it('tick grid per root', () => {
    expect(onTick('NG', 3.457)).toBe(true); expect(onTick('NG', 3.4575)).toBe(false)
    expect(onTick('SI', 31.535)).toBe(true); expect(onTick('SI', 31.532)).toBe(false)
    expect(onTick('YM', 44001)).toBe(true); expect(onTick('YM', 44000.5)).toBe(false)
    expect(onTick('RTY', 2300.3)).toBe(true); expect(onTick('RTY', 2300.25)).toBe(false)
  })
})

describe('Tradovate Performance CSV: every curated root parses with exact gross (long and short)', () => {
  it.each(Object.keys(OFFICIAL))('%s', (root) => {
    const rows = [trip(root, { ticks: 7, qty: 2, dir: 'long' }), trip(root, { ticks: 3, qty: 1, dir: 'short', at: '11:00:00', out: '11:05:00' })]
    const r = parse(rows)
    expect(r.errors).toEqual([])
    expect(r.lots).toHaveLength(2)
    const [a, b] = r.lots
    expect(a).toMatchObject({ root, pointValue: OFFICIAL[root].pv, tick: OFFICIAL[root].tick, direction: 'long', grossCents: 7 * 2 * Math.round(OFFICIAL[root].tickUsd * 100) })
    expect(b).toMatchObject({ direction: 'short', grossCents: -3 * Math.round(OFFICIAL[root].tickUsd * 100) })
    for (const l of r.lots) expect(l.reportedPnlCents).toBe(l.grossCents) // the file's pnl reconciles
  })
  it('a _tickSize that is not the root\'s exchange tick is refused (never re-scaled)', () => {
    const r = parse([futRow({ sym: 'NQZ6', buy: '1', sell: '2', bp: 21000, sp: 21001, day: D2, at: '10:00:00', out: '10:01:00', tickSize: 0.1 })])
    expect(r.ok).toBe(false)
    expect(r.errors[0].message).toMatch(/_tickSize 0.1 is not the NQ tick \(0.25\)/)
  })
  it('a price off the root\'s tick grid is refused', () => {
    const r = parse([futRow({ sym: 'SIZ6', buy: '1', sell: '2', bp: 31.532, sp: 31.6, day: D2, at: '10:00:00', out: '10:01:00', pnl: 34000 })])
    expect(r.ok).toBe(false)
    expect(r.errors[0].message).toMatch(/not on the 0.005 tick grid/)
  })
  it('an unsupported root is refused with the supported list', () => {
    const r = parse([futRow({ sym: 'ZBZ6', buy: '1', sell: '2', bp: 115, sp: 116, day: D2, at: '10:00:00', out: '10:01:00', pnl: 100000 })])
    expect(r.ok).toBe(false)
    expect(r.errors[0].message).toMatch(/unsupported instrument "ZBZ6" \(supported roots: ES, MES, NQ, MNQ/)
  })
  it('a file pnl that disagrees with the prices fails reconciliation (a wrong multiplier is caught)', () => {
    // MNQ priced as if it were NQ ($20 a point instead of $2)
    const text = futCsv([futRow({ sym: 'MNQZ6', buy: '1', sell: '2', bp: 21000, sp: 21001, day: D2, at: '10:00:00', out: '10:01:00', pnl: 2000 })])
    const meta = { importId: sha256Hex(text), fileName: 'x.csv', accountLabel: 'Sim F', timeZone: TZ }
    const s = addImport(emptyState(), parsePerformanceCsv(text, meta), meta).state
    const lab = deriveLab(s)
    expect(lab.recon.ok).toBe(false)
    expect(lab.recon.checks.find((c) => c.status === 'fail').detail).toMatch(/file says \$20\.00, prices give \$2\.00/)
  })
})

describe('an invented MNQ day with the structure of a real Tradovate export (a shared fill, a scaled-in short, 1- and 2-lots, shorts and longs)', () => {
  // EVERY value here is invented (ids, prices, times, sizes, results). No figure is taken from any private file: the
  // owner-supplied export is verified privately and never committed (docs/cockpit2/FUTURES_INSTRUMENTS.md §3).
  const R = [
    futRow({ sym: 'MNQZ6', buy: '600000000101', sell: '600000000102', qty: 1, bp: 21240.5, sp: 21243.25, day: D2, at: '10:14:09', out: '10:12:51' }),
    futRow({ sym: 'MNQZ6', buy: '600000000103', sell: '600000000104', qty: 1, bp: 21236.0, sp: 21231.75, day: D2, at: '10:16:40', out: '10:21:02' }),
    futRow({ sym: 'MNQZ6', buy: '600000000107', sell: '600000000106', qty: 1, bp: 21180.25, sp: 21262.0, day: D2, at: '11:05:30', out: '10:44:12' }),
    futRow({ sym: 'MNQZ6', buy: '600000000107', sell: '600000000105', qty: 1, bp: 21180.25, sp: 21255.5, day: D2, at: '11:05:30', out: '10:43:58' }),
    futRow({ sym: 'MNQZ6', buy: '600000000108', sell: '600000000109', qty: 2, bp: 21190.75, sp: 21184.25, day: D2, at: '11:20:11', out: '11:20:47' }),
    futRow({ sym: 'MNQZ6', buy: '600000000110', sell: '600000000111', qty: 2, bp: 21187.5, sp: 21190.0, day: D2, at: '11:31:03', out: '11:36:40' }),
    futRow({ sym: 'MNQZ6', buy: '600000000112', sell: '600000000113', qty: 2, bp: 21189.25, sp: 21191.75, day: D2, at: '11:37:15', out: '11:39:02' }),
  ]
  const WANT = [550, -850, 16350, 15050, -2600, 1000, 1000] // cents per row = points x qty x $2, worked by hand
  it('every row: gross = points x qty x $2 and equals the file pnl', () => {
    const r = parse(R)
    expect(r.errors).toEqual([])
    expect(r.lots.map((l) => l.grossCents)).toEqual(WANT)
    expect(r.lots.map((l) => l.reportedPnlCents)).toEqual(WANT)
    expect(r.lots.map((l) => l.direction)).toEqual(['short', 'long', 'short', 'short', 'long', 'long', 'long'])
  })
  it('reconstruction: the 2-lot short scaled in on two sells and out on one buy is ONE round trip; total gross reconciles', () => {
    const { state } = imp(emptyState(), R, 'mnq.csv')
    const lab = deriveLab(state)
    expect(lab.recon.ok).toBe(true)
    expect(lab.trips).toHaveLength(6)
    expect(lab.trips.reduce((a, t) => a + t.grossCents, 0)).toBe(WANT.reduce((a, b) => a + b, 0))
    const scaled = lab.trips.find((t) => t.qty === 2 && t.direction === 'short')
    expect(scaled).toBeTruthy()
    expect(scaled.grossCents).toBe(16350 + 15050)
    expect(lab.trips.every((t) => t.symbol === 'MNQZ6' && t.tick === 0.25 && t.tickValueCents === 50)).toBe(true)
  })
})

describe('mixed standard / micro and several accounts are never combined into one position', () => {
  const NQ = [trip('NQ', { ticks: 8, at: '10:00:00', out: '10:02:00' })]
  const MNQ = [trip('MNQ', { ticks: 8, at: '10:00:30', out: '10:01:30' })]
  it('NQ and MNQ in one account: separate round trips, each at its own multiplier', () => {
    const { state } = imp(emptyState(), [...NQ, ...MNQ], 'mix.csv')
    const lab = deriveLab(state)
    expect(lab.recon.ok).toBe(true)
    expect(lab.trips.map((t) => [t.symbol, t.grossCents]).sort()).toEqual([['MNQZ6', 400], ['NQZ6', 4000]])
  })
  it('two accounts, same contract and minute: two round trips, each under its own label', () => {
    let s = imp(emptyState(), NQ, 'a.csv', 'Acct A').state
    s = imp(s, [trip('NQ', { ticks: -4, at: '10:00:00', out: '10:02:00' })], 'b.csv', 'Acct B').state
    const lab = deriveLab(s)
    expect(lab.trips.map((t) => [t.accountLabel, t.grossCents]).sort()).toEqual([['Acct A', 4000], ['Acct B', -2000]])
  })
})

describe('duplicate and overlapping imports (non-ES roots)', () => {
  const day1 = [trip('CL', { ticks: 12, day: D1 }), trip('GC', { ticks: -5, day: D1, at: '11:00:00', out: '11:04:00' })]
  const day2 = [trip('CL', { ticks: -3, qty: 3, day: D2 }), trip('M2K', { ticks: 9, qty: 2, day: D2, at: '12:00:00', out: '12:09:00' })]
  const day3 = [trip('SIL', { ticks: 6, day: D3 }), trip('MYM', { ticks: 17, qty: 4, day: D3, at: '13:00:00', out: '13:02:00' })]
  const want = 12 * 1000 + -5 * 1000 + -3 * 3 * 1000 + 9 * 2 * 50 + 6 * 500 + 17 * 4 * 50
  it('the same file twice changes nothing; two overlapping files count each lot once', () => {
    const s1 = imp(emptyState(), [...day1, ...day2], 'a.csv').state
    const again = imp(s1, [...day1, ...day2], 'a.csv')
    expect(again.notice.message).toMatch(/already imported/)
    const s2 = imp(s1, [...day2, ...day3], 'b.csv').state
    const lab = deriveLab(s2)
    expect(lab.recon.ok).toBe(true)
    expect(lab.trips).toHaveLength(6)
    expect(lab.trips.reduce((a, t) => a + t.grossCents, 0)).toBe(want)
  })
  it('backup and restore: the archive re-parses every non-ES row with the same economics', () => {
    const s = imp(imp(emptyState(), [...day1, ...day2], 'a.csv').state, [...day2, ...day3], 'b.csv').state
    const { text, error } = prepareArchive(s, META, {})
    expect(error).toBeFalsy()
    const r = parseArchive(text)
    expect(r.error).toBeFalsy()
    const back = deriveLab(r.restored.state)
    expect(back.recon.ok).toBe(true)
    expect(back.trips.reduce((a, t) => a + t.grossCents, 0)).toBe(want)
    expect(back.trips.map((t) => t.tickValueCents).sort((a, b) => a - b)).toEqual(deriveLab(s).trips.map((t) => t.tickValueCents).sort((a, b) => a - b))
  })
})

describe('analysis tools: dollars add up, points only within one market', () => {
  const many = (root, n, day, base = '10:') => Array.from({ length: n }, (_, i) => trip(root, { ticks: (i % 3) - 1 || 2, day, at: `${base}${String(i * 2).padStart(2, '0')}:00`, out: `${base}${String(i * 2 + 1).padStart(2, '0')}:00` }))
  const rows = [...many('NQ', 6, D1), ...many('NQ', 6, D2), ...many('CL', 6, D2, '13:'), ...many('CL', 6, D3, '13:')]
  const { state } = imp(emptyState(), rows, 'mkt.csv')
  const lab = deriveLab(state)
  it('reconciled; the execution snapshot carries both roots and gross in dollars', () => {
    expect(lab.recon.ok).toBe(true)
    const snap = executionSnapshot(lab, state, journalCandidates(lab, { lotImports: state.lotImports, imports: state.imports }), {})
    const a = snap.accounts.find((x) => x.account === 'Sim F')
    expect(a.coverage.roots).toEqual(['CL', 'NQ'])
    expect(a.money.grossCents).toBe(lab.trips.reduce((x, t) => x + t.grossCents, 0))
  })
  it('all instruments: points figures are withheld across markets; one root restores them', () => {
    const all = performanceView(lab, state, { account: 'Sim F', root: ALL })
    expect(all.header.mixedMarkets).toBe(true)
    expect(all.header.overall.avgPoints).toBeNull()
    expect(all.points.withheld).toBe('mixed-markets')
    const nq = performanceView(lab, state, { account: 'Sim F', root: 'NQ' })
    expect(nq.header.mixedMarkets).toBe(false)
    expect(nq.header.overall.avgPoints).not.toBeNull()
  })
  it('ES + MES (one market) keep their points comparison exactly as before', () => {
    expect(sameFamily(['ES', 'MES'])).toBe(true)
    expect(sameFamily(['NQ', 'MNQ'])).toBe(true)
    expect(sameFamily(['ES', 'NQ'])).toBe(false)
    expect(sameFamily(['SI', 'SIL', 'GC'])).toBe(false)
  })
})

describe('commission calibration never mixes instruments', () => {
  it('the rounding allowance stays under one tick of every instrument in the dates', () => {
    expect(grossToleranceCents(['ES', 'MES'])).toBe(50) // unchanged
    expect(grossToleranceCents(['MNQ'])).toBe(49) // one MNQ tick = 50 cents
    expect(grossToleranceCents(['MYM', 'NQ'])).toBe(49)
    expect(grossToleranceCents(['CL', 'GC'])).toBe(50)
  })
  const three = [trip('NQ', { ticks: 4 }), trip('CL', { ticks: 4, at: '11:00:00', out: '11:01:00' }), trip('GC', { ticks: 4, at: '12:00:00', out: '12:01:00' })]
  const { state } = imp(emptyState(), three, 'three.csv')
  const lab = deriveLab(state)
  const gross = lab.trips.reduce((a, t) => a + t.grossCents, 0)
  const input = { account: 'Sim F', from: D2, to: D2, grossCents: gross, feesCents: 1500, netCents: null, rows: 3, winners: null, losers: null }
  it('three instruments under one fee total are refused, even with one rate given (latent defect fixed)', () => {
    expect(assessCalibration(input, lab, state).refusals.map((r) => r.code)).toContain('blended-many')
    const k = assessCalibration(input, lab, state, { known: { root: 'NQ', num: 400, den: 1 } })
    expect(k.rates).toEqual([])
    expect(k.refusals.map((r) => r.code)).toContain('blended-many')
  })
  it('a one-instrument CL day calibrates a CL rate only', () => {
    const one = imp(emptyState(), [trip('CL', { ticks: 4, qty: 3 })], 'cl.csv').state
    const l1 = deriveLab(one)
    const a = assessCalibration({ ...input, grossCents: l1.trips[0].grossCents, feesCents: 1200, rows: 1 }, l1, one)
    expect(a.refusals).toEqual([])
    expect(a.rates).toEqual([{ root: 'CL', num: 400, den: 1 }])
  })
  it('a one-tick MNQ difference between broker gross and CSV gross is a mismatch, not rounding', () => {
    const one = imp(emptyState(), [trip('MNQ', { ticks: 4 })], 'mnq.csv').state
    const l1 = deriveLab(one)
    const a = assessCalibration({ ...input, grossCents: l1.trips[0].grossCents + 50, feesCents: 124, rows: 1 }, l1, one)
    expect(a.refusals.map((r) => r.code)).toContain('gross-mismatch')
  })
})

describe('Journal: a non-ES CSV round trip is recorded, filtered and confirmed with its own contract economics', () => {
  // three covered trading days so the middle day's trades are complete and offered to the Journal
  const rows = [trip('MNQ', { ticks: 4, day: D1 }), trip('MNQ', { ticks: 10, qty: 2, day: D2 }), trip('MNQ', { ticks: -2, day: D3 })]
  const { state } = imp(emptyState(), rows, 'j.csv')
  const cands = journalCandidates(deriveLab(state), { historyId: 'h1', lotImports: state.lotImports }).candidates
  const c = cands.find((x) => x.tradingDay === D2)
  const doc = { id: c.syncId, ...csvJournalDoc(c, { historyId: 'h1' }) }
  it('the record names the contract; its gross is the CSV gross at $2 a point', () => {
    expect(doc.instrument).toBe('MNQZ6')
    expect(doc.roundTrip.grossPnl).toBe(10) // 10 ticks = 2.50 points x 2 contracts x $2
    expect(csvConfirmState(doc)).toBe('unconfirmed') // arrives unconfirmed: never counted until the owner confirms
  })
  it('the Journal reads its root as MNQ (filter, facets, look-alike span)', () => {
    expect(instrumentRootOf(doc)).toBe('MNQ')
    expect(journalFacets([doc]).instruments).toEqual(['MNQ'])
    expect(matches(doc, { ...EMPTY_FILTERS, instrument: 'MNQ' })).toBe(true)
    expect(matches(doc, { ...EMPTY_FILTERS, instrument: 'NQ' })).toBe(false)
    expect(tradeSpanOf(doc).root).toBe('MNQ')
  })
  it('confirmation: facts at $2 a point, the stop on the 0.25 grid, risk in MNQ dollars', () => {
    expect(csvFacts(doc)).toMatchObject({ root: 'MNQ', pointValue: 2, qty: 2, grossCents: 1000 })
    const entry = doc.roundTrip.entryAvg
    expect(validateCsvConfirm(doc, { stop: String(entry - 5.1), ruleAdherence: true }).errors.stop).toMatch(/multiple of 0.25/)
    const v = validateCsvConfirm(doc, { stop: String(entry - 5), ruleAdherence: true })
    expect(v.ok).toBe(true)
    expect(v.value).toMatchObject({ pointValue: 2, riskPts: 5, riskUsd: 20, points: 2.5, resultR: 0.5, pnlBasis: 'gross', grossPnl: 10 })
  })
})

describe('review fixes (financial + accessibility reviews, 2026-11-17)', () => {
  it('display decimals follow the contract tick (ES / MES unchanged at 2; SI / NG at 3)', () => {
    expect(priceDigits('ES')).toBe(2); expect(priceDigits('MES')).toBe(2); expect(priceDigits('CL')).toBe(2); expect(priceDigits('YM')).toBe(2)
    expect(priceDigits('SI')).toBe(3); expect(priceDigits('NG')).toBe(3); expect(priceDigits('ZB')).toBe(2)
    expect(pointDigits(['SI', 'SIL'])).toBe(3); expect(pointDigits([])).toBe(2)
    expect(priceDigitsOfSymbol('NGF7')).toBe(3); expect(priceDigitsOfSymbol('ESZ6')).toBe(2)
  })
  it('point values read as money ($0.50, $5, $10,000)', () => {
    expect(['MYM', 'MES', 'NG', 'SI'].map(pointValueText)).toEqual(['$0.50', '$5', '$10,000', '$5,000'])
  })
  const many = (root, n, day, base = '10:') => Array.from({ length: n }, (_, i) => trip(root, { ticks: (i % 3) + 1, day, at: `${base}${String(i * 2).padStart(2, '0')}:00`, out: `${base}${String(i * 2 + 1).padStart(2, '0')}:00` }))
  it('Progress: average points are withheld when the trades span markets, kept within one market', () => {
    const { state } = imp(emptyState(), [...many('NQ', 25, D1), ...many('CL', 25, D2, '13:')], 'p.csv')
    const lab = deriveLab(state)
    const ms = lab.trips.map((t) => tripMeasures(t))
    const mixed = progress(ms)
    const w = mixed.find((x) => x && x.kind === 'trades' && x.available)
    expect(w).toBeTruthy()
    expect(w.recent.avgPoints).toBeNull(); expect(w.previous.avgPoints).toBeNull()
    const nqOnly = progress(ms.filter((m) => m.root === 'NQ'))
    const w2 = nqOnly.find((x) => x && x.kind === 'trades' && x.available)
    if (w2) expect(w2.recent.avgPoints).not.toBeNull()
  })
  it('the points histogram (bins registered for S&P points) is withheld for another market, kept for ES / MES', () => {
    const { state } = imp(emptyState(), [...many('CL', 12, D1), ...many('CL', 12, D2)], 'cl.csv')
    const lab = deriveLab(state)
    expect(performanceView(lab, state, { account: 'Sim F', root: 'CL' }).points.withheld).toBe('bins-sp500-only')
    const es = imp(emptyState(), [...many('MES', 12, D1), ...many('MES', 12, D2)], 'mes.csv').state
    const v = performanceView(deriveLab(es), es, { account: 'Sim F', root: 'MES' })
    expect(v.points.withheld).toBeUndefined()
    expect(v.points.bins.length).toBeGreaterThan(0)
  })
  it('CSV confirmation still reads 1-4 year digits as before (ESZ2026 -> ES), any curated root', () => {
    const rec = (instrument) => ({ source: 'tradovate-csv', instrument })
    expect(csvRootOf(rec('ESZ2026'))).toBe('ES'); expect(csvRootOf(rec('mnqz6'))).toBe('MNQ'); expect(csvRootOf(rec('ZBZ6'))).toBeNull()
  })
})
