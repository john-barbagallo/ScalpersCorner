// V2.3 adapters: NinjaTrader Trades / Executions and TopstepX Trades on SYNTHETIC files in AUTHENTIC formats
// (fixtures/README.md). One activity, three descriptions: the totals must reconcile and a second description of the
// same activity must be held, never counted twice.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { detectReport, canSave, adapters } from './registry.js'
import { ninjatraderTrades } from './adapters/ninjatraderTrades.js'
import { ninjatraderExecutions } from './adapters/ninjatraderExecutions.js'
import { topstepxTrades, parseOffsetTime } from './adapters/topstepxTrades.js'
import { parseNtWallClock, parseNtInstrument } from './adapters/ninjatraderCommon.js'
import { EVIDENCE, validateCanonical, reconcileRecord, SUPPORTED_METRICS } from './canonical.js'
import { crossSourceOverlaps, crossSourceDecision } from './crossSource.js'

const fx = (n) => fs.readFileSync(path.resolve('src/import/fixtures', n), 'utf8')
const NT_T = fx('ninjatrader-trades.synthetic.csv'), NT_E = fx('ninjatrader-executions.synthetic.csv'), TSX = fx('topstepx-trades.synthetic.csv')
const META = { importId: 'i', fileName: 'f.csv', accountLabel: 'Synthetic 50K', timeZone: 'America/New_York' }
const sum = (xs, k) => xs.reduce((a, x) => a + x[k], 0)
const NY = (h, m) => Date.UTC(2026, 10, 2, h + 5, m) // Nov 2 2026 is EST (UTC-5)
const activity = (r) => r.records.map((x) => ({ adapterId: x.source.adapterId, platform: x.source.platform, accountLabel: x.account.label, root: x.instrument.root, direction: x.direction, qty: x.qty, entryMs: x.entryMs, exitMs: x.exitMs, entryPrice: x.entryPrice, exitPrice: x.exitPrice }))

describe('detection of the new reports', () => {
  it('each synthetic file is detected as its own report — no ambiguity', () => {
    expect(detectReport(NT_T)).toMatchObject({ kind: 'detected', adapter: { id: 'ninjatrader-trades-v1' } })
    expect(detectReport(NT_E)).toMatchObject({ kind: 'detected', adapter: { id: 'ninjatrader-executions-v1' } })
    expect(detectReport(TSX)).toMatchObject({ kind: 'detected', adapter: { id: 'topstepx-trades-v1' } })
  })
  it('an older NinjaTrader Trades export without the four fee columns is still recognised', () => {
    const old = NT_T.replace(/Clearing Fee,Exchange Fee,IP Fee,NFA Fee,/, '').replace(/\$0\.00,\$0\.00,\$0\.00,\$0\.00,/g, '')
    expect(detectReport(old)).toMatchObject({ kind: 'detected', adapter: { id: 'ninjatrader-trades-v1' } })
    const r = ninjatraderTrades.parse(old, META)
    expect(r.ok).toBe(true)
    expect(r.warnings.map((w) => w.message).join()).toMatch(/no Clearing \/ Exchange \/ NFA fee columns/)
  })
  it('Tradovate Performance is validated; NinjaTrader Executions saves with per-fill identity provenance; the rest are SAMPLE REQUIRED', () => {
    expect(adapters().filter(canSave).map((a) => a.id)).toEqual(['tradovate-performance-v1', 'ninjatrader-executions-v1'])
    expect(ninjatraderExecutions.status).toBe('supported-with-provenance')
    for (const a of adapters().filter((x) => !canSave(x))) expect(a.status).toBe('sample-required')
    expect(adapters().filter((x) => !canSave(x)).map((a) => a.id)).toEqual(['ninjatrader-trades-v1', 'topstepx-trades-v1'])
  })
})

