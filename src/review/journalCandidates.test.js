// Journal sync candidates — built from SYNTHETIC Performance CSVs (invented fill ids, exact Tradovate format).
// review ruling 2026-10-19: identity is account-scoped and contract-aware; incomplete export-edge trips are never offered.
import { describe, it, expect } from 'vitest'
import { deriveLab } from './index.js'
import { emptyState } from './store.js'
import { journalCandidates, syncIdOf } from './journalCandidates.js'
import { SYNTHETIC_CSV, BRACKETED_CSV, importText, toCsv, BODY, row } from '../test/fixtures/review/fixtures.js'

const stateOf = (...texts) => {
  let s = emptyState()
  for (const [text, opts] of texts) s = importText(s, text, opts).state
  return s
}
// as the Lab builds them: with the imports (covered periods)
const cands = (...texts) => { const s = stateOf(...texts); return { lab: deriveLab(s), out: journalCandidates(deriveLab(s), { historyId: 'h1', lotImports: s.lotImports, imports: s.imports }) } }
const byOpen = (out, id) => out.candidates.find((c) => c.openFillId === id)
const reasonOf = (out, open) => (out.ineligible.find((x) => x.tripKey.split('|')[2] === open) || {}).reason
// a trip awaiting the trader's flat check (same-day override 2026-10-20): never a candidate until confirmed
const checkOf = (out, open) => (out.pending.find((c) => c.openFillId === open) || {}).check

describe('golden reconstruction -> candidates (synthetic CSV inside a wider export)', () => {
  const { lab, out } = cands([BRACKETED_CSV])

  it('every non-provisional trip inside the imported period is a candidate; provisional and edge trips are not', () => {
    expect(lab.recon.ok).toBe(true)
    const prov = lab.trips.filter((t) => t.provisional)
    expect(prov.length).toBeGreaterThan(0)
    expect(out.ineligible.filter((x) => x.reason === 'provisional')).toHaveLength(prov.length)
    // the bracketing first/last trip of each contract are the edges: they wait for the flat check, never candidates
    expect(out.ineligible.filter((x) => x.reason === 'export-edge')).toEqual([])
    expect(out.pending.map((c) => c.openFillId).sort()).toEqual(['900000000201', '900000000203', '900000000205', '900000000207'])
    expect(out.candidates).toHaveLength(lab.trips.length - prov.length - 4)
    expect(out.candidates.every((c) => !c.atExportEdge)).toBe(true)
  })

  it('scale-out: one entry fill, two exits -> one trade, fills in execution order, gross from prices', () => {
    const c = byOpen(out, '900000000101')
    expect(c).toMatchObject({ symbol: 'ESH6', direction: 'long', qty: 2, fillIds: ['900000000101', '900000000102', '900000000103'], grossCents: 30000, entryAvg: 5000, exitAvg: 5003 })
    expect(c.syncId).toMatch(/^csv-[0-9a-f]{40}$/)
  })

  it('scale-in: two entries, one exit', () => {
    expect(byOpen(out, '900000000108')).toMatchObject({ qty: 2, fillIds: ['900000000108', '900000000109', '900000000110'], grossCents: 75000 })
  })

  it('reversal: the crossing fill closes one trade and opens the next — two trades, different ids, one shared fill', () => {
    const a = byOpen(out, '900000000111'), b = byOpen(out, '900000000112')
    expect(a).toMatchObject({ direction: 'short', reversalOut: true, closeFillId: '900000000112', grossCents: 10000 })
    expect(b).toMatchObject({ direction: 'long', reversalIn: true, openFillId: '900000000112', grossCents: 15000 })
    expect(a.syncId).not.toBe(b.syncId)
  })

  it('contract isolation: the MES trade is separate, with its own id', () => {
    const mes = out.candidates.filter((c) => c.symbol === 'MESH6')
    expect(mes.map((c) => c.openFillId)).toEqual(['900000000124'])
  })

  it('provenance: the file SHA-256 and line numbers, never content', () => {
    const c = byOpen(out, '900000000101')
    expect(c.sources).toHaveLength(2)
    expect(c.sources.every((s) => /^[0-9a-f]{64}$/.test(s.importId) && Number.isInteger(s.line))).toBe(true)
    expect(JSON.stringify(c)).not.toMatch(/5002\.00,\$100/)
  })
})

