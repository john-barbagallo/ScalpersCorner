// FINANCIAL INTEGRITY (review ruling, 2026-10-15): a missing R stays missing. Saving notes on an imported round trip
// with no R used to write resultR 0 + rSource 'manual' (a fabricated scratch trade), and the Readiness / Rule-
// adherence calibration counted a stored null R as 0R. A genuine 0R stays valid. Historical records are not rewritten.

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react'
import { optionalNumber, outcomeFields } from './outcome.js'
import { stats, statsFromR, byReadiness, byAdherence, byPlaybookTag, calibrationSummary, suspectFabricatedZeroR } from './calibration.js'
import CalibrationPanel from '../ui/CalibrationPanel.jsx'
import { chartTrades } from './charts.js'
import { buildExport, deserializeExport } from '../export/serialize.js'
import JournalPanel from '../ui/JournalPanel.jsx'

afterEach(cleanup)

describe('optionalNumber — missing is null, a real 0 is 0', () => {
  it('maps every missing / unreadable form to null', () => {
    for (const v of [null, undefined, '', '   ', NaN, Infinity, -Infinity, 'abc', true, false]) expect(optionalNumber(v)).toBeNull()
  })
  it('only numbers and plain decimal strings count (no arrays, hex or junk)', () => {
    for (const v of [[5], [], '0x10', '1,5', '5px', {}, () => 1]) expect(optionalNumber(v)).toBeNull()
    expect(['.5', '+2', '1e-3', ' 3 '].map(optionalNumber)).toEqual([0.5, 2, 0.001, 3])
  })
  it('keeps genuine numbers, including 0 and -0', () => {
    expect([0, '0', -0, '0.0', 1.25, '-2', 1e-9].map(optionalNumber)).toEqual([0, 0, -0, 0, 1.25, -2, 1e-9])
  })
})

describe('outcomeFields — the stored outcome', () => {
  const IMPORTED_NO_R = { resultR: null, pnl: -18.74, ruleAdherence: true, notes: '', tags: ['imported', 'round-trip'], rSource: null }
  const IMPORTED_INFERRED = { resultR: 0.85, pnl: 42.52, ruleAdherence: true, notes: '', tags: [], rSource: 'inferred' }
  it('THE DEFECT: saving a note on an imported trip with no R keeps R missing (was 0R, "manual")', () => {
    const o = outcomeFields({ resultR: '', rEdited: false, pnl: -18.74, ruleAdherence: true, notes: 'late entry', tags: [] }, IMPORTED_NO_R)
    expect(o.resultR).toBeNull()
    expect(o.rSource).toBeNull()
    expect(o.pnl).toBe(-18.74)
    expect(o.notes).toBe('late entry')
  })
  it('a typed 0 is a genuine 0R (manual)', () => {
    expect(outcomeFields({ resultR: '0', rEdited: true, pnl: 0 }, IMPORTED_NO_R)).toMatchObject({ resultR: 0, rSource: 'manual', pnl: 0 })
  })
  it('an untouched inferred R keeps its value and its "inferred" provenance', () => {
    expect(outcomeFields({ resultR: 0.85, rEdited: false, pnl: 42.52, notes: 'n' }, IMPORTED_INFERRED)).toMatchObject({ resultR: 0.85, rSource: 'inferred' })
  })
  it('a changed R becomes manual; clearing it makes it missing', () => {
    expect(outcomeFields({ resultR: '1.2', rEdited: true }, IMPORTED_INFERRED)).toMatchObject({ resultR: 1.2, rSource: 'manual' })
    expect(outcomeFields({ resultR: '', rEdited: true }, IMPORTED_INFERRED)).toMatchObject({ resultR: null, rSource: null })
  })
  it('a legacy record without rSource keeps none when its R is untouched (charts keep their legacy rule)', () => {
    expect(outcomeFields({ resultR: 1.4, rEdited: false }, { resultR: 1.4 })).toMatchObject({ resultR: 1.4, rSource: null })
  })
  it('a blank P&L stays missing; a typed $0 is $0', () => {
    expect(outcomeFields({ resultR: '', pnl: '' }).pnl).toBeNull()
    expect(outcomeFields({ resultR: '', pnl: '0' }).pnl).toBe(0)
  })
  it('never computes an R from P&L, stop or risk', () => {
    expect(outcomeFields({ resultR: '', pnl: 500 }, { resultR: null, pnl: 500, rSource: null, stopPrice: 10 }).resultR).toBeNull()
  })
})

const t = ({ r, pnl = 100, adh = true, readiness = { focus: 8, stress: 2, sleep: 8 }, tag = 'x' }) => ({ setupTag: tag, outcomeRecorded: true, outcome: { resultR: r, pnl, ruleAdherence: adh }, inputsSnapshot: { readiness } })