describe('NinjaTrader Trades: completed trades, P&L net of commission, SOURCE-REPORTED', () => {
  const r = ninjatraderTrades.parse(NT_T, META)
  it('reads 4 trades; gross from prices, net as stated, fees = Commission + fee columns; the books balance', () => {
    expect(r.ok).toBe(true)
    expect(r.lots).toHaveLength(4)
    expect(r.lots.map((l) => l.grossCents)).toEqual([2000, 3000, 1000, -500])
    expect(r.lots.map((l) => l.reportedPnlCents)).toEqual([1876, 2752, 876, -624])
    expect(sum(r.lots, 'grossCents')).toBe(5500)
    expect(r.records.map((x) => x.reported.feeCents)).toEqual([124, 248, 124, 124])
    for (const rec of r.records) {
      expect(validateCanonical(rec)).toEqual([])
      expect(reconcileRecord(rec)).toEqual({ kind: 'net', impliedFeeCents: rec.reported.feeCents }) // gross - fees = Profit, to the cent
      expect(rec.evidence).toBe(EVIDENCE.SOURCE_TRADE)
      expect(rec.nativeIds.account).toBe('SimSynthetic1')
      expect(rec.timeZone).toEqual({ zone: 'America/New_York', source: 'user-declared' })
    }
    expect(SUPPORTED_METRICS[r.records[0].evidence]).toMatchObject({ sequencing: false, flatChecks: false, giveback: false })
  })
  it('times: "11/2/2026 1:00:00 PM" in the declared zone; short trades buy at the exit', () => {
    expect(r.lots[3].entryMs).toBe(NY(13, 0))
    expect(r.lots[2]).toMatchObject({ direction: 'short', sellMs: NY(11, 0), buyMs: NY(11, 2), sellPrice: 6010, buyPrice: 6008 })
    expect(parseNtWallClock('12/31/2026 12:00:00 AM')).toMatchObject({ h: 0 })
    expect(parseNtWallClock('12/31/2026 12:00:00 PM')).toMatchObject({ h: 12 })
    expect(parseNtWallClock('2/30/2026 1:00:00 PM')).toBeNull()
    expect(parseNtWallClock('2026-11-02 13:00:00')).toBeNull() // another locale's layout is refused, never guessed
  })
  it('the key ignores Trade number and Cum. net profit, so an overlapping export keys the same trades the same', () => {
    const renumbered = NT_T.replace(/^1,MES/m, '7,MES').replace(/\$18\.76,\$18\.76/, '$18.76,$99.99')
    expect(ninjatraderTrades.parse(renumbered, META).lots[0].lotKey).toBe(r.lots[0].lotKey)
  })
  it('two identical rows are two trades (copy numbers), with a warning', () => {
    const lines = NT_T.trim().split(/\r?\n/)
    const twice = [...lines, lines[1]].join('\n')
    const t = ninjatraderTrades.parse(twice, META)
    expect(t.lots).toHaveLength(5)
    expect(new Set(t.lots.map((l) => l.lotKey)).size).toBe(5)
    expect(t.warnings.map((w) => w.message).join()).toMatch(/copy 2/)
  })
  it('backtest/playback accounts and unsupported instruments are EXCLUDED with a reason; other bad rows reject the file', () => {
    const lines = NT_T.trim().split(/\r?\n/)
    const extra = [lines[0], lines[1], lines[1].replace('SimSynthetic1', 'Backtest'), lines[1].replace('MES 12-26', 'ZB 12-26')].join('\n')
    const t = ninjatraderTrades.parse(extra, META)
    expect(t.ok).toBe(true)
    expect(t.lots).toHaveLength(1)
    expect(t.excluded.map((e) => e.reason)).toEqual([expect.stringMatching(/backtest\/playback/), expect.stringMatching(/unsupported instrument "ZB 12-26"/)])
    const bad = [lines[0], lines[1].replace('6004', '6004.1')].join('\n')
    expect(ninjatraderTrades.parse(bad, META)).toMatchObject({ ok: false, errors: [{ message: expect.stringMatching(/tick grid/) }] })
  })
  it('two accounts in one file are refused: accounts are never combined', () => {
    const lines = NT_T.trim().split(/\r?\n/)
    const two = [lines[0], lines[1], lines[2].replace('SimSynthetic1', 'SimSynthetic2')].join('\n')
    expect(ninjatraderTrades.parse(two, META)).toMatchObject({ ok: false, errors: [{ message: expect.stringMatching(/2 NinjaTrader accounts/) }] })
  })
  it('daylight saving: a time in the spring gap is refused; one in the fall-back hour is kept with a warning', () => {
    const lines = NT_T.trim().split(/\r?\n/)
    const gap = [lines[0], lines[1].replace('11/2/2026 10:00:00 AM', '3/8/2026 2:30:00 AM').replace('11/2/2026 10:05:00 AM', '3/8/2026 3:05:00 AM')].join('\n')
    expect(ninjatraderTrades.parse(gap, META).errors[0].message).toMatch(/daylight-saving gap/)
    const back = [lines[0], lines[1].replace('11/2/2026 10:00:00 AM', '11/1/2026 1:30:00 AM').replace('11/2/2026 10:05:00 AM', '11/1/2026 1:40:00 AM')].join('\n')
    const b = ninjatraderTrades.parse(back, META)
    expect(b.ok).toBe(true)
    expect(b.warnings.map((w) => w.message).join()).toMatch(/happens twice/)
  })
  it('instrument naming: root + MM-YY -> contract code; anything else is refused', () => {
    expect(parseNtInstrument('MES 12-26')).toMatchObject({ root: 'MES', symbol: 'MESZ26' })
    expect(parseNtInstrument('ES 03-27')).toMatchObject({ root: 'ES', symbol: 'ESH27' })
    expect(parseNtInstrument('MES 12-16').symbol).not.toBe(parseNtInstrument('MES 12-26').symbol) // a decade apart: never one key
    expect(parseNtInstrument('ES 13-27').error).toBeTruthy()
    expect(parseNtInstrument('ESZ6').error).toBeTruthy()
  })
})

