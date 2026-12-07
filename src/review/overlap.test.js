// Overlapping exports must never count the same executions twice. SYNTHETIC only. Every expected figure comes from `truth`, worked out
// from the list of unique executions alone: no parser, no pairing, no reconstruction, no engine.
import { describe, it, expect } from 'vitest'
import { parsePerformanceCsv } from './performance.js'
import { emptyState, addImport, setFeeRates, setDecisions } from './store.js'
import { deriveLab } from './index.js'
import { buildTrades } from './reconstruct.js'
import { sha256Hex } from './sha256.js'
import { journalCandidates } from './journalCandidates.js'
import { executionSnapshot } from './executionSnapshot.js'
import { labDayCounts } from './dayCounts.js'
import { feeLedger, cutFeeView } from './feeView.js'
import { assessCalibration, buildManualRate, buildCalibratedRate } from './feeRates.js'
import { pairingContradictions, pairingCheck, pairingWarning } from './fillPairing.js'
import { reconcileSummary } from './brokerSummary.js'
import { prepareArchive, parseArchive } from './archive.js'
import { annotateTrip } from './ideas.js'
import { dashboardModel } from '../dashboard/model.js'
import { feeRow, feeCsv } from '../test/fixtures/feeSynthetic.js'

const TZ = 'America/New_York'
const AT = '2026-05-07T12:00:00.000Z'
const META = { archiveId: 'th-' + 'c'.repeat(32), revision: 1, savedAt: AT, commit: 'test' }
const POINT = { ES: 50, MES: 5 }
// executions: [{ side, qty, px, root }] -> gross cents and contract round trips, from the executions alone
const truth = (execs) => ({
  grossCents: execs.reduce((a, e) => a + (e.side === 'sell' ? 1 : -1) * e.px * e.qty * POINT[e.root || 'ES'] * 100, 0),
  contracts: execs.filter((e) => e.side === 'buy').reduce((a, e) => a + e.qty, 0),
})
const imp = (s, rows, fileName, accountLabel = 'Sim A') => {
  const text = feeCsv(rows)
  const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: TZ } // as the app: a file is its bytes
  const parsed = parsePerformanceCsv(text, meta)
  expect(parsed.errors || []).toEqual([])
  return addImport(s, parsed, meta).state
}
const D = '2026-05-04', D2 = '2026-05-05', D3 = '2026-05-06'
const row = (buy, sell, qty, bp, sp, day = D, at = '10:00:00', out = '10:05:00', sym = 'ESM6') => feeRow({ sym, buy, sell, qty, bp, sp, day, at, out })
const snap = (s, lab = deriveLab(s)) => executionSnapshot(lab, s, journalCandidates(lab, { lotImports: s.lotImports, imports: s.imports }), {})
const tripsGross = (lab) => lab.trips.reduce((a, t) => a + t.grossCents, 0)
const tripsQty = (lab) => lab.trips.reduce((a, t) => a + t.qty, 0)
const ok = (s, want, account = 'Sim A') => {
  const lab = deriveLab(s)
  expect(lab.recon.ok).toBe(true)
  expect(tripsGross(lab)).toBe(want.grossCents)
  expect(tripsQty(lab)).toBe(want.contracts)
  const a = snap(s, lab).accounts.find((x) => x.account === account)
  expect(a.money.grossCents).toBe(want.grossCents)
  return { lab, a }
}

// ---- the defect: four unique executions, $125, two honest-looking exports that pair them differently ----
const EXECS = [{ side: 'buy', qty: 1, px: 5000 }, { side: 'buy', qty: 1, px: 5001 }, { side: 'sell', qty: 1, px: 5002 }, { side: 'sell', qty: 1, px: 5001.5 }]
const TRUE = truth(EXECS)
const FILE_A = [row('101', '201', 1, 5000, 5002, D, '10:00:00', '10:02:00'), row('102', '202', 1, 5001, 5001.5, D, '10:01:00', '10:03:00')]
const FILE_B = [row('101', '202', 1, 5000, 5001.5, D, '10:00:00', '10:03:00'), row('102', '201', 1, 5001, 5002, D, '10:01:00', '10:02:00')]

