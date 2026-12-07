// Workflow Polish & Evidence Clarity V1.1 — Risk & size status, Execution evidence, Today's zero-plan state. SYNTHETIC only.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react'
import ExecutionSection from './ExecutionSection.jsx'
import TodayView from '../shell/TodayView.jsx'
import { executionIntel } from '../../execution/insights.js'
import { statusIndex, patternEvidence } from '../../execution/evidence.js'
import { sizeStepWord, manualRiskWord, suggestionWord } from '../../session/sizeStatus.js'
import { riskForStop, contractSpec } from '../../session/contractRisk.js'
import { sessionCheck } from '../../session/check.js'
import { ROOTS } from '../../instruments/registry.js'
import { addImport, emptyState } from '../../review/store.js'
import { deriveLab } from '../../review/index.js'
import { parsePerformanceCsv } from '../../review/performance.js'
import { sha256Hex } from '../../review/sha256.js'
import { tradovateCsv } from '../../test/fixtures/ntCrossSynthetic.js'

let fetchSpy
beforeEach(() => { fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden'))); vi.stubGlobal('fetch', fetchSpy); Element.prototype.scrollIntoView = vi.fn() })
afterEach(() => { expect(fetchSpy).not.toHaveBeenCalled(); cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const NY = 'America/New_York'
function load(text, account = 'Sim Eval A', state = emptyState()) {
  const meta = { importId: sha256Hex(text), fileName: 'f.csv', accountLabel: account, timeZone: NY }
  return addImport(state, parsePerformanceCsv(text, meta), meta).state
}
// three 1-lot ES round trips on one day (synthetic)
const THREE = [
  'symbol,_priceFormat,_priceFormatType,_tickSize,buyFillId,sellFillId,qty,buyPrice,sellPrice,pnl,boughtTimestamp,soldTimestamp,duration',
  'ESM6,-2,0,0.25,940000000001,940000000002,1,5800.00,5801.50,$75.00,03/06/2026 09:35:00,03/06/2026 09:37:00,2min 0sec',
  'ESM6,-2,0,0.25,940000000003,940000000004,1,5803.00,5802.00,-$50.00,03/06/2026 10:05:00,03/06/2026 10:09:00,4min 0sec',
  'ESM6,-2,0,0.25,940000000005,940000000006,1,5806.00,5805.50,-$25.00,03/06/2026 11:15:00,03/06/2026 11:18:00,3min 0sec',
].join('\n') + '\n'
const exec = (o = {}) => ({ plans: [], invalid: false, update: () => ({ ok: true }), historyId: null, evalId: null, mode: 'legacy', obs: null, ...o })
// each 'check' trip belongs to export-boundary question group g<i> (the snapshot's own checkKey)
const snapOf = (lab, statusOf) => ({ status: 'ready', accounts: [{ account: 'Sim Eval A', list: lab.trips.map((t, i) => ({ tripKey: t.tripKey, status: statusOf(t, i), checkKey: statusOf(t, i) === 'check' ? `g${i}` : null })) }] })
const LIVE_ALL = new Set(['g0', 'g1', 'g2'])

describe('A–C · Risk & size: the manual planned-stop risk and the optional ATR-based suggestion are said apart', () => {
  it('A: MES, 3-point stop, 2 contracts = $30.00 gross planned risk; the suggestion unavailable never describes the calculator', () => {
    const r = riskForStop('MES', '3', '2', 'points')
    expect(r).toMatchObject({ status: 'ok', stopTicks: 12, riskPerContractCents: 1500, contracts: 2, totalCents: 3000 })
    expect(manualRiskWord('MES', '3', '2', 'points')).toBe('planned risk $30.00')
    expect(sizeStepWord({ root: 'MES', stop: '3', qty: '2', unit: 'points', available: false })).toBe('planned risk $30.00 · optional ATR-based size suggestion unavailable')
    expect(sizeStepWord({ root: 'MES', stop: '3', qty: '2', unit: 'points', available: false })).not.toMatch(/^sizing unavailable|· sizing unavailable/)
    expect(sizeStepWord({ root: 'MES', stop: '3', qty: '2', unit: 'points', available: true, nPlans: 2 })).toBe('2 trade plans saved · planned risk $30.00 · optional ATR-based size suggestion shown')
  })

  it('B: all 16 contracts keep their tick and dollar-risk arithmetic (10 ticks × 2 contracts)', () => {
    // tick value in cents, from the exchange specifications (independent of the registry under test)
    const TICK_CENTS = { ES: 1250, MES: 125, NQ: 500, MNQ: 50, YM: 500, MYM: 50, RTY: 500, M2K: 50, GC: 1000, MGC: 100, SI: 2500, SIL: 500, CL: 1000, MCL: 100, NG: 1000, MNG: 100 }
    expect(ROOTS).toHaveLength(16)
    for (const root of ROOTS) {
      const r = riskForStop(root, '10', '2', 'ticks')
      expect(r.status, root).toBe('ok')
      expect(r.riskPerContractCents, root).toBe(10 * TICK_CENTS[root])
      expect(r.totalCents, root).toBe(20 * TICK_CENTS[root])
      expect(manualRiskWord(root, '10', '2', 'ticks'), root).toMatch(/^planned risk \$/)
      expect(contractSpec(root), root).toBeTruthy()
    }
  })

  it('C: no ATR and no balance — the suggestion is unavailable while planned risk is available; ES / MES only', () => {
    const g = { readiness: { pass: true, reason: '' }, volatility: { pass: true, reason: '' }, lossLimit: { pass: true, reason: '', detail: '' }, window: { pass: true, reason: '' } }
    const chk = (avail) => sessionCheck({ gates: g }, { readiness: {}, sizingAvailable: avail })
    expect(chk(false).steps.size).toMatchObject({ state: 'info', available: false, text: 'optional ATR-based size suggestion unavailable' })
    expect(chk(true).steps.size).toMatchObject({ available: true, text: 'optional ATR-based size suggestion shown' })
    expect(manualRiskWord('MES', '', '', 'points')).toBe('enter your planned stop and contracts')
    expect(manualRiskWord('MES', '3', '', 'points')).toBe('planned risk: enter the number of contracts')
    expect(suggestionWord('NQ', false)).toBe('no ATR-based size suggestion for NQ (ES / MES only)')
    expect(suggestionWord('NQ', true)).toBe('no ATR-based size suggestion for NQ (ES / MES only)') // never offered outside ES / MES
    expect(sizeStepWord({ root: 'GC', stop: '20', qty: '1', unit: 'ticks' })).toBe('planned risk $200.00 · no ATR-based size suggestion for GC (ES / MES only)')
  })
})

describe('D–F · Execution patterns: descriptive, from imported trades, with their export-boundary coverage', () => {
  const S = load(THREE)
  const LAB = deriveLab(S)
  const base = executionIntel(LAB, S, [], {})

  it('pure: counts confirmed trades from the same statuses as the Import review, never changing the population', () => {
    const none = patternEvidence(base.rows, statusIndex(snapOf(LAB, () => 'check')), LIVE_ALL)
    expect(none).toMatchObject({ n: 3, known: true, confirmed: 0, unconfirmed: 3, waiting: 3, answered: null, notConfirmable: 0, byFiles: 0, byOwner: 0 })
    // financial review M1: a group answered No / Not sure is not "waiting" (the Import review's open / partial rule)
    expect(patternEvidence(base.rows, statusIndex(snapOf(LAB, () => 'check')), new Set(['g0']), new Set(['g1', 'g2']))).toMatchObject({ unconfirmed: 3, waiting: 1, answered: 2, confirmed: 0 })
    // verification LOW: a trip neither open nor known answered (e.g. a Yes still on its way) is never said "answered No"
    expect(patternEvidence(base.rows, statusIndex(snapOf(LAB, () => 'check')), new Set(['g0']), new Set(['g1']))).toMatchObject({ unconfirmed: 3, waiting: 1, answered: 1 })
    // the open questions not known here: unconfirmed, never claimed to be waiting or answered
    expect(patternEvidence(base.rows, statusIndex(snapOf(LAB, () => 'check')))).toMatchObject({ unconfirmed: 3, waiting: null, answered: null })
    const all = patternEvidence(base.rows, statusIndex(snapOf(LAB, (t, i) => (i === 0 ? 'owner' : 'proven'))))
    expect(all).toMatchObject({ n: 3, confirmed: 3, byFiles: 2, byOwner: 1, unconfirmed: 0 })
    const mixed = patternEvidence(base.rows, statusIndex(snapOf(LAB, (t, i) => ['proven', 'check', 'edge'][i])), LIVE_ALL)
    expect(mixed).toMatchObject({ n: 3, confirmed: 1, unconfirmed: 1, waiting: 1, notConfirmable: 1 })
    expect(patternEvidence(base.rows, statusIndex(null))).toEqual({ n: 3, notCountedHere: 0, known: false })
    expect(patternEvidence(base.rows, statusIndex({ status: 'withheld', accounts: [] })).known).toBe(false)
  })

  const renderExec = (statusOf, o = {}) => render(<ExecutionSection lab={LAB} state={S} exec={exec(o)} evidence={statusOf ? snapOf(LAB, statusOf) : null} />)

  it('D: three imported, none confirmed — labelled descriptive; "not yet confirmed" said; tables one tap away; figures unchanged', () => {
    const onB = vi.fn()
    renderExec(() => 'check', { onBoundaries: onB, boundaryLive: LIVE_ALL })
    const before = screen.getByTestId('exi-overview').textContent
    expect(screen.getByRole('heading', { name: /^Patterns · descriptive, from imported trades$/ })).toBeTruthy()
    expect(screen.getByTestId('exi-pt-evidence').textContent).toBe('3 imported trades described here · 0 export-boundary confirmed · 3 not yet confirmed (3 waiting for your export-boundary answers).')
    expect(screen.getByTestId('exi-pt-population').textContent).toMatch(/^Every trade described here is included, confirmed or not\. Insights and the Dashboard use only export-boundary confirmed trades for win rate and averages \(their gross includes every trade\)/)
    expect(screen.getByTestId('exi-pt-sample').textContent).toMatch(/3 trades in all: descriptive only, too few for a reliable comparison\./)
    expect(document.body.textContent).not.toMatch(/broker-verified(?! —)|broker verified/i)
    // small sample: the six tables are closed, one tap away, under a summary that says what they hold
    const more = screen.getByTestId('exi-pt-tables')
    expect(more.tagName).toBe('DETAILS'); expect(more.open).toBe(false)
    expect(within(more).getByText(/^Show the 6 pattern tables/).closest('summary')).toBeTruthy()
    expect(more.querySelectorAll('table')).toHaveLength(6)
    // the existing workflow, for the owner to answer (nothing answered here)
    fireEvent.click(screen.getByTestId('exi-pt-boundaries'))
    expect(onB).toHaveBeenCalledWith(null)
    // the trades and their results come before the pattern tables
    const order = [...document.querySelectorAll('[data-testid=exi-trades], [data-testid=exi-patterns]')].map((e) => e.dataset.testid)
    expect(order).toEqual(['exi-trades', 'exi-patterns'])
    expect(before).toMatch(/Trades3/); expect(before).toMatch(/Gross P&L\$0\.00/)
  })

  it('E: all three confirmed — only the coverage text changes; the overview and the tables are the same population', () => {
    renderExec(() => 'check')
    const overview0 = screen.getByTestId('exi-overview').textContent
    const tables0 = screen.getByTestId('exi-pt-tables').textContent
    cleanup()
    renderExec((t, i) => (i === 0 ? 'owner' : 'proven'), { boundaryLive: LIVE_ALL })
    expect(screen.getByTestId('exi-overview').textContent).toBe(overview0)
    expect(screen.getByTestId('exi-pt-tables').textContent).toBe(tables0)
    expect(screen.getByTestId('exi-pt-evidence').textContent).toBe('3 imported trades described here · 3 export-boundary confirmed (2 by your files, 1 by your flat check — not broker-verified).')
    expect(screen.queryByTestId('exi-pt-boundaries')).toBeNull()
  })

  it('F: mixed and repeated imports — no duplicate trades; confirmed, waiting and not-confirmable said apart', () => {
    const twice = load(THREE, 'Sim Eval A', load(THREE)) // the identical file again
    const lab2 = deriveLab(twice)
    expect(lab2.trips).toHaveLength(3)
    render(<ExecutionSection lab={lab2} state={twice} exec={exec({ boundaryLive: LIVE_ALL })} evidence={snapOf(lab2, (t, i) => ['proven', 'check', 'edge'][i])} />)
    expect(screen.getByTestId('exi-pt-evidence').textContent).toBe('3 imported trades described here · 1 export-boundary confirmed (1 by your files) · 1 not yet confirmed (1 waiting for your export-boundary answers) · 1 not confirmable from your files.')
    // no boundary opener supplied (e.g. the flat check unavailable): nothing offered
    expect(screen.queryByTestId('exi-pt-boundaries')).toBeNull()
  })

  it('status not known (no snapshot): said, every trade still described; a large sample shows the tables directly', () => {
    const big = load(tradovateCsv()); const lab3 = deriveLab(big)
    render(<ExecutionSection lab={lab3} state={big} exec={exec()} evidence={null} />)
    expect(screen.getByTestId('exi-pt-evidence').textContent).toMatch(/^\d+ imported trades described here · export-boundary confirmation is not known here until the history reconciles/)
    expect(screen.queryByTestId('exi-pt-tables')).toBeNull()
    expect(screen.getByTestId('exi-patterns').querySelectorAll('table').length).toBeGreaterThan(0)
  })

  it('financial review M1: questions answered No / Not sure stay unconfirmed, are said so, and are never offered again', () => {
    const onB = vi.fn()
    renderExec(() => 'check', { onBoundaries: onB, boundaryLive: new Set(), boundaryAnswered: LIVE_ALL })
    expect(screen.getByTestId('exi-pt-evidence').textContent).toBe('3 imported trades described here · 0 export-boundary confirmed · 3 not yet confirmed (3 you answered No or Not sure — they stay unconfirmed).')
    expect(screen.queryByTestId('exi-pt-boundaries')).toBeNull()
    cleanup()
    renderExec(() => 'check', { onBoundaries: onB, boundaryLive: new Set(['g1']), boundaryAnswered: new Set(['g0', 'g2']) })
    expect(screen.getByTestId('exi-pt-evidence').textContent).toMatch(/3 not yet confirmed \(1 waiting for your export-boundary answers; 2 you answered No or Not sure — they stay unconfirmed\)/)
    expect(screen.getByTestId('exi-pt-boundaries').textContent).toBe('Answer export-boundary questions (1)')
    cleanup()
    // a Yes on its way (neither open nor answered No): counted unconfirmed, never said to be answered No
    renderExec(() => 'check', { onBoundaries: onB, boundaryLive: new Set(['g1']), boundaryAnswered: new Set(['g0']) })
    expect(screen.getByTestId('exi-pt-evidence').textContent).toMatch(/3 not yet confirmed \(1 waiting for your export-boundary answers; 1 you answered No or Not sure — they stay unconfirmed\)/)
    cleanup()
    // the open questions not known here: no count is claimed, nothing offered
    renderExec(() => 'check', { onBoundaries: onB })
    expect(screen.getByTestId('exi-pt-evidence').textContent).toMatch(/3 not yet confirmed \(export-boundary questions\)\.$/)
    expect(screen.queryByTestId('exi-pt-boundaries')).toBeNull()
  })
})

const gates = (r, v, l, w) => ({ readiness: { state: r }, volatility: { state: v }, lossLimit: { state: l }, window: { state: w } })
const checkOf = (state, g) => ({ state, gates: g, items: Object.entries(g).map(([key, x]) => ({ key, label: key === 'window' ? 'Session window' : key, state: x.state })) })
const todayBase = {
  clock: '09:20 ET', tradeDate: '2026-03-06', windowOpen: false,
  broker: { state: 'off', label: 'Broker import off', detail: '', importOff: true },
  onOpenCheck: () => {}, onOpenLab: () => {}, onLogTrade: () => {}, logStatus: '', journalCount: 0, onOpenBroker: () => {}, pending: 0, reviewUnsaved: false,
  windowStatus: { state: 'before', headline: 'Opens 09:30 ET', countdown: 'in 10 min' }, check: checkOf('failed', gates('pass', 'pass', 'pass', 'fail')),
}
const ZERO = { savedToday: 0, waitingToday: 0, attachedToday: 0, waitingEarlier: 0 }
const execSnap = { status: 'ready', accounts: [{ account: 'Sim Eval A', list: [], days: [{ day: '2026-03-06', trips: 3, grossCents: 0, wins: 1, losses: 2 }] }] }

describe('G–I · Today: a truthful zero-plan state', () => {
  it('G: no plans for the current history — "none saved", before and after an import; no Attach button', () => {
    render(<TodayView {...todayBase} accountName="Sim Eval A" planStatus={ZERO} onOpenExecution={() => {}} />)
    expect(screen.getByTestId('today-plans-none').textContent).toMatch(/^Trade plans · none saved for .* — plans are optional; save one in Session Check › Risk & size before a trade\.$/)
    cleanup()
    render(<TodayView {...todayBase} clock="16:30 ET" windowStatus={{ state: 'after', headline: 'Closed', detail: '' }} execSnap={execSnap} onReviewDay={() => {}} accountName="Sim Eval A" planStatus={ZERO} onOpenExecution={() => {}} />)
    expect(screen.getByTestId('today-plans-none')).toBeTruthy()
    expect(screen.queryByTestId('today-plans-open')).toBeNull() // nothing eligible: no "Attach plans"
    expect(screen.getByTestId('today-day-exec')).toBeTruthy() // "Plans & R" for the day stays
    // plans saved: the existing saved / waiting / attached line, never the zero line
    cleanup()
    render(<TodayView {...todayBase} clock="16:30 ET" windowStatus={{ state: 'after', headline: 'Closed', detail: '' }} execSnap={execSnap} onReviewDay={() => {}} planStatus={{ savedToday: 1, waitingToday: 1, attachedToday: 0, waitingEarlier: 0 }} onOpenExecution={() => {}} />)
    expect(screen.queryByTestId('today-plans-none')).toBeNull()
    expect(screen.getByTestId('today-plans-open')).toBeTruthy()
  })

  it('G: only earlier plans waiting — the existing card (with its Attach) is kept, not a zero', () => {
    render(<TodayView {...todayBase} clock="16:30 ET" windowStatus={{ state: 'after', headline: 'Closed', detail: '' }} execSnap={execSnap} onReviewDay={() => {}} planStatus={{ ...ZERO, waitingEarlier: 2 }} onOpenExecution={() => {}} />)
    expect(screen.queryByTestId('today-plans-none')).toBeNull()
    expect(screen.getByTestId('today-plans').textContent).toMatch(/2 from earlier days still waiting/)
  })

  it('H: history loading, archived / another history shown (planStatus withheld by the app): no zero, no counts', () => {
    render(<TodayView {...todayBase} planStatus={null} plansUnreadable={false} />)
    expect(screen.queryByTestId('today-plans-none')).toBeNull()
    expect(screen.queryByTestId('today-plans-unreadable')).toBeNull()
    expect(screen.queryByTestId('today-plans')).toBeNull()
  })

  it('I: an unreadable plan store is said as unreadable, never as zero', () => {
    render(<TodayView {...todayBase} planStatus={null} plansUnreadable />)
    expect(screen.getByTestId('today-plans-unreadable').textContent).toMatch(/cannot be read, so none are counted or shown here/)
    expect(screen.queryByTestId('today-plans-none')).toBeNull()
    cleanup()
    render(<TodayView {...todayBase} clock="16:30 ET" windowStatus={{ state: 'after', headline: 'Closed', detail: '' }} execSnap={execSnap} onReviewDay={() => {}} planStatus={null} plansUnreadable onOpenExecution={() => {}} />)
    expect(screen.getByTestId('today-plans-unreadable')).toBeTruthy()
    expect(screen.queryByTestId('today-plans-none')).toBeNull()
    expect(screen.queryByTestId('today-plans-open')).toBeNull()
  })
})
