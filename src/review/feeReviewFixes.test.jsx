// Independent financial review fixes (2026-11-12, fee slice): M1-M4 and the LOWs. SYNTHETIC figures only.
import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { emptyState, addImport, setDayFee, setBrokerSummaries, setFeeRates } from './store.js'
import { deriveLab } from './index.js'
import { parsePerformanceCsv } from './performance.js'
import { sha256Hex } from './sha256.js'
import { feeCsv, longTrip } from '../test/fixtures/feeSynthetic.js'
import { buildManualRate, buildReusedRate, saveRate, assessCalibration, buildCalibratedRate } from './feeRates.js'
import { feeLedger } from './feeView.js'
import { labDayCounts } from './dayCounts.js'
import { tradeDateFees } from './tradeDateFees.js'
import { declarationFeeOffer } from '../session/declaration.js'
import { labStorageScope, historyDbName } from './storageScope.js'
import { createHistoryManager, PRIMARY_HISTORY_ID } from './histories.js'
import { createAutosave } from './autosave.js'
import { AfterSession } from '../ui/shell/SessionFlow.jsx'
import { reconcileWithCsv } from '../session/discipline.js'

afterEach(cleanup)
const TZ = 'America/New_York'
const D1 = '2026-05-04', D2 = '2026-05-05'
const AT = '2026-05-07T12:00:00.000Z'
const imp = (state, rows, accountLabel = 'Sim A', fileName = 'a.csv') => {
  const text = feeCsv(rows); const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: TZ }
  return addImport(state, parsePerformanceCsv(text, meta), meta).state
}
const summary = (o) => ({ id: 'bs-000000000001', account: 'Sim A', from: D1, to: D1, rows: null, grossCents: 35000, feesCents: 2250, netCents: null, winners: null, losers: null, note: '', enteredAt: AT, ...o })
function rows(s) {
  const lab = deriveLab(s)
  const accounts = [...new Set(lab.lots.map((l) => l.accountLabel))]
  const ledgers = Object.fromEntries(accounts.map((a) => [a, feeLedger(lab, s, a)]))
  const c = labDayCounts(lab, null, s.external && s.external.dayFeesCents)
  return Object.fromEntries(Object.entries(c).map(([d, r]) => [d, { ...r, fee: tradeDateFees(ledgers, d) }]))
}
const base = () => imp(emptyState(), [longTrip({ qty: 2, pts: 2, day: D1 }), longTrip({ qty: 3, pts: 1, day: D1, at: '11:00:00', out: '11:01:00' }), longTrip({ qty: 1, pts: -2, day: D2 })])

describe('M1: a typed date fee can never be below the broker summaries of that date', () => {
  const twoLabels = () => setBrokerSummaries(imp(base(), [longTrip({ qty: 1, pts: 1, day: D1, at: '13:00:00', out: '13:01:00' })], 'Sim B', 'b.csv'), [summary()])
  it('typed $8.00 for the date, Sim A alone has a $22.50 summary: conflict, nothing filled in', () => {
    const o = declarationFeeOffer(rows(setDayFee(twoLabels(), D1, 800))[D1])
    expect(o).toMatchObject({ kind: 'conflict', prefillCents: null, typedCents: 800, summaryCents: 2250 })
  })
  it('typed $30.00 (at least the summaries): the owner\'s whole-date figure is kept', () => {
    expect(declarationFeeOffer(rows(setDayFee(twoLabels(), D1, 3000))[D1])).toMatchObject({ kind: 'typed', prefillCents: 3000 })
  })
})