describe('identity: account-scoped and contract-aware (no global fill-id assumption)', () => {
  const t = (accountLabel, symbol, id = '42') => ({ accountLabel, symbol, legs: [{ id }, { id: '43' }] })
  it('the same opening fill under another label or contract is another id; the same trade is the same id', () => {
    expect(syncIdOf(t('Eval A', 'ESH6'))).toBe(syncIdOf(t('Eval A', 'ESH6')))
    expect(syncIdOf(t('Eval A', 'ESH6'))).not.toBe(syncIdOf(t('Eval B', 'ESH6')))
    expect(syncIdOf(t('Eval A', 'ESH6'))).not.toBe(syncIdOf(t('Eval A', 'MESH6')))
    expect(syncIdOf(t('Eval A', 'ESH6', '42'))).not.toBe(syncIdOf(t('Eval A', 'ESH6', '420')))
  })
  it('unambiguous encoding: label/symbol boundaries cannot be shifted to collide', () => {
    expect(syncIdOf(t('A|E', 'SH6'))).not.toBe(syncIdOf(t('A', 'E|SH6')))
  })
  it('the id carries no readable label, contract or fill id', () => {
    expect(syncIdOf(t('Eval A', 'ESH6', '900000000101'))).not.toMatch(/Eval|ESH6|900000000101/)
  })
  it('the same file twice, rows in another order, or overlapping windows give the same ids and fingerprints', () => {
    const sig = (o) => o.candidates.map((x) => `${x.syncId}|${x.fingerprint}`).sort()
    const base = cands([BRACKETED_CSV]).out
    expect(sig(cands([BRACKETED_CSV], [BRACKETED_CSV]).out)).toEqual(sig(base))
    const rows = BRACKETED_CSV.trim().split('\n').slice(1)
    expect(sig(cands([toCsv([...rows].reverse())]).out)).toEqual(sig(base))
    // overlapping windows: every trade offered has exactly the identity and fingerprint it has in the full import
    // (per-contract coverage can withhold more — never offer something different)
    const overlap = sig(cands([toCsv(rows.slice(0, 10))], [toCsv(rows.slice(5))]).out)
    expect(overlap.length).toBeGreaterThan(0)
    expect(overlap.every((x) => sig(base).includes(x))).toBe(true)
  })
})