describe('5 · the same fills, paired differently by two exports', () => {
  it('the unique executions are worth $125 on 2 contracts, and each file alone says so', () => {
    expect(TRUE).toEqual({ grossCents: 12500, contracts: 2 })
    ok(imp(emptyState(), FILE_A, 'a.csv'), TRUE)
    ok(imp(emptyState(), FILE_B, 'b.csv'), TRUE)
  })
  const both = imp(imp(emptyState(), FILE_A, 'a.csv'), FILE_B, 'b.csv')
  it('BEFORE the check, the union doubled: $250 on 4 contracts, and every older check passes', () => {
    const lots = Object.values(both.lots)
    const raw = buildTrades(lots)
    expect(raw.trips.reduce((a, t) => a + t.grossCents, 0)).toBe(25000)
    expect(raw.trips.reduce((a, t) => a + t.qty, 0)).toBe(4)
    expect(deriveLab(both).recon.checks.filter((c) => c.status === 'fail').map((c) => c.id)).toEqual(['fill-pairing'])
  })
  it('AFTER: not reconciled, no aggregate anywhere, the files and lines are named, and nothing was removed', () => {
    const lab = deriveLab(both)
    expect(lab.recon.ok).toBe(false)
    expect(lab.analytics).toBeNull()
    const check = lab.recon.checks.find((c) => c.id === 'fill-pairing')
    expect(check.detail).toMatch(/a\.csv|b\.csv/)
    expect(check.detail).toMatch(/line \d+/)
    expect(check.detail).toMatch(/count the same executions twice/)
    expect(Object.keys(both.lots)).toHaveLength(4)
    expect(both.imports.map((i) => i.fileName)).toEqual(['a.csv', 'b.csv'])
    expect(pairingContradictions(both)).toHaveLength(4)
  })
  it('downstream: snapshot withheld, no day counts, no Journal candidates, fee ledger withheld, calibration refused, no dashboard', () => {
    const lab = deriveLab(both)
    const x = snap(both, lab)
    expect(x.status).toBe('withheld')
    expect(x.accounts).toEqual([])
    const j = journalCandidates(lab, { lotImports: both.lotImports, imports: both.imports })
    expect(j.candidates).toEqual([])
    expect(labDayCounts(lab, j)).toBeNull()
    const v = feeLedger(lab, both, 'Sim A')
    expect(v).toMatchObject({ status: 'withheld', state: 'unknown', feesCents: null, grossCents: null })
    const a = assessCalibration({ account: 'Sim A', from: D, to: D, grossCents: TRUE.grossCents, feesCents: 900, netCents: null, rows: null, winners: null, losers: null }, lab, both)
    expect(a.ok).toBe(false)
  })
})

describe('10 · conflicting source boundaries', () => {
  it('a file that pairs across another file\'s rows: caught, not added up', () => {
    const s = imp(imp(emptyState(), FILE_A, 'a.csv'), [row('102', '201', 1, 5001, 5002, D, '10:01:00', '10:02:00')], 'c.csv')
    expect(deriveLab(s).recon.checks.find((c) => c.id === 'fill-pairing').status).toBe('fail')
    expect(deriveLab(s).analytics).toBeNull()
  })
})