describe('NinjaTrader Executions: fills paired FIFO by the app, proven by the Position column', () => {
  const r = ninjatraderExecutions.parse(NT_E, META)
  it('descending row order is irrelevant; the scale-in exit splits into two lots; gross equals the Trades report', () => {
    expect(r.ok).toBe(true)
    expect(r.lots.map((l) => [l.qty, l.grossCents])).toEqual([[1, 2000], [2, 3000], [1, 1000], [1, -500]])
    expect(sum(r.lots, 'grossCents')).toBe(sum(ninjatraderTrades.parse(NT_T, META).lots, 'grossCents'))
    expect(r.fileCommissionCents).toBe(620) // 10 contract-sides x $0.62
    expect(r.pairedCommissionCents).toBe(620)
    // net from the Trades report = gross here - commissions here
    expect(sum(ninjatraderTrades.parse(NT_T, META).lots, 'reportedPnlCents')).toBe(5500 - 620)
    for (const rec of r.records) { expect(validateCanonical(rec)).toEqual([]); expect(rec.evidence).toBe(EVIDENCE.EXECUTION_RECONSTRUCTED) }
    expect(r.lots[0]).toMatchObject({ buyFillId: 'ninjatrader:a0000000000000000000000000000001', sellFillId: 'ninjatrader:a0000000000000000000000000000003', platform: 'ninjatrader', reportedPnlCents: null })
    expect(r.lots[1]).toMatchObject({ buyFillId: 'ninjatrader:a0000000000000000000000000000002', sellFillId: 'ninjatrader:a0000000000000000000000000000003' })
    expect(r.records[0].nativeIds).toMatchObject({ buyExecutionId: 'a0000000000000000000000000000001' }) // the raw id stays in the provenance
  })
  const lines = NT_E.trim().split(/\r?\n/)
  const head = lines[0]
  it('an export that starts inside a position: the fills until the first flat are excluded (their opening is not in the file)', () => {
    const t = ninjatraderExecutions.parse([head, ...lines.slice(1, 6)].join('\n'), META) // keeps the 10:05 exit, drops the 10:00 and 10:01 entries
    expect(t.ok).toBe(true)
    expect(t.excluded.map((e) => e.reason)).toEqual([expect.stringMatching(/opened before the export starts/)])
    expect(t.lots.map((l) => l.grossCents)).toEqual([1000, -500])
  })
  it('an export that ends inside a position: the open fills are excluded', () => {
    const t = ninjatraderExecutions.parse([head, ...lines.slice(2)].join('\n'), META) // drops the 13:03 exit
    expect(t.excluded.map((e) => e.reason)).toEqual([expect.stringMatching(/still open at the end/)])
    expect(t.lots).toHaveLength(3)
  })
  it('a missing fill in the middle breaks the Position chain: that contract is excluded, nothing guessed', () => {
    const t = ninjatraderExecutions.parse([head, ...lines.slice(1).filter((l) => !l.includes('a0000000000000000000000000000002'))].join('\n'), META)
    expect(t.lots).toHaveLength(0)
    expect(t.excluded.length).toBe(6)
    expect(t.excluded[0].reason).toMatch(/does not add up/)
  })
  it('same-second fills: ordered by the Position chain when only one order fits; refused when the order would change pairing', () => {
    const same = lines.map((l) => l.replace('11/2/2026 10:01:00 AM', '11/2/2026 10:00:00 AM'))
    const t = ninjatraderExecutions.parse(same.join('\n'), META) // 1 L then 3 L: only one order fits
    expect(t.lots.map((l) => l.grossCents)).toEqual([2000, 3000, 1000, -500])
    const amb = [head,
      'MES 12-26,Buy,1,6000,11/2/2026 10:00:00 AM,x1,Entry,1 L,o1,Entry,$0.62,1,SimSynthetic1,My NinjaTrader,',
      'MES 12-26,Buy,1,6001,11/2/2026 10:00:00 AM,x2,Entry,1 L,o2,Entry,$0.62,1,SimSynthetic1,My NinjaTrader,',
    ].join('\n')
    expect(ninjatraderExecutions.parse(amb, META).excluded[0].reason).toMatch(/cannot be proven|could come in more than one order|does not add up/)
  })
  it('a reused execution ID with different values rejects the file; an exact repeat counts once', () => {
    const reused = [...lines, lines[1].replace('6011', '6010')].join('\n')
    expect(ninjatraderExecutions.parse(reused, META).errors[0].message).toMatch(/reused with different values/)
    const repeat = ninjatraderExecutions.parse([...lines, lines[1]].join('\n'), META)
    expect(repeat.ok).toBe(true)
    expect(repeat.lots).toHaveLength(4)
    expect(repeat.warnings.map((w) => w.message).join()).toMatch(/counted once/)
  })
  it('a currency conversion (Rate other than 1) is refused, never converted', () => {
    const fx2 = lines.map((l, i) => (i === 1 ? l.replace(',$0.62,1,', ',$0.62,1.37,') : l)).join('\n')
    expect(ninjatraderExecutions.parse(fx2, META).errors[0].message).toMatch(/Rate 1\.37: NinjaTrader converted currency/)
  })
})