describe('incomplete export edges are never offered', () => {
  const day = (d, t) => `03/${d}/2026 ${t}`
  it('a single-file import: EVERY trip on its first and last trading day is not eligible; interior days are', () => {
    const { out } = cands([SYNTHETIC_CSV]) // trading days 2026-03-03 (first) .. 2026-03-10 (last)
    for (const open of ['900000000101', '900000000104', '900000000106', '900000000108', '900000000111', '900000000112']) expect(checkOf(out, open)).toMatchObject({ needsStart: true, needsEnd: false }) // 03-03
    expect(checkOf(out, '900000000124')).toMatchObject({ needsEnd: true }) // MES on 03-10
    for (const open of ['900000000101', '900000000124']) expect(byOpen(out, open)).toBeUndefined()
    expect(byOpen(out, '900000000114')).toBeTruthy() // 03-09: interior
    expect(byOpen(out, '900000000118')).toBeTruthy()
  })
  it('final review A: a runner still open when the export was taken — no trip of that last day is offered', () => {
    // 03-02: one ordinary trade. 03-03: buy 2 at 1010, sell 1 at 1011 (runner kept), scalps 1020/1021 and 1030/1031;
    // the runner is never sold inside the file
    const f = toCsv([
      row({ buy: '900000001001', sell: '900000001002', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: day('02', '10:00:00'), st: day('02', '10:05:00') }),
      row({ buy: '900000001010', sell: '900000001011', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: day('03', '10:00:00'), st: day('03', '10:05:00') }),
      row({ buy: '900000001020', sell: '900000001021', bp: '5003.00', sp: '5004.00', pnl: '$50.00', bt: day('03', '10:10:00'), st: day('03', '10:12:00') }),
      row({ buy: '900000001030', sell: '900000001031', bp: '5004.00', sp: '5005.00', pnl: '$50.00', bt: day('03', '10:20:00'), st: day('03', '10:22:00') }),
    ])
    const { lab, out } = cands([f])
    expect(lab.recon.ok).toBe(true)
    expect(out.candidates).toEqual([])
    // never offered on the files' word: each needs the END check ("no open position when the file was downloaded"),
    // which is exactly the fact a runner makes false
    for (const open of ['900000001010', '900000001020', '900000001030']) expect(checkOf(out, open)).toMatchObject({ needsEnd: true })
  })
  it('final review B: another contract\'s multi-day lot never bridges a missing export day', () => {
    // Monday file and Wednesday file, Tuesday missing; the Wednesday file holds an MES lot OPENED Monday 10:30
    const mon = toCsv([
      row({ buy: '900000002001', sell: '900000002002', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: day('02', '10:00:00'), st: day('02', '10:05:00') }),
      row({ buy: '900000002005', sell: '900000002006', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: day('02', '11:00:00'), st: day('02', '11:30:00') }),
    ])
    const wed = toCsv([
      row({ sym: 'MESH6', buy: '900000002101', sell: '900000002102', bp: '5000.00', sp: '5004.00', pnl: '$20.00', bt: day('02', '10:30:00'), st: day('04', '10:00:00') }),
      row({ buy: '900000002201', sell: '900000002202', bp: '5010.00', sp: '5011.00', pnl: '$50.00', bt: day('04', '10:00:00'), st: day('04', '10:05:00') }),
    ])
    const { out } = cands([mon, { fileName: 'mon.csv' }], [wed, { fileName: 'wed.csv' }])
    expect(byOpen(out, '900000002005')).toBeUndefined()
    expect(byOpen(out, '900000002201')).toBeUndefined()
    expect(out.candidates).toEqual([])
    expect(reasonOf(out, '900000002101')).toBe('export-edge') // entered on a day no file covers for MES: never offered
    expect(out.pending.some((c) => c.openFillId === '900000002101')).toBe(false)
  })
  it('re-review: an overnight runner in one contract is not hidden by another contract’s later trades', () => {
    const d = (dd, tt) => `03/${dd}/2026 ${tt}`
    const one = toCsv([
      row({ buy: '900000000400', sell: '900000000401', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: d('04', '10:00:00'), st: d('04', '10:05:00') }),
      row({ sym: 'MESH6', buy: '900000000450', sell: '900000000451', bp: '5000.00', sp: '5001.00', pnl: '$5.00', bt: d('05', '10:00:00'), st: d('05', '10:05:00') }),
      row({ buy: '900000000410', sell: '900000000411', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: d('06', '10:00:00'), st: d('06', '10:05:00') }),
      // MES 03/09: bought 2 at 500, sold 1 — the runner is still open when this export is taken
      row({ sym: 'MESH6', buy: '900000000500', sell: '900000000501', bp: '5000.00', sp: '5002.00', pnl: '$10.00', bt: d('09', '10:00:00'), st: d('09', '10:05:00') }),
      row({ buy: '900000000420', sell: '900000000421', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: d('10', '10:00:00'), st: d('10', '10:05:00') }),
    ])
    const two = toCsv([
      row({ sym: 'MESH6', buy: '900000000600', sell: '900000000601', bp: '5000.00', sp: '5001.00', pnl: '$5.00', bt: d('12', '10:00:00'), st: d('12', '10:05:00') }),
      row({ buy: '900000000430', sell: '900000000431', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: d('17', '10:00:00'), st: d('17', '10:05:00') }),
    ])
    const { out } = cands([one, { fileName: 'one.csv' }], [two, { fileName: 'two.csv' }])
    expect(byOpen(out, '900000000500')).toBeUndefined() // the MES contract's last day in file one is 03/09
    expect(checkOf(out, '900000000500')).toMatchObject({ needsEnd: true })
    expect(byOpen(out, '900000000410')).toBeTruthy() // ES 03/06 is strictly inside ES's 03/04..03/10
  })
  it('an overlapping second file covers its WHOLE range (duplicates included), so interior days become eligible', () => {
    const rows = BRACKETED_CSV.trim().split('\n').slice(1)
    const a = cands([toCsv(rows.slice(0, 10))]).out, b = cands([toCsv(rows.slice(0, 10))], [toCsv(rows.slice(5))]).out
    expect(b.candidates.length).toBeGreaterThan(a.candidates.length)
  })
  it('a missing export day: the trip next to the gap is not eligible', () => {
    const mon = toCsv([
      row({ buy: '900000000590', sell: '900000000591', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: day('02', '10:00:00'), st: day('02', '10:05:00') }),
      row({ buy: '900000000601', sell: '900000000602', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: day('02', '11:00:00'), st: day('02', '11:30:00') }),
    ])
    const wed = toCsv([row({ buy: '900000000700', sell: '900000000701', bp: '5010.00', sp: '5011.00', pnl: '$50.00', bt: day('04', '10:00:00'), st: day('04', '10:05:00') })])
    const { lab, out } = cands([mon, { fileName: 'mon.csv' }], [wed, { fileName: 'wed.csv' }])
    expect(lab.recon.ok).toBe(true)
    expect(byOpen(out, '900000000601')).toBeUndefined()
    expect(checkOf(out, '900000000601')).toMatchObject({ needsEnd: true })
    // the two files are separate periods: separate checks, never one confirmation across the missing day
    expect(out.checks).toHaveLength(2)
  })
  it('one fill id under two account labels with different pairs -> every trip holding it is not eligible', () => {
    const a = toCsv([row({ buy: '900000000701', sell: '900000000702', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: day('03', '10:00:00'), st: day('03', '10:10:00') })])
    const b = toCsv([row({ buy: '900000000701', sell: '900000000703', bp: '5000.00', sp: '5003.00', pnl: '$150.00', bt: day('03', '10:00:00'), st: day('03', '10:20:00') })])
    const { out } = cands([a, { accountLabel: 'A' }], [b, { accountLabel: 'B' }])
    // the same execution under two labels is now refused outright (V2.0 overlap check): stricter, nothing eligible at all
    expect(out.candidates).toEqual([])
    expect(out.ineligible.filter((x) => x.reason === 'reconciliation-failed')).toHaveLength(2)
  })
  it('one fill NUMBER under two labels on a different execution (separate systems) -> every trip holding it is still not eligible', () => {
    const a = toCsv([row({ buy: '900000000701', sell: '900000000702', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: day('03', '10:00:00'), st: day('03', '10:10:00') })])
    const b = toCsv([row({ buy: '900000000701', sell: '900000000703', bp: '5000.00', sp: '5003.00', pnl: '$150.00', bt: day('03', '11:07:00'), st: day('03', '11:20:00') })])
    const { out } = cands([a, { accountLabel: 'A' }], [b, { accountLabel: 'B' }])
    expect(out.candidates.filter((c) => c.fillIds.includes('900000000701'))).toEqual([])
    expect(out.ineligible.filter((x) => x.reason === 'shared-fill')).toHaveLength(2)
  })
  it('coverage comes from closing times only: a trip whose entry precedes the period is not eligible', () => {
    const { out } = cands([BRACKETED_CSV])
    // every candidate lies strictly inside the covered trading days 2026-03-02 .. 2026-03-11
    expect(out.candidates.every((c) => c.tradingDay > '2026-03-02' && c.tradingDay < '2026-03-11')).toBe(true)
  })
})