describe('overlap that is NOT a contradiction still counts each execution once', () => {
  const R1 = row('301', '401', 2, 5000, 5002, D), R2 = row('302', '402', 1, 5010, 5009, D2), R3 = row('303', '403', 1, 5020, 5021, D3)
  const WANT = truth([{ side: 'buy', qty: 2, px: 5000 }, { side: 'sell', qty: 2, px: 5002 }, { side: 'buy', qty: 1, px: 5010 }, { side: 'sell', qty: 1, px: 5009 }, { side: 'buy', qty: 1, px: 5020 }, { side: 'sell', qty: 1, px: 5021 }])
  it('1 · the identical file twice is one import', () => {
    const s = imp(imp(emptyState(), [R1, R2, R3], 'a.csv'), [R1, R2, R3], 'a.csv')
    expect(s.imports).toHaveLength(1)
    ok(s, WANT)
  })
  it('2 · a real rename (same bytes, new name) is the same file: nothing changes', () => {
    const s = imp(imp(emptyState(), [R1, R2, R3], 'a.csv'), [R1, R2, R3], 'renamed.csv')
    expect(s.imports.map((i) => i.fileName)).toEqual(['a.csv'])
    ok(s, WANT)
  })
  it('2 · the same records in other bytes under another name: two imports, one count', () => {
    const s = imp(imp(emptyState(), [R1, R2, R3], 'a.csv'), [R3, R1, R2], 'other-name.csv')
    expect(s.imports).toHaveLength(2)
    ok(s, WANT)
  })
  it('3 · partially overlapping dates, with no warning: rows both files hold are simply the same rows', () => {
    const s = imp(imp(emptyState(), [R1, R2], 'a.csv'), [R2, R3], 'b.csv')
    ok(s, WANT)
    expect(deriveLab(s).recon.checks.map((c) => c.id)).not.toContain('fill-pairing-unproven')
  })
  it('4 · a later export expanded over earlier dates, in either order', () => {
    ok(imp(imp(emptyState(), [R2], 'a.csv'), [R1, R2, R3], 'b.csv'), WANT)
    ok(imp(imp(emptyState(), [R1, R2, R3], 'b.csv'), [R2], 'a.csv'), WANT)
  })
  it('6 · different fills with the same second and price are distinct and both count', () => {
    const s = imp(emptyState(), [row('311', '411', 1, 5000, 5002, D, '10:00:00', '10:05:00'), row('312', '412', 1, 5000, 5002, D, '10:00:00', '10:05:00')], 'a.csv')
    ok(s, truth([{ side: 'buy', qty: 2, px: 5000 }, { side: 'sell', qty: 2, px: 5002 }]))
    expect(pairingCheck(s)).toBeNull()
  })
  it('7 · a scale-out split across two files is legitimate: the first file never saw the second sell', () => {
    const s = imp(imp(emptyState(), [row('321', '421', 1, 5000, 5002, D, '10:00:00', '10:05:00')], 'a.csv'), [row('321', '422', 1, 5000, 5004, D, '10:00:00', '10:30:00')], 'b.csv')
    expect(pairingCheck(s)).toBeNull()
    ok(s, truth([{ side: 'buy', qty: 2, px: 5000 }, { side: 'sell', qty: 1, px: 5002 }, { side: 'sell', qty: 1, px: 5004 }]))
  })
  it('7 · partial fills and a scale-in repeated in an overlapping file count once', () => {
    const rows = [row('331', '431', 1, 5000, 5003, D, '10:00:00', '10:05:00'), row('332', '431', 2, 5001, 5003, D, '10:01:00', '10:05:00')]
    ok(imp(imp(emptyState(), rows, 'a.csv'), [...rows, R3], 'b.csv'), truth([{ side: 'buy', qty: 1, px: 5000 }, { side: 'buy', qty: 2, px: 5001 }, { side: 'sell', qty: 3, px: 5003 }, { side: 'buy', qty: 1, px: 5020 }, { side: 'sell', qty: 1, px: 5021 }]))
  })
  it('8 · the same contract on two accounts stays apart; the same fills under a second label stay refused', () => {
    const s = imp(imp(emptyState(), [row('341', '441', 1, 5000, 5002)], 'a.csv', 'Sim A'), [row('342', '442', 1, 5000, 5001)], 'b.csv', 'Sim B')
    const lab = deriveLab(s)
    expect(lab.recon.ok).toBe(true)
    const x = snap(s, lab)
    expect(x.accounts.find((a) => a.account === 'Sim A').money.grossCents).toBe(10000)
    expect(x.accounts.find((a) => a.account === 'Sim B').money.grossCents).toBe(5000)
    const same = imp(imp(emptyState(), FILE_A, 'a.csv', 'Sim A'), [...FILE_A].reverse(), 'c.csv', 'Sim B')
    expect(deriveLab(same).recon.ok).toBe(false)
  })
  it('8 · a pairing contradiction names the account and contract it is in', () => {
    const s = imp(imp(imp(emptyState(), FILE_A, 'a.csv'), FILE_B, 'b.csv'), [row('341', '441', 1, 5000, 5002)], 'c.csv', 'Sim B')
    expect(new Set(pairingContradictions(s).map((c) => c.account))).toEqual(new Set(['Sim A']))
  })
  it('9 · mixed ES and MES in overlapping files: each once, and fill ids are read per contract', () => {
    const es = row('351', '451', 1, 5000, 5002), mes = row('352', '452', 2, 5000, 5004, D, '11:00:00', '11:05:00', 'MESM6')
    const { a } = ok(imp(imp(emptyState(), [es], 'a.csv'), [es, mes], 'b.csv'), truth([{ side: 'buy', qty: 1, px: 5000 }, { side: 'sell', qty: 1, px: 5002 }, { side: 'buy', qty: 2, px: 5000, root: 'MES' }, { side: 'sell', qty: 2, px: 5004, root: 'MES' }]))
    expect(a.feeLedger.byRoot).toEqual({ ES: { contracts: 1, grossCents: 10000 }, MES: { contracts: 2, grossCents: 4000 } })
  })
})