describe('calibration — a missing R is excluded, never counted as 0R', () => {
  it('stats() leaves out null / blank R and counts a genuine 0R', () => {
    // SC-014 (D1 = A): the P&L decides win or loss, so each trade's P&L now agrees with its R (the helper's default +$100
    // would make the -1R trade a win); what this test is about — a missing R left out, a genuine 0R counted — is unchanged
    const s = stats([t({ r: 2 }), t({ r: null }), t({ r: '' }), t({ r: 0, pnl: 0 }), t({ r: -1, pnl: -50 })])
    expect(s).toMatchObject({ n: 3, wins: 1, losses: 1 })
    expect(s.avgR).toBeCloseTo(1 / 3, 10) // (2 + 0 - 1) / 3 — was (2+0+0+0-1)/5 = 0.2
  })
  it('the $ expectancy leaves out a missing P&L and counts $0', () => {
    expect(stats([t({ r: 1, pnl: 100 }), t({ r: 1, pnl: null }), t({ r: 1, pnl: 0 })]).expectancyUsd).toBe(50)
  })
  it('byReadiness / byAdherence no longer drag averages toward 0', () => {
    const rows = byReadiness([t({ r: 2 }), t({ r: null })])
    expect(rows[0]).toMatchObject({ bucket: 'Readiness OK', n: 1, avgR: 2 })
    expect(byAdherence([t({ r: 2 }), t({ r: null })])[0]).toMatchObject({ n: 1, avgR: 2 })
  })
  it('the R-only views were already right and are unchanged (tag table, charts)', () => {
    const e = [t({ r: 2 }), t({ r: null })]
    expect(byPlaybookTag(e)[0]).toMatchObject({ n: 1, jN: 1, avgR: 2 })
    expect(chartTrades(e.map((x, i) => ({ ...x, ts: `2026-10-1${i}T15:00:00Z` }))).map((p) => p.r)).toEqual([2])
  })
  it('with every value present the results are exactly the previous computation (property)', () => {
    let seed = 5
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
    for (let k = 0; k < 300; k++) {
      const trades = Array.from({ length: 1 + Math.floor(rnd() * 30) }, () => t({ r: Math.round((rnd() - 0.4) * 60) / 10, pnl: Math.round((rnd() - 0.4) * 50000) / 100, adh: rnd() < 0.7 }))
      // SC-014 (D1 = A): wins and losses now follow the recorded P&L's sign; every other figure is exactly the previous computation
      const w = trades.filter((x) => x.outcome.pnl > 0).length, l = trades.filter((x) => x.outcome.pnl < 0).length
      const old = { ...statsFromR(trades.map((x) => Number(x.outcome.resultR))), wins: w, losses: l, winRate: w / trades.length, signFromR: 0, expectancyUsd: trades.reduce((a, x) => a + x.outcome.pnl, 0) / trades.length }
      const { nUsd, ...rest } = stats(trades)
      expect(rest).toEqual(old)
      expect(nUsd).toBe(trades.length)
    }
  })
  it('totals are unchanged: a no-R trade still counts as graded (its outcome is recorded)', () => {
    expect(calibrationSummary([t({ r: null }), t({ r: 1 })])).toMatchObject({ totalLogged: 2, totalGraded: 2, pending: 0 })
  })
})

describe('export / backup keeps the distinction', () => {
  it('null R and a genuine 0R survive the backup round trip as stored', () => {
    const docs = [{ id: 'a', ts: 't', outcome: { resultR: null, pnl: -18.74, rSource: null } }, { id: 'b', ts: 't', outcome: { resultR: 0, pnl: 0, rSource: 'manual' } }]
    const exp = buildExport({ journal: docs.map((d) => ({ id: d.id, data: d })) }, { exportedAt: 'x', appCommit: 't' })
    const back = deserializeExport(JSON.parse(JSON.stringify(exp)), (s, n) => ({ seconds: s, nanoseconds: n }))
    expect(back.journal.map((j) => j.data.outcome.resultR)).toEqual([null, 0])
  })
})