describe('TopstepX Trades: offsets in the file, P&L gross with Fees beside it', () => {
  const r = topstepxTrades.parse(TSX, { ...META, timeZone: undefined })
  it('reads the same 4 trades as the NinjaTrader files at the same instants; gross = PnL; fees stated', () => {
    expect(r.ok).toBe(true)
    expect(r.lots.map((l) => l.entryMs)).toEqual(ninjatraderTrades.parse(NT_T, META).lots.map((l) => l.entryMs))
    for (const rec of r.records) {
      expect(validateCanonical(rec)).toEqual([])
      expect(reconcileRecord(rec)).toEqual({ kind: 'gross-match' })
      expect(rec.timeZone).toEqual({ zone: 'offset stated on each time in the file', source: 'file' })
    }
    expect(sum(r.records.map((x) => ({ f: x.reported.feeCents })), 'f')).toBe(620)
  })
  it('the offset is applied, never assumed; a time without one is refused', () => {
    expect(parseOffsetTime('05/07/2024 13:33:37 +00:00')).toBe(Date.UTC(2024, 4, 7, 13, 33, 37))
    expect(parseOffsetTime('05/07/2024 08:33:37 -05:00')).toBe(Date.UTC(2024, 4, 7, 13, 33, 37))
    expect(parseOffsetTime('05/07/2024 13:33:37')).toBeNull()
  })
  it('optional newer columns (TradeDuration, Commissions) are accepted; Commissions adds to the stated fees', () => {
    const lines = TSX.trim().split('\n')
    const withComm = [lines[0] + ',TradeDuration,Commissions', lines[1] + ',00:05:00,0.50'].join('\n')
    const t = topstepxTrades.parse(withComm, META)
    expect(t.ok).toBe(true)
    expect(t.records[0].reported.feeCents).toBe(174)
  })
})