describe('11, 12 · annotations and backup', () => {
  const clean = imp(emptyState(), FILE_A, 'a.csv')
  const key = deriveLab(clean).trips[0].tripKey
  const noted = setDecisions(clean, annotateTrip(clean.decisions, key, { stopMoved: 'no' }).decisions)
  it('11 · an import that contradicts leaves every annotation and source row exactly as it was', () => {
    const after = imp(noted, FILE_B, 'b.csv')
    expect(after.decisions).toEqual(noted.decisions)
    expect(Object.values(after.lots).filter((l) => l.source.fileName === 'a.csv').map((l) => l.source.text)).toEqual(Object.values(noted.lots).map((l) => l.source.text))
    expect(deriveLab(after).analytics).toBeNull()
  })
  it('12 · a contradicted history survives backup and restore, still contradicted, annotations and provenance intact', () => {
    const after = imp(noted, FILE_B, 'b.csv')
    const { text, error } = prepareArchive(after, META, {})
    expect(error).toBeFalsy()
    const r = parseArchive(text)
    expect(r.error).toBeFalsy()
    const back = r.restored.state
    expect(back.decisions).toEqual(after.decisions)
    expect(back.lotImports).toEqual(after.lotImports)
    expect(deriveLab(back).recon.checks.find((c) => c.id === 'fill-pairing').status).toBe('fail')
    expect(deriveLab(back).analytics).toBeNull()
  })
  it('12 · a clean overlapping history restores with its count unchanged', () => {
    const R = row('361', '461', 1, 5000, 5002)
    const s = imp(imp(emptyState(), [R], 'a.csv'), [R, row('362', '462', 1, 5000, 5001, D2)], 'b.csv')
    const { text } = prepareArchive(s, META, {})
    ok(parseArchive(text).restored.state, truth([{ side: 'buy', qty: 2, px: 5000 }, { side: 'sell', qty: 1, px: 5002 }, { side: 'sell', qty: 1, px: 5001 }]))
  })
})