describe('M2: a calibrated rate paused in its own history is never offered for reuse', () => {
  it('evidence changed after approval (a later import into its period) -> not offered; intact -> offered', async () => {
    const A = labStorageScope('synthetic-user-m2')
    const s0 = imp(emptyState(), [longTrip({ qty: 10, pts: 1, day: D1 })], 'Sim Eval 1')
    const sum = { id: 'bs-0000000000f1', account: 'Sim Eval 1', from: D1, to: D1, rows: null, grossCents: 50000, feesCents: 4500, netCents: null, winners: null, losers: null, note: '', enteredAt: AT }
    const s1 = setBrokerSummaries(s0, [sum])
    const cal = buildCalibratedRate(assessCalibration({ ...sum }, deriveLab(s1), s1), { root: 'ES', id: 'fr-0000000000f1', approvedAt: AT, summaryId: sum.id })
    const intact = setFeeRates(s1, [cal])
    // more rows saved into the rate's period after approval: its evidence no longer holds there
    const changed = imp(intact, [longTrip({ qty: 2, pts: 1, day: D1, at: '12:00:00', out: '12:01:00' })], 'Sim Eval 1', 'late.csv')
    for (const [state, offered] of [[intact, true], [changed, false]]) {
      const idb = new IDBFactory()
      const a = createAutosave({ idb, scope: A, dbName: historyDbName(A, PRIMARY_HISTORY_ID), channel: null, commit: 'test' })
      await a.start(); await a.request({ lab: state, baseline: {} }); await new Promise((r) => setTimeout(r, 150)); await a.close()
      const m = createHistoryManager({ scope: A, idb, channelName: null }); await m.start()
      const got = await m.ratesElsewhere('h-0000000000000099')
      m.close()
      const { reuseCandidates } = await import('./feeRates.js')
      const offers = reuseCandidates([{ account: 'Sim Eval 2', root: 'ES' }], got)
      expect(offers.length > 0).toBe(offered)
      if (offered) expect(offers[0].candidates[0].rate).not.toHaveProperty('evidenceOk') // runtime mark never stored
    }
  })
})

describe('M4: a reuse of a reuse names the ORIGINAL rate consistently', () => {
  it('history, account, source, date and evidence all describe the original calibration', () => {
    const calibrated = { id: 'fr-0000000000a1', account: 'Sim Eval 1', root: 'ES', source: 'calibrated', num: 450, den: 1, appliesFrom: null, status: 'active', approvedAt: '2026-05-20T15:00:00.000Z', endedAt: null,
      evidence: { summaryId: 'bs-0000000000a1', from: '2026-05-19', to: '2026-05-19', csvGrossCents: 50000, brokerGrossCents: 50000, brokerNetCents: null, feesCents: 9000, feesBasis: 'typed', contracts: 20, rootContracts: 20, rows: 12, known: null } }
    const first = buildReusedRate({ account: 'Sim Eval 2', root: 'ES', candidate: { historyId: 'h-00000000000000a1', label: 'Sim Eval 1', rate: calibrated }, id: 'fr-0000000000b1', approvedAt: '2026-06-01T12:00:00.000Z' })
    const second = buildReusedRate({ account: 'Sim Eval 3', root: 'ES', candidate: { historyId: 'h-00000000000000b2', label: 'Sim Eval 2', rate: first }, id: 'fr-0000000000b2', approvedAt: '2026-07-01T12:00:00.000Z' })
    expect(second.origin).toEqual({ ...first.origin, reusedAt: '2026-07-01T12:00:00.000Z' })
    expect(second.origin).toMatchObject({ fromHistoryId: 'h-00000000000000a1', fromLabel: 'Sim Eval 1', fromAccount: 'Sim Eval 1', fromRateId: 'fr-0000000000a1', fromSource: 'calibrated' })
  })
})