describe('the outcome form', () => {
  const imported = { id: 'r2', ts: '2026-10-14T17:05:00Z', source: 'tradovate-roundtrip', strategy: 'round-trip: MESZ6', direction: 'short', grade: 'none', goNoGo: '', sizeSuggestion: { stopPts: 0, contracts: 1 }, outcomeRecorded: true, outcome: { resultR: null, pnl: -18.74, ruleAdherence: false, notes: '', tags: ['imported'], rSource: null } }
  const open = (entry, onSave) => {
    render(<JournalPanel entries={[entry]} error="" onRecordOutcome={onSave} onDelete={async () => {}} />)
    fireEvent.click(document.querySelector('.jr__head'))
  }
  it('an imported trip with no R opens with a BLANK R (not 0) and saving a note keeps it missing', async () => {
    const saved = vi.fn(async () => {})
    open(imported, saved)
    const r = screen.getByLabelText('Result (R)')
    expect(r.value).toBe('')
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'late entry' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Update outcome|Record outcome/ })) })
    const payload = saved.mock.calls[0][1]
    expect(payload).toMatchObject({ resultR: '', rEdited: false })
    expect(outcomeFields(payload, imported.outcome)).toMatchObject({ resultR: null, rSource: null, pnl: -18.74 })
  })
  it('an unrecorded Log-trade snapshot opens blank (its stored zeros are defaults, not results)', () => {
    open({ id: 's', ts: 't', inputsSnapshot: {}, grade: '', direction: '', outcomeRecorded: false, outcome: { resultR: 0, pnl: 0, ruleAdherence: true } }, async () => {})
    expect(screen.getByLabelText('Result (R)').value).toBe('')
    expect(screen.getByLabelText('P&L ($)').value).toBe('')
  })
  it('a recorded genuine 0R opens as 0 and stays 0', async () => {
    const saved = vi.fn(async () => {})
    open({ ...imported, outcome: { ...imported.outcome, resultR: 0, rSource: 'manual' } }, saved)
    expect(screen.getByLabelText('Result (R)').value).toBe('0')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Update outcome/ })) })
    expect(outcomeFields(saved.mock.calls[0][1], { resultR: 0, rSource: 'manual' })).toMatchObject({ resultR: 0, rSource: 'manual' })
  })
})

describe('review fixes', () => {
  it('the $ column carries its own count: N counts trades with an R, nUsd those with a P&L', () => {
    const s = stats([t({ r: 2, pnl: 100 }), t({ r: null, pnl: -50 }), t({ r: null, pnl: 30 })])
    expect(s).toMatchObject({ n: 1, nUsd: 3, avgR: 2 })
    expect(s.expectancyUsd).toBeCloseTo(80 / 3, 10)
  })
  it('a bucket with P&L but no R still shows its $ (not "no data"), and says "no R recorded"', () => {
    // a VERIFIED broker trip (an unverified one is left out of calibration — calibration-provenance.test.jsx)
    const noSnap = (pnl) => ({ source: 'tradovate-roundtrip', accountId: 11, attribution: 'order-join', setupTag: '', outcomeRecorded: true, outcome: { resultR: null, pnl, ruleAdherence: true } })
    const { container } = render(<CalibrationPanel entries={[noSnap(-18.74), noSnap(42.52)]} shadowGraded={[]} />)
    const na = [...container.querySelectorAll('tr')].find((r) => /Readiness n\/a/.test(r.textContent))
    expect(na.textContent).toMatch(/no R recorded/)
    expect(na.textContent).toMatch(/\+\$12 \(n=2\)/)
    expect(na.textContent).not.toMatch(/no data/)
  })
  it('lists (read-only) imported round trips whose manual 0R may come from the old defect; never a genuine inferred 0R', () => {
    const rt = (o, proposedR = null) => ({ id: Math.random(), ts: '2026-10-14T15:00:00Z', source: 'tradovate-roundtrip', outcomeRecorded: true, roundTrip: { proposedR }, outcome: o })
    const entries = [rt({ resultR: 0, rSource: 'manual' }), rt({ resultR: 0, rSource: 'inferred' }, 0), rt({ resultR: 0, rSource: 'manual' }, 0.2), rt({ resultR: null, rSource: null }), rt({ resultR: 1, rSource: 'manual' })]
    const before = JSON.stringify(entries)
    expect(suspectFabricatedZeroR(entries)).toHaveLength(1)
    expect(JSON.stringify(entries)).toBe(before)
    const { container } = render(<CalibrationPanel entries={entries} shadowGraded={[]} />)
    expect(container.textContent).toMatch(/Check 1 imported round trip with a 0R/)
    expect(container.textContent).toMatch(/Nothing has been changed/)
  })
  it('typing the original R back is not an edit (an inferred R keeps "inferred"); the form sends its stored outcome', async () => {
    const saved = vi.fn(async () => {})
    const e = { id: 'r1', ts: 't', source: 'tradovate-roundtrip', strategy: 'round-trip: MESZ6', direction: 'long', grade: 'none', goNoGo: '', sizeSuggestion: { contracts: 2 }, outcomeRecorded: true, outcome: { resultR: 0.85, pnl: 42.52, ruleAdherence: true, notes: '', tags: [], rSource: 'inferred' } }
    render(<JournalPanel entries={[e]} error="" onRecordOutcome={saved} onDelete={async () => {}} />)
    fireEvent.click(document.querySelector('.jr__head'))
    const r = screen.getByLabelText('Result (R)')
    fireEvent.change(r, { target: { value: '1' } })
    fireEvent.change(r, { target: { value: '0.85' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Update outcome/ })) })
    const payload = saved.mock.calls[0][1]
    expect(payload.rEdited).toBe(false)
    expect(payload.prevOutcome).toBe(e.outcome)
    expect(outcomeFields(payload, payload.prevOutcome)).toMatchObject({ resultR: 0.85, rSource: 'inferred' })
  })
})