describe('the same activity from two sources is held (never double counted)', () => {
  const nt = ninjatraderTrades.parse(NT_T, META), ex = ninjatraderExecutions.parse(NT_E, META), tsx = topstepxTrades.parse(TSX, META)
  it('NinjaTrader Trades vs TopstepX: every trade has a twin -> hold', () => {
    const d = crossSourceDecision(crossSourceOverlaps(activity(nt), activity(tsx)))
    expect(d.hold).toBe(true)
    expect(d.message).toMatch(/^4 trades in this file match/)
  })
  it('NinjaTrader Trades vs NinjaTrader Executions of the same day -> hold', () => {
    expect(crossSourceDecision(crossSourceOverlaps(activity(nt), activity(ex))).hold).toBe(true)
  })
  it('the same activity read in the wrong zone (Chicago) is still caught as a 1-hour shift', () => {
    const chi = ninjatraderTrades.parse(NT_T, { ...META, timeZone: 'America/Chicago' })
    const r = crossSourceOverlaps(activity(tsx), activity(chi))
    expect(r.matches[0]).toMatchObject({ kind: 'zone-shift', hours: 1 })
  })
})

describe('financial review fixes (2026-11-08)', () => {
  const lines = NT_T.trim().split(/\r?\n/)
  it('NinjaTrader money must carry "$": a grid shown in points/ticks is refused, never read as dollars', () => {
    const pts = [lines[0], lines[1].replace('$18.76,$18.76', '4,4')].join('\n')
    expect(ninjatraderTrades.parse(pts, META).errors[0].message).toMatch(/not a dollar amount/)
  })
  it('a commission rebate keeps its sign (it lowers the fees, never adds to them)', () => {
    const reb = [lines[0], lines[1].replace('$18.76,$18.76,$1.24', '$20.62,$20.62,($0.62)')].join('\n')
    const t = ninjatraderTrades.parse(reb, META)
    expect(t.records[0].reported.feeCents).toBe(-62)
    expect(reconcileRecord(t.records[0])).toEqual({ kind: 'net', impliedFeeCents: -62 })
  })
  const el = NT_E.trim().split(/\r?\n/)
  it('Rate written as 1.00 is no conversion; 1.37 still refused', () => {
    expect(ninjatraderExecutions.parse(el.map((l, i) => (i ? l.replace(',$0.62,1,', ',$0.62,1.00,') : l)).join('\n'), META).ok).toBe(true)
  })
  it('a repeated execution id that differs only in commission or position is NOT silently counted once', () => {
    const dup = [...el, el[1].replace('$0.62,1,', '$0.99,1,')].join('\n')
    expect(ninjatraderExecutions.parse(dup, META).errors[0].message).toMatch(/reused with different values/)
  })
  it('an ambiguous first second is settled by the fills that follow (no needless exclusion)', () => {
    const f = [el[0],
      'MES 12-26,Buy,1,6000,11/2/2026 10:00:00 AM,y1,Entry,1 L,o1,Entry,$0.62,1,SimSynthetic1,My NinjaTrader,',
      'MES 12-26,Sell,1,6001,11/2/2026 10:00:00 AM,y2,Exit,-,o2,Exit,$0.62,1,SimSynthetic1,My NinjaTrader,',
      'MES 12-26,Buy,1,6002,11/2/2026 10:03:00 AM,y3,Entry,1 L,o3,Entry,$0.62,1,SimSynthetic1,My NinjaTrader,',
      'MES 12-26,Sell,1,6004,11/2/2026 10:04:00 AM,y4,Exit,-,o4,Exit,$0.62,1,SimSynthetic1,My NinjaTrader,',
    ].join('\n')
    const t = ninjatraderExecutions.parse(f, META)
    expect(t.excluded).toEqual([])
    expect(t.lots.map((l) => l.grossCents)).toEqual([500, 1000]) // MES $5 per point: +1 pt, +2 pts
  })
})