describe('M3 + LOWs: wording and the after-session line', () => {
  it('a reused rate is named as reused in the estimate; the date-level mixed figure says it is part supplied', () => {
    const own = { id: 'fr-0000000000a1', account: 'Sim X', root: 'ES', source: 'manual', num: 450, den: 1, appliesFrom: null, status: 'active', approvedAt: AT, endedAt: null, evidence: null }
    const reused = buildReusedRate({ account: 'Sim A', root: 'ES', candidate: { historyId: 'h-00000000000000a1', label: 'Sim X', rate: own }, id: 'fr-0000000000c1', approvedAt: AT })
    const r = rows(setFeeRates(base(), saveRate([], reused)))[D2]
    expect(r.fee.accounts[0].rates[0]).toMatchObject({ reused: true, source: 'manual' })
  })
  // the real path: Lab day row -> reconcileWithCsv (declarationFeeOffer) -> AfterSession
  const after = (row) => {
    render(<AfterSession a={{ today: reconcileWithCsv(row, null), previous: null, prevTradeDate: null, pastDays: [], pastTrips: null, seen: null }} tradeDate={D1} onOpenLab={() => {}} />)
    return document.body.textContent
  }
  const rate = (account) => buildManualRate({ account, root: 'ES', rate: { num: 450, den: 1 }, id: 'fr-0000000000d' + (account === 'Sim A' ? '1' : '2'), approvedAt: AT })
  const twoLabels = () => setBrokerSummaries(imp(base(), [longTrip({ qty: 1, pts: 1, day: D1, at: '13:00:00', out: '13:01:00' })], 'Sim B', 'b.csv'), [summary()])
  it('after-session: supplied, estimated, mixed and the date-level conflict, with a currency sign — the declaration rule', () => {
    expect(after(rows(setBrokerSummaries(base(), [summary()]))[D1])).toMatch(/\$22\.50 from your broker summary for this date \(user-supplied\)/)
    cleanup()
    expect(after(rows(setFeeRates(base(), [rate('Sim A')]))[D2])).toMatch(/estimated \$4\.50 from your fee rate — an estimate, not your statement/)
    cleanup()
    expect(after(rows(setFeeRates(twoLabels(), [rate('Sim B')]))[D1])).toMatch(/estimated \$27\.00 part from your own figures, part from your fee rate/)
    cleanup()
    // typed $8.00 below Sim A's $22.50 summary (review M1): the after-session line says what the declaration says
    expect(after(rows(setDayFee(twoLabels(), D1, 800))[D1])).toMatch(/your broker summary and the fee you typed disagree/)
  })
})

describe('LOW: the bridge refuses malformed fee figures', () => {
  it('negative fees, a wrong day, a float or an over-long label drop the fee object', async () => {
    const bridge = await import('../ui/review/labBridge.js')
    const r = rows(setBrokerSummaries(base(), [summary()]))[D1]
    const bad = [
      { ...r.fee, suppliedFeesCents: -1 },
      { ...r.fee, day: D2 },
      { ...r.fee, accounts: [{ ...r.fee.accounts[0], feesCents: 22.5 }] },
      { ...r.fee, accounts: [{ ...r.fee.accounts[0], feesCents: -2250 }] },
      { ...r.fee, accounts: [{ ...r.fee.accounts[0], account: 'x'.repeat(81) }] },
    ]
    for (const fee of bad) {
      bridge.setLabDayCounts({ [D1]: { ...r, fee } })
      expect(bridge.getLabDayCounts()[D1].fee).toBeUndefined()
    }
    bridge.setLabDayCounts({ [D1]: r })
    expect(bridge.getLabDayCounts()[D1].fee).toMatchObject({ state: 'supplied', suppliedFeesCents: 2250 })
    bridge.setLabDayCounts(null)
  })
})

describe('a one-day summary whose round trip ENTERED the day before is not that day\'s fee', () => {
  it('summaryMatch refuses it: no summaryDay figure, the date falls back (here: unknown)', () => {
    // a trip entered on D1 and exited on D2, plus one wholly on D2; a summary dated D2 alone cannot hold the carried trip
    const s0 = imp(emptyState(), [longTrip({ qty: 1, pts: 1, day: D1, at: '15:00:00', out: '15:01:00' }), longTrip({ qty: 1, pts: 1, day: D1, at: '15:30:00', out: '15:31:00' })])
    const s = setBrokerSummaries(s0, [summary({ from: D2, to: D2, grossCents: 5000, feesCents: 900 })])
    const L = feeLedger(deriveLab(s), s, 'Sim A')
    expect(L.days.every((d) => d.summaryDayFeesCents === null)).toBe(true)
  })
})