describe('13, 14, 15 · fees and date filters on overlapping history', () => {
  // three days, each in an overlapping pair of files. Unique executions: 2 + 1 + 3 contracts
  const R1 = row('371', '471', 2, 5000, 5002, D), R2 = row('372', '472', 1, 5010, 5009, D2), R3 = row('373', '473', 3, 5020, 5021, D3)
  const s0 = imp(imp(emptyState(), [R1, R2], 'a.csv'), [R2, R3], 'b.csv')
  const WANT = truth([{ side: 'buy', qty: 2, px: 5000 }, { side: 'sell', qty: 2, px: 5002 }, { side: 'buy', qty: 1, px: 5010 }, { side: 'sell', qty: 1, px: 5009 }, { side: 'buy', qty: 3, px: 5020 }, { side: 'sell', qty: 3, px: 5021 }])
  it('13 · calibration over the overlap divides by contracts counted once', () => {
    expect(WANT).toEqual({ grossCents: 2 * 2 * 5000 - 5000 + 3 * 5000, contracts: 6 })
    const a = assessCalibration({ account: 'Sim A', from: D, to: D3, grossCents: WANT.grossCents, feesCents: 1800, netCents: null, rows: 3, winners: null, losers: null }, deriveLab(s0), s0)
    expect(a.ok).toBe(true)
    expect(a.rates[0]).toMatchObject({ root: 'ES', num: 300, den: 1 }) // $18.00 / 6, not / 7 with the overlap counted twice
  })
  it('13, fee volume, curve, daily bars and findings: each execution once, through the dashboard', () => {
    const s = setFeeRates(s0, [buildManualRate({ account: 'Sim A', root: 'ES', rate: { num: 300, den: 1 }, id: 'fr-000000000001', approvedAt: AT })])
    const { lab, a } = ok(s, WANT)
    const m = dashboardModel(a, { preset: 'all' }, { tradeDate: D3 })
    expect(m.kpis.grossCents).toBe(WANT.grossCents)
    expect(m.curve.points[m.curve.points.length - 1].cumCents).toBe(WANT.grossCents)
    expect(m.days.reduce((x, d) => x + d.grossCents, 0)).toBe(WANT.grossCents)
    expect(m.kpis.net).toMatchObject({ state: 'estimated', feesCents: 6 * 300, cents: WANT.grossCents - 1800 })
    expect(new Set(m.trips.map((t) => t.tripKey)).size).toBe(lab.trips.length)
    expect(m.trips.map((t) => t.tripKey).every((k) => lab.tripsByKey[k])).toBe(true)
  })
  it('14 · a saved rate whose history becomes contradicted estimates nothing, and its record is left alone', () => {
    const rate = buildManualRate({ account: 'Sim A', root: 'ES', rate: { num: 300, den: 1 }, id: 'fr-000000000001', approvedAt: AT })
    const withRate = setFeeRates(imp(emptyState(), FILE_A, 'a.csv'), [rate])
    expect(feeLedger(deriveLab(withRate), withRate, 'Sim A').state).toBe('estimated')
    const after = imp(withRate, FILE_B, 'b.csv')
    expect(feeLedger(deriveLab(after), after, 'Sim A')).toMatchObject({ status: 'withheld', state: 'unknown', feesCents: null, estimatedNetCents: null })
    expect(after.feeRates).toEqual(withRate.feeRates)
  })
  it('14 · a calibrated rate resting on rows that change by an overlap stops: no estimate from changed evidence', () => {
    const s = imp(emptyState(), [row('381', '481', 2, 5000, 5002, D)], 'a.csv')
    const lab = deriveLab(s)
    const a = assessCalibration({ account: 'Sim A', from: D, to: D, grossCents: 20000, feesCents: 600, netCents: null, rows: 1, winners: null, losers: null }, lab, s)
    const rate = buildCalibratedRate(a, { root: 'ES', id: 'fr-000000000002', approvedAt: AT, summaryId: null })
    const after = setFeeRates(imp(s, [row('382', '482', 1, 5000, 5001, D, '11:00:00', '11:05:00')], 'b.csv'), [rate])
    expect(feeLedger(deriveLab(after), after, 'Sim A').state).toBe('unknown')
  })
  it('15 · a date filter across the overlap: each range equals its own executions, and the parts add up to the whole', () => {
    const { a } = ok(s0, WANT)
    const first = dashboardModel(a, { preset: 'custom', from: D, to: D2 }, { tradeDate: D3 })
    const last = dashboardModel(a, { preset: 'custom', from: D2, to: D3 }, { tradeDate: D3 })
    expect(first.kpis.grossCents).toBe(truth([{ side: 'buy', qty: 2, px: 5000 }, { side: 'sell', qty: 2, px: 5002 }, { side: 'buy', qty: 1, px: 5010 }, { side: 'sell', qty: 1, px: 5009 }]).grossCents)
    expect(last.kpis.grossCents).toBe(truth([{ side: 'buy', qty: 1, px: 5010 }, { side: 'sell', qty: 1, px: 5009 }, { side: 'buy', qty: 3, px: 5020 }, { side: 'sell', qty: 3, px: 5021 }]).grossCents)
    expect(cutFeeView(a.feeLedger, { from: D2, to: D2 }).contracts).toBe(1)
    expect(dashboardModel(a, { preset: 'custom', from: D, to: D }, { tradeDate: D3 }).kpis.grossCents + last.kpis.grossCents).toBe(WANT.grossCents)
  })
})