describe('nothing is eligible when the history does not reconcile', () => {
  it('the same fill pair under two account labels is a store conflict -> no candidates', () => {
    // a byte-different copy (CRLF), so it is a second import rather than the same file again
    const { lab, out } = cands([BRACKETED_CSV, { accountLabel: 'Eval A' }], [BRACKETED_CSV.split(String.fromCharCode(10)).join(String.fromCharCode(13, 10)), { accountLabel: 'Eval B' }])
    expect(lab.recon.ok).toBe(false)
    expect(out.reconciled).toBe(false)
    expect(out.candidates).toEqual([])
    expect(out.ineligible.every((x) => x.reason === 'reconciliation-failed')).toBe(true)
  })
  it('a row whose pnl does not match its prices fails reconciliation -> no candidates', () => {
    const bad = toCsv([...BODY.slice(0, 3), row({ buy: '900000000901', sell: '900000000902', bp: '5000.00', sp: '5001.00', pnl: '$999.00', bt: '03/03/2026 10:00:00', st: '03/03/2026 10:01:00' })])
    const { out } = cands([bad])
    expect(out.reconciled).toBe(false)
    expect(out.candidates).toEqual([])
  })
})

describe('same-day sync: the owner flat check (override 2026-10-20) — never assumed from matched entries and exits', () => {
  const d = (dd, tt) => `03/${dd}/2026 ${tt}`
  const ET = (dd, tt) => Date.parse(`2026-03-${dd}T${tt}-05:00`) // March 2026 before the DST change: EST
  // Wed 03/04 only: a round trip, a scale-out, a reversal (long 1, sell 2, buy 1 back) and one MES trade
  const WED = toCsv([
    row({ buy: '900000003001', sell: '900000003002', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: d('04', '10:00:00'), st: d('04', '10:05:00') }),
    row({ buy: '900000003010', sell: '900000003011', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: d('04', '10:10:00'), st: d('04', '10:12:00') }),
    row({ buy: '900000003010', sell: '900000003012', bp: '5000.00', sp: '5003.00', pnl: '$150.00', bt: d('04', '10:10:00'), st: d('04', '10:15:00') }),
    row({ buy: '900000003020', sell: '900000003021', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: d('04', '10:30:00'), st: d('04', '10:35:00') }),
    row({ buy: '900000003022', sell: '900000003021', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: d('04', '10:40:00'), st: d('04', '10:35:00') }),
    row({ sym: 'MESH6', buy: '900000003050', sell: '900000003051', bp: '5000.00', sp: '5001.00', pnl: '$5.00', bt: d('04', '11:00:00'), st: d('04', '11:05:00') }),
  ])

  it('one-day export: nothing is proven by the file, every trade waits for the check, one check per contract', () => {
    const { lab, out } = cands([WED, { fileName: 'wed.csv' }])
    expect(lab.recon.ok).toBe(true)
    expect(out.candidates).toEqual([])
    expect(out.pending.map((c) => c.openFillId).sort()).toEqual(['900000003001', '900000003010', '900000003020', '900000003021', '900000003050'])
    expect(out.pending.every((c) => c.check.needsStart && c.check.needsEnd)).toBe(true)
    expect(out.checks).toHaveLength(2)
    const es = out.checks.find((g) => g.symbol === 'ESH6')
    expect(es).toMatchObject({ accountLabel: 'Eval A', needsStart: true, needsEnd: true, trips: 4, firstDay: '2026-03-04', lastDay: '2026-03-04', endFiles: ['wed.csv'], startFiles: ['wed.csv'] })
    expect(es.firstEntryMs).toBe(ET('04', '10:00:00'))
    expect(es.lastCloseMs).toBe(ET('04', '10:40:00'))
    // the reversal is still two trades with their own ids; the check changes nothing about the trades themselves
    const rev = out.pending.filter((c) => c.reversalIn || c.reversalOut)
    expect(rev).toHaveLength(2)
    expect(new Set(rev.map((c) => c.syncId)).size).toBe(2)
  })

  it('the same trades get the same ids and fingerprints whether proven by wider files or confirmed same-day', () => {
    const THU = toCsv([row({ buy: '900000003101', sell: '900000003102', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: d('05', '10:00:00'), st: d('05', '10:05:00') })])
    const TUE = toCsv([row({ buy: '900000002901', sell: '900000002902', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: d('03', '10:00:00'), st: d('03', '10:05:00') })])
    const same = cands([WED, { fileName: 'wed.csv' }]).out
    const wide = cands([TUE, { fileName: 'tue.csv' }], [WED, { fileName: 'wed.csv' }], [THU, { fileName: 'thu.csv' }]).out
    // three single-day files do NOT merge (no overlap): Wednesday stays its own period -> still a check, never proven
    expect(wide.candidates.filter((c) => c.tradingDay === '2026-03-04')).toEqual([])
    const sig = (xs) => xs.filter((c) => c.symbol === 'ESH6' && c.tradingDay === '2026-03-04').map((c) => `${c.syncId}|${c.fingerprint}`).sort()
    expect(sig(wide.pending)).toEqual(sig(same.pending))
  })

  it('multi-day export: interior days are proven, the first day needs only the start check, the last day only the end check', () => {
    const f = toCsv([
      row({ buy: '900000003201', sell: '900000003202', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: d('03', '10:00:00'), st: d('03', '10:05:00') }),
      row({ buy: '900000003211', sell: '900000003212', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: d('04', '10:00:00'), st: d('04', '10:05:00') }),
      row({ buy: '900000003221', sell: '900000003222', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: d('05', '10:00:00'), st: d('05', '10:05:00') }),
    ])
    const { out } = cands([f, { fileName: 'week.csv' }])
    expect(out.candidates.map((c) => c.openFillId)).toEqual(['900000003211'])
    expect(out.candidates[0].completeness).toEqual({ basis: 'covered-days' })
    expect(checkOf(out, '900000003201')).toMatchObject({ needsStart: true, needsEnd: false })
    expect(checkOf(out, '900000003221')).toMatchObject({ needsStart: false, needsEnd: true })
    expect(out.checks).toHaveLength(1)
    expect(out.checks[0]).toMatchObject({ needsStart: true, needsEnd: true, trips: 2 })
  })

  it('a position carried in from the day before (visible in the file) blocks the start check: nothing on that day is offered', () => {
    const f = toCsv([
      row({ buy: '900000003301', sell: '900000003302', bp: '5000.00', sp: '5004.00', pnl: '$200.00', bt: d('03', '15:00:00'), st: d('04', '10:05:00') }),
      row({ buy: '900000003311', sell: '900000003312', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: d('04', '11:00:00'), st: d('04', '11:05:00') }),
    ])
    const { lab, out } = cands([f, { fileName: 'wed.csv' }])
    expect(lab.recon.ok).toBe(true)
    expect(out.candidates).toEqual([])
    expect(out.pending).toEqual([])
    expect(out.checks).toEqual([])
    expect(reasonOf(out, '900000003301')).toBe('export-edge')
    expect(reasonOf(out, '900000003311')).toBe('export-edge')
  })

  it('a runner hidden at download time: if the check was (wrongly) given, the next export re-reads the trade — same id, new fingerprint', () => {
    // Tue: buy 2 (A), sell 1 (B), buy 1 (C, never closed on Tue), sell 1 (D) -> FIFO pairs D with A: looks flat
    const tue = toCsv([
      row({ buy: '900000003401', sell: '900000003402', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: d('03', '10:00:00'), st: d('03', '10:05:00') }),
      row({ buy: '900000003401', sell: '900000003404', bp: '5000.00', sp: '5004.00', pnl: '$200.00', bt: d('03', '10:00:00'), st: d('03', '10:12:00') }),
    ])
    const both = toCsv([
      row({ buy: '900000003401', sell: '900000003402', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: d('03', '10:00:00'), st: d('03', '10:05:00') }),
      row({ buy: '900000003401', sell: '900000003404', bp: '5000.00', sp: '5004.00', pnl: '$200.00', bt: d('03', '10:00:00'), st: d('03', '10:12:00') }),
      row({ buy: '900000003403', sell: '900000003405', bp: '5003.00', sp: '5001.00', pnl: '-$100.00', bt: d('03', '10:10:00'), st: d('04', '10:00:00') }),
    ])
    const a = cands([tue, { fileName: 'tue.csv' }]).out
    expect(a.candidates).toEqual([])
    expect(checkOf(a, '900000003401')).toMatchObject({ needsEnd: true })
    const b = cands([tue, { fileName: 'tue.csv' }], [both, { fileName: 'tue-wed.csv' }]).out
    const before = a.pending.find((c) => c.openFillId === '900000003401')
    const after = [...b.candidates, ...b.pending].find((c) => c.openFillId === '900000003401')
    expect(after.syncId).toBe(before.syncId)
    expect(after.fingerprint).not.toBe(before.fingerprint) // the Journal side reports 'changed' and never rewrites
    expect(after.fillIds).toContain('900000003403')
  })

  it('an overlapping later export of the same day: same ids, but a NEW check (the files behind it changed)', () => {
    const rows = WED.trim().split('\n').slice(1)
    const morning = toCsv(rows.slice(0, 3))
    const a = cands([morning, { fileName: 'am.csv' }]).out
    const b = cands([morning, { fileName: 'am.csv' }], [WED, { fileName: 'wed.csv' }]).out
    const ids = (o) => o.pending.filter((c) => ['900000003001', '900000003010'].includes(c.openFillId)).map((c) => c.syncId).sort()
    expect(ids(b)).toEqual(ids(a))
    const esKey = (o) => o.checks.find((g) => g.symbol === 'ESH6').key
    expect(esKey(b)).not.toBe(esKey(a))
    expect(b.checks.find((g) => g.symbol === 'ESH6').endFiles).toEqual(['wed.csv'])
  })

  it('a corrected export of the same day never merges silently: either it fails reconciliation or it is a new check', () => {
    const corrected = WED.replace('5001.00,$50.00,03/04/2026 10:00:00', '5001.25,$62.50,03/04/2026 10:00:00')
    expect(corrected).not.toBe(WED)
    const a = cands([WED, { fileName: 'wed.csv' }]).out
    const b = cands([WED, { fileName: 'wed.csv' }], [corrected, { fileName: 'wed-corrected.csv' }])
    if (b.lab.recon.ok) {
      expect(b.out.checks.map((g) => g.key)).not.toEqual(a.checks.map((g) => g.key))
    } else {
      expect(b.out.pending).toEqual([])
      expect(b.out.candidates).toEqual([])
    }
  })

  it('account isolation: the same day under two account labels gives two checks and different ids', () => {
    const other = WED.split('9000000030').join('9000000031') // other fill ids, same times
    const { out } = cands([WED, { fileName: 'a.csv', accountLabel: 'Eval A' }], [other, { fileName: 'b.csv', accountLabel: 'Eval B' }])
    const es = out.checks.filter((g) => g.symbol === 'ESH6')
    expect(es.map((g) => g.accountLabel).sort()).toEqual(['Eval A', 'Eval B'])
    expect(new Set(out.pending.map((c) => c.syncId)).size).toBe(out.pending.length)
  })
})

describe('combined financial review L1: the end check is never asked when the files show a position open past it', () => {
  const d = (dd, tt) => `03/${dd}/2026 ${tt}`
  it('Mon file + Tue file where a Mon buy closes Tue: Mon’s end check is not offered; the complete 10:00 trade waits', () => {
    const mon = toCsv([
      row({ buy: '900000006001', sell: '900000006002', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: d('02', '10:00:00'), st: d('02', '10:05:00') }),
      row({ buy: '900000006010', sell: '900000006011', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: d('02', '11:00:00'), st: d('02', '11:30:00') }),
    ])
    const tue = toCsv([row({ buy: '900000006010', sell: '900000006012', bp: '5000.00', sp: '5003.00', pnl: '$150.00', bt: d('02', '11:00:00'), st: d('03', '09:35:00') })])
    const { out } = cands([mon, { fileName: 'mon.csv' }], [tue, { fileName: 'tue.csv' }])
    expect(out.checks.filter((g) => g.lastDay === '2026-03-02' && g.needsEnd)).toEqual([])
    expect(reasonOf(out, '900000006001')).toBe('export-edge')
    expect(out.candidates.concat(out.pending).some((c) => c.openFillId === '900000006010')).toBe(false)
  })
})