describe('the paths the independent review found', () => {
  it('the same fills re-paired under a second label: refused, never $125 on each label', () => {
    const s = imp(imp(emptyState(), FILE_A, 'a.csv', 'Sim A'), FILE_B, 'b.csv', 'Sim B')
    expect(deriveLab(s).recon.checks.find((c) => c.id === 'fill-pairing').detail).toMatch(/under Sim A ESM6 and Sim B ESM6/)
    expect(snap(s).status).toBe('withheld')
  })
  it('the same fills re-paired under another contract spelling: refused', () => {
    const b = FILE_B.map((r) => r.replace('ESM6,', 'ESM26,'))
    const s = imp(imp(emptyState(), FILE_A, 'a.csv'), b, 'b.csv')
    expect(deriveLab(s).recon.ok).toBe(false)
    expect(snap(s).status).toBe('withheld')
  })
  it('the same fills re-paired under another contract AND another time zone: still refused', () => {
    const textA = feeCsv(FILE_A), textB = feeCsv(FILE_B.map((r) => r.replace('ESM6,', 'ESM26,')))
    const metaA = { importId: sha256Hex(textA), fileName: 'a.csv', accountLabel: 'Sim A', timeZone: TZ }
    const metaB = { importId: sha256Hex(textB), fileName: 'b.csv', accountLabel: 'Sim A', timeZone: 'America/Chicago' }
    const s = addImport(addImport(emptyState(), parsePerformanceCsv(textA, metaA), metaA).state, parsePerformanceCsv(textB, metaB), metaB).state
    expect(deriveLab(s).recon.checks.find((c) => c.id === 'fill-pairing').status).toBe('fail')
    expect(snap(s).status).toBe('withheld')
  })
  it('different accounts may share a fill number when the execution differs (separate systems): not refused', () => {
    const s = imp(imp(emptyState(), [row('501', '601', 1, 5000, 5002, D, '10:00:00', '10:05:00')], 'a.csv', 'Sim A'), [row('501', '601', 1, 5100, 5102, D, '11:07:00', '11:12:00')], 'b.csv', 'Sim B')
    expect(deriveLab(s).recon.checks.map((c) => c.id)).not.toContain('fill-pairing')
  })
  it('a four-file chain where no file saw both fills: named, carried to the screens, and no green claim', () => {
    const one = (b, x, bp, sp, at, out, n) => [row(b, x, 1, bp, sp, D, at, out), n]
    const files = [one('101', '201', 5000, 5002, '10:00:00', '10:02:00', 'a.csv'), one('102', '202', 5001, 5001.5, '10:01:00', '10:03:00', 'b.csv'), one('101', '202', 5000, 5001.5, '10:00:00', '10:03:00', 'c.csv'), one('102', '201', 5001, 5002, '10:01:00', '10:02:00', 'd.csv')]
    const s = files.reduce((acc, [r, n]) => imp(acc, [r], n), emptyState())
    const lab = deriveLab(s)
    expect(lab.recon.checks.find((c) => c.id === 'fill-pairing-unproven').status).toBe('warn')
    const a = snap(s, lab).accounts[0]
    expect(a.money.grossCents).toBe(25000) // what cannot be told apart from four real sells of 2: never silent
    expect(a.pairingNote.text).toMatch(/compare its gross with your broker/)
    expect(a.pairingNote.fills).toBe(4)
  })
  it('a normal day: no note at all', () => {
    expect(snap(imp(emptyState(), FILE_A, 'a.csv')).accounts[0].pairingNote).toBeNull()
  })
  it('a refused history: its round trips stay listed, marked unreliable, and the gross check no longer reads as a pass', () => {
    const lab = deriveLab(imp(imp(emptyState(), FILE_A, 'a.csv'), FILE_B, 'b.csv'))
    expect(lab.trips.every((t) => t.contradicted && t.provisional && t.flags.some((f) => /contradict each other/.test(f)))).toBe(true)
    expect(Object.values(lab.tripsByKey).every((t) => t.contradicted)).toBe(true)
    expect(lab.recon.checks.find((c) => c.id === 'gross-total')).toMatchObject({ status: 'info' })
    expect(lab.recon.checks.find((c) => c.id === 'gross-total').detail).not.toMatch(/\$250/)
  })
  it('a history saved by an older build, which judged these rows reconciled, still opens: as refused, with everything in it', () => {
    const after = imp(imp(emptyState(), FILE_A, 'a.csv'), FILE_B, 'b.csv')
    const o = JSON.parse(prepareArchive(after, META, {}).text)
    expect(o.manifest.reconciled).toBe(false)
    o.manifest.reconciled = true
    const r = parseArchive(JSON.stringify(o))
    expect(r.error).toBeFalsy()
    expect(r.restored.manifest.reconciled).toBe(false)
    expect(Object.keys(r.restored.state.lots)).toHaveLength(4)
    expect(deriveLab(r.restored.state).analytics).toBeNull()
  })
  it('a broker summary beside a refused history says the Lab is the unreliable side', () => {
    const s = imp(imp(emptyState(), FILE_A, 'a.csv'), FILE_B, 'b.csv')
    const r = reconcileSummary({ id: 'bs-0000000000aa', account: 'Sim A', from: D, to: D, rows: null, grossCents: 12500, feesCents: null, netCents: null, winners: null, losers: null, note: '', enteredAt: AT }, deriveLab(s))
    expect(r.explain[0]).toMatch(/count those executions twice/)
  })
  it('the check on 14,000 rows and 300 files costs little, and repeats cost nothing (best of 5)', () => {
    const rows = []
    for (let f = 0; f < 300; f++) for (let i = 0; i < 48; i++) rows.push([f, row(String(1000000 + f * 100 + i), String(2000000 + f * 100 + i), 1, 5000, 5001, D, '10:00:00', '10:01:00')])
    const lots = {}, lotImports = {}, imports = []
    for (let f = 0; f < 300; f++) imports.push({ importId: `i${f}`, fileName: `f${f}.csv` })
    for (const [f, r] of rows) { const c = r.split(','); const k = `${c[4]}|${c[5]}`; lots[`Sim A::${k}`] = { lotKey: k, accountLabel: 'Sim A', symbol: 'ESM6', buyFillId: c[4], sellFillId: c[5], buyPrice: 5000, sellPrice: 5001, buyMs: f, sellMs: f + 1, source: { line: 2 } }; lotImports[`Sim A::${k}`] = [`i${f}`] }
    const st = { lots, lotImports, imports }
    let best = Infinity
    for (let i = 0; i < 5; i++) { const t = performance.now(); pairingCheck({ ...st, lots: { ...lots } }); best = Math.min(best, performance.now() - t) }
    expect(best).toBeLessThan(500) // once per change of rows, on the largest history tried
    pairingCheck(st); const t = performance.now(); pairingCheck(st); pairingWarning(st); expect(performance.now() - t).toBeLessThan(2)
  })
})

describe('what these columns cannot show', () => {
  it('KNOWN LIMIT: a contradiction with one side unseen looks exactly like a scale-out, so it is not flagged; a broker summary is what catches it', () => {
    // one buy of 1: one file pairs it with one sell, another with a different sell. Identical in shape to test 7.
    const s = imp(imp(emptyState(), [row('391', '491', 1, 5000, 5002)], 'a.csv'), [row('391', '492', 1, 5000, 5004, D, '10:00:00', '10:30:00')], 'b.csv')
    expect(pairingCheck(s)).toBeNull()
    expect(deriveLab(s).recon.checks.find((c) => c.id === 'fill-pairing-unproven')).toMatchObject({ status: 'warn' }) // named, never silent
    expect(deriveLab(s).recon.ok).toBe(true)
    const a = assessCalibration({ account: 'Sim A', from: D, to: D, grossCents: 10000, feesCents: 400, netCents: null, rows: null, winners: null, losers: null }, deriveLab(s), s)
    expect(a.ok).toBe(false) // the gross the broker reports for the period does not match, so no rate rests on it
  })
})
