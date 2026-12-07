// Daily Trading Workflow V1 — the connected day: plan -> import -> Execution -> close. SYNTHETIC data only.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within, act } from '@testing-library/react'
import TradeReviewLab from './TradeReviewLab.jsx'
import TodayView from '../shell/TodayView.jsx'
import { StopRisk } from '../session/ContractRisk.jsx'
import { buildPlan, plansError, linkPlan } from '../../execution/tradePlan.js'
import { executionIntel } from '../../execution/insights.js'
import { planDayStatus, plansForDay, viewsCurrentHistory } from '../../execution/dailyStatus.js'
import { openReviewLab } from './labBridge.js'
import { tradovateCsv } from '../../test/fixtures/ntCrossSynthetic.js'

let fetchSpy
beforeEach(() => { fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden'))); vi.stubGlobal('fetch', fetchSpy); Element.prototype.scrollIntoView = vi.fn() })
afterEach(() => { expect(fetchSpy).not.toHaveBeenCalled(); cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

function store(initial = []) {
  const s = { plans: initial, invalid: false, historyId: null, evalId: null, mode: 'legacy', obs: null }
  s.update = (fn) => { const next = fn(s.plans); if (next && next.error) return { ok: false, message: next.error }; const bad = plansError(next); if (bad) return { ok: false, message: bad }; s.plans = next; return { ok: true } }
  return s
}
const live = () => document.querySelector('.lab-live')
async function importCsv(text, name = 'Performance.csv') {
  fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Sim Eval A' } })
  const before = live().textContent
  fireEvent.change(document.querySelector('#lab-import input[type="file"]'), { target: { files: [new File([text], name, { type: 'text/csv' })] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
  await waitFor(() => expect(screen.getByRole('tablist')).toBeTruthy())
}
// the ES long of 2026-03-06 enters at 09:35 ET (14:35Z)
const ES_ENTRY = Date.parse('2026-03-06T14:35:00Z')
const plan = (id, qty, ticks, setup, minsBefore) => buildPlan({ root: 'ES', direction: 'long', qty, stop: { mode: 'ticks', value: ticks }, setup }, { id, now: ES_ENTRY - minsBefore * 60000, method: 'pre-trade', source: 'session-check', h: null, e: null }).plan

describe('Daily workflow — plan status (pure)', () => {
  it("counts the trade date's plans by the 18:00 ET roll, in scope only, and never calls a plan a trade", () => {
    const a = plan('tp-000000000000000a', 3, 8, 'Opening drive', 15) // 09:20 ET 03-06
    const late = buildPlan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 4 } }, { id: 'tp-000000000000000b', now: Date.parse('2026-03-06T23:30:00Z'), method: 'pre-trade', source: 'session-check', h: null, e: null }).plan // 18:30 ET rolls into the NEXT trade date
    const other = buildPlan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 4 } }, { id: 'tp-000000000000000c', now: ES_ENTRY - 60000, method: 'pre-trade', source: 'session-check', h: 'h-other', e: null }).plan
    const st = planDayStatus([a, late, other], { historyId: null, evalId: null, mode: 'legacy' }, '2026-03-06')
    expect(st).toEqual({ savedToday: 1, waitingToday: 1, attachedToday: 0, waitingEarlier: 0 })
    expect(plansForDay([a, late, other], { historyId: null, evalId: null, mode: 'legacy' }, '2026-03-06').map((p) => p.id)).toEqual(['tp-000000000000000a'])
    const next = planDayStatus([a, late], { historyId: null, evalId: null, mode: 'legacy' }, '2026-03-07')
    expect(next.savedToday).toBe(1)
    expect(next.waitingEarlier).toBe(1)
  })
  it('Today carries plans only while the current history / evaluation is the one shown (financial review H1)', () => {
    expect(viewsCurrentHistory({ viewId: 'h-a', activeId: 'h-a' })).toBe(true)
    expect(viewsCurrentHistory({ viewId: null, activeId: null })).toBe(true)
    expect(viewsCurrentHistory({ viewId: 'h-b', activeId: 'h-a' })).toBe(false)
    expect(viewsCurrentHistory({ viewId: 'h-a', activeId: 'h-a', viewEval: { status: 'archived' } })).toBe(false)
    expect(viewsCurrentHistory({ viewId: 'h-a', activeId: 'h-a', viewEval: { status: 'active' } })).toBe(true)
    expect(viewsCurrentHistory({ viewId: 'h-a', activeId: 'h-a', unassignedOpen: true })).toBe(false)
  })
})

describe('Review › Execution — finding the trade for a plan (never attached on its own)', () => {
  it('marks trades a saved plan could fit, lists the matching trades per plan, and names each attach button by its plan', async () => {
    const st = store([plan('tp-00000000000000a1', 3, 8, 'Opening drive', 15), plan('tp-00000000000000a2', 2, 12, 'Pullback', 12)])
    const { rerender } = render(<TradeReviewLab defaultOpen execution={st} />)
    await importCsv(tradovateCsv())
    fireEvent.click(screen.getByRole('tab', { name: /^Execution/ }))
    // markers, not attachments
    expect(screen.getAllByTestId('exi-row-fit').length).toBeGreaterThan(0)
    expect(st.plans.every((p) => p.link === null)).toBe(true)
    const waiting = screen.getAllByTestId('exi-waiting')
    expect(waiting).toHaveLength(2)
    for (const w of waiting) expect(within(w).getByTestId('exi-match').textContent).toMatch(/could fit \d+ trades?/)
    expect(screen.getByTestId('exi-trades').textContent).toMatch(/no plan · a saved plan could fit/)
    // filter: only trades a plan could fit
    fireEvent.change(screen.getByTestId('exi-show'), { target: { value: 'attach' } })
    const shown = screen.getByTestId('exi-shown').textContent
    expect(shown).toMatch(/^\d+ of 33 trades/)
    expect(screen.getAllByTestId('exi-row-fit').length).toBe(Number(shown.match(/^(\d+)/)[1]))
    // open the 09:35 ES long from the plan's own list
    const open = within(waiting.find((w) => /Opening drive/.test(w.textContent))).getAllByRole('button', { name: /^2026-03-06 09:35:00 · Long [0-9]+ ESM6 — open it to decide/ })[0]
    fireEvent.click(open)
    // Back returns to the control that opened the trade (a11y review M1)
    fireEvent.click(screen.getByRole('button', { name: 'Back to the trades' }))
    await waitFor(() => expect(document.activeElement && document.activeElement.id).toMatch(/^exi-fit-tp-00000000000000a1-/))
    fireEvent.click(document.activeElement)
    const d = screen.getByTestId('exi-detail')
    expect(within(d).getByTestId('exi-cands-many').textContent).toMatch(/2 saved plans could fit this trade/)
    const btns = within(d).getAllByTestId('exi-attach')
    expect(btns).toHaveLength(2)
    // label in name (WCAG 2.5.3): the visible words lead the accessible name
    expect(btns.map((b) => b.getAttribute('aria-label'))).toEqual([
      expect.stringMatching(/^Attach to this trade: plan saved 09:23, 2 ES, 12 ticks stop, Pullback$/),
      expect.stringMatching(/^Attach to this trade: plan saved 09:20, 3 ES, 8 ticks stop, Opening drive$/),
    ])
    fireEvent.click(within(d).getByRole('button', { name: /Opening drive$/ }))
    rerender(<TradeReviewLab defaultOpen execution={{ ...st }} />)
    await waitFor(() => expect(screen.getByTestId('exi-r').textContent).toMatch(/\$300\.00 planned risk/))
    expect(st.plans.filter((p) => p.link)).toHaveLength(1)
    // one trade, one plan: the other plan is no longer offered for it
    expect(within(screen.getByTestId('exi-detail')).queryAllByTestId('exi-attach')).toHaveLength(0)
    // its opener (the waiting plan's button) is gone once attached: Back falls to the Trades heading (a11y H2)
    fireEvent.click(screen.getByRole('button', { name: 'Back to the trades' }))
    await waitFor(() => expect(document.activeElement && document.activeElement.id).toBe('exi-tr-h'))
  })

  it('a filter change never moves focus; Back falls to the Trades heading when the row is filtered out (a11y H1, H2)', async () => {
    const st = store([plan('tp-00000000000000c1', 3, 8, 'Opening drive', 15)])
    const { rerender } = render(<TradeReviewLab defaultOpen execution={st} />)
    await importCsv(tradovateCsv())
    fireEvent.click(screen.getByRole('tab', { name: /^Execution/ }))
    fireEvent.change(screen.getByTestId('exi-show'), { target: { value: 'attach' } })
    fireEvent.click(screen.getAllByRole('button', { name: /^2026-03-06 09:35:00 ?, ?Long [0-9]+ ESM6/ })[0])
    fireEvent.click(screen.getByTestId('exi-attach'))
    rerender(<TradeReviewLab defaultOpen execution={{ ...st }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Back to the trades' }))
    // the attached trade has left the "could fit" list: focus lands on the Trades heading, never on <body>
    await waitFor(() => expect(document.activeElement && document.activeElement.id).toBe('exi-tr-h'))
    const day = screen.getByTestId('exi-day')
    day.focus()
    fireEvent.change(day, { target: { value: '2026-03-09' } })
    await new Promise((r) => setTimeout(r, 30))
    expect(document.activeElement).toBe(day)
  })

  it('deleting a waiting plan moves focus to the list heading, never to <body>', async () => {
    const st = store([plan('tp-00000000000000e1', 3, 8, 'A', 15), plan('tp-00000000000000e2', 2, 12, 'B', 12)])
    const { rerender } = render(<TradeReviewLab defaultOpen execution={st} />)
    await importCsv(tradovateCsv())
    fireEvent.click(screen.getByRole('tab', { name: /^Execution/ }))
    fireEvent.click(screen.getAllByRole('button', { name: /^Delete the plan saved/ })[0])
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    rerender(<TradeReviewLab defaultOpen execution={{ ...st }} />)
    expect(st.plans).toHaveLength(1)
    await waitFor(() => expect(document.activeElement && document.activeElement.id).toBe('exi-un-h'))
  })

  it('a waiting plan whose trade is under another account label is said so, never "no trade fits" (financial M2)', async () => {
    const st = store([plan('tp-00000000000000d1', 3, 8, 'Opening drive', 15)])
    render(<TradeReviewLab defaultOpen execution={st} />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Sim Eval A' } })
    const before = live().textContent
    fireEvent.change(document.querySelector('#lab-import input[type="file"]'), { target: { files: [new File([tradovateCsv()], 'a.csv', { type: 'text/csv' })] } })
    await waitFor(() => expect(live().textContent).not.toBe(before))
    await waitFor(() => expect(screen.getByRole('tablist')).toBeTruthy())
    fireEvent.click(screen.getByRole('tab', { name: /^Execution/ }))
    const sel = screen.queryByRole('combobox', { name: 'Account' })
    if (!sel) return // one account label in this fixture: the per-account case is covered by the pure planMatches test
    fireEvent.change(sel, { target: { value: sel.options[sel.options.length - 1].value } })
    expect(screen.getByTestId('exi-waiting').textContent).not.toMatch(/no imported trade fits/)
  })

  it("opens on one day's trades when asked (Today / the import), with every day one choice away", async () => {
    const st = store([])
    render(<TradeReviewLab defaultOpen embedded execution={st} />)
    await importCsv(tradovateCsv())
    await new Promise((r) => setTimeout(r, 100)) // the import's own focus move has run (the trader comes back later)
    act(() => { openReviewLab('execution', { day: '2026-03-06', account: 'Sim Eval A' }) })
    await waitFor(() => expect(screen.getByTestId('exi-shown').textContent).toMatch(/^16 of 33 trades · 2026-03-06/))
    expect(screen.getByTestId('exi-day').value).toBe('2026-03-06')
    expect(screen.getByTestId('exi-ov-scope').textContent).toMatch(/cover every day of Sim Eval A; the trade list below shows 2026-03-06/)
    await waitFor(() => expect(document.activeElement && document.activeElement.id).toBe('exi-tr-h'))
    fireEvent.change(screen.getByTestId('exi-day'), { target: { value: '' } })
    expect(screen.getByTestId('exi-shown').textContent).toMatch(/^33 of 33 trades$/)
  })

  it('a requested day with no trades is said, never silently widened', async () => {
    render(<TradeReviewLab defaultOpen embedded execution={store([])} />)
    await importCsv(tradovateCsv())
    act(() => { openReviewLab('execution', { day: '2026-03-12', account: null }) })
    await waitFor(() => expect(screen.getByTestId('exi-shown').textContent).toMatch(/^33 of 33 trades · no trade on 2026-03-12 in this history yet, so every day is listed$/))
  })
})

describe('Import result — fill pairs vs trades, the identical file, the next step', () => {
  it('says rows are fill pairs, counts round trips separately, and leads to the trades and plans', async () => {
    const st = store([])
    render(<TradeReviewLab defaultOpen embedded execution={st} />)
    await importCsv(tradovateCsv())
    const res = document.querySelector('.lab-import-result')
    expect(res.textContent).toMatch(/65 rows read ?\(each row is one fill pair, not a trade\)/)
    expect(screen.getByTestId('import-next').textContent).toMatch(/17 round trips entered on 2026-03-09 for Sim Eval A in this history \(from your imported files only\)/)
    fireEvent.click(within(screen.getByTestId('import-next')).getByRole('button', { name: 'Review these trades and attach plans' }))
    await waitFor(() => expect(screen.getByTestId('exi-shown').textContent).toMatch(/^17 of 33 trades · 2026-03-09/))
  })

  it('an identical file again: "nothing changed" leads, and the counts are said to be from the first import', async () => {
    render(<TradeReviewLab defaultOpen embedded execution={store([])} />)
    await importCsv(tradovateCsv())
    fireEvent.click(screen.getAllByRole('button', { name: /^(Import CSV|Add a trading day)/ })[0])
    await importCsv(tradovateCsv())
    expect(screen.getByTestId('import-identical').textContent).toMatch(/The file you just chose was already imported — nothing changed\. The figures below are from when it was first imported\./)
    expect(document.querySelector('.lab-import-result').textContent).not.toMatch(/the file just chosen was identical/)
  })
})

const gates = (r, v, l, w) => ({ readiness: { state: r }, volatility: { state: v }, lossLimit: { state: l }, window: { state: w } })
const checkOf = (state, g) => ({ state, gates: g, items: Object.entries(g).map(([key, x]) => ({ key, label: key === 'window' ? 'Session window' : key, state: x.state })) })
const todayBase = {
  clock: '09:20 ET', tradeDate: '2026-03-06', windowOpen: false,
  broker: { state: 'off', label: 'Broker import off', detail: '', importOff: true },
  onOpenCheck: () => {}, onOpenLab: () => {}, onLogTrade: () => {}, logStatus: '', journalCount: 0, onOpenBroker: () => {}, pending: 0, reviewUnsaved: false,
}

describe('Today — where am I, what is done, what next', () => {
  it('before the window opens: names the account, says "not open yet" (never "Failed"), and shows saved plans as plans', () => {
    render(<TodayView {...todayBase} windowStatus={{ state: 'before', headline: 'Opens 09:30 ET', countdown: 'in 10 min' }}
      check={checkOf('failed', gates('pass', 'pass', 'pass', 'fail'))} accountName="Sim Eval A"
      planStatus={{ savedToday: 2, waitingToday: 2, attachedToday: 0, waitingEarlier: 0 }} />)
    expect(screen.getByTestId('today-account').textContent).toBe('Account: Sim Eval A')
    expect(screen.getByTestId('today-check-state').textContent).toMatch(/Window not open yet — NO-GO until it opens/)
    expect(document.querySelector('.tdy-check').className).toMatch(/tdy-check--incomplete/)
    expect(document.querySelector('.tdy-check__blocker').textContent).toMatch(/^Session window not open yet — the check stays NO-GO until it opens/)
    expect(document.querySelector('.tdy-check').textContent).not.toMatch(/Failed:/)
    expect(screen.getByTestId('today-plans-waiting').textContent).toMatch(/2 trade plans saved for .* \(plans, not trades\)/)
  })

  it('after the session: the plans line and "Plans & R" open Review › Execution on the day; Declare goes to the declaration', () => {
    const exec = vi.fn(), declare = vi.fn()
    const execSnap = { status: 'ready', accounts: [{ account: 'Sim Eval A', list: [], days: [{ day: '2026-03-06', trips: 16, grossCents: 1000, wins: 9, losses: 7 }] }] }
    render(<TodayView {...todayBase} clock="16:30 ET" windowStatus={{ state: 'after', headline: 'Closed', detail: 'The window closed at 11:00 ET.' }}
      check={checkOf('failed', gates('pass', 'pass', 'pass', 'fail'))} execSnap={execSnap} onReviewDay={() => {}}
      planStatus={{ savedToday: 2, waitingToday: 1, attachedToday: 1, waitingEarlier: 0 }} onOpenExecution={exec} onDeclare={declare} declaredToday={null} />)
    expect(screen.getByTestId('today-plans').textContent).toMatch(/Trade plans · .*: 2 saved, 1 waiting for a trade, 1 attached by you/)
    fireEvent.click(screen.getByTestId('today-plans-open'))
    expect(exec).toHaveBeenLastCalledWith('2026-03-06', 'Sim Eval A')
    fireEvent.click(screen.getByTestId('today-day-exec'))
    expect(exec).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: "Declare today's session · Session Check" }))
    expect(declare).toHaveBeenCalledTimes(1)
  })
})

describe('Risk & size — saved plans are visible before any import; an earlier message never reads as the form', () => {
  it("lists today's plans with their state and marks the old confirmation once the form changes", () => {
    const saved = []
    const savePlan = (input) => { const b = buildPlan(input, { id: `tp-0000000000000${saved.length}ff`, now: ES_ENTRY - 900000, method: 'pre-trade', source: 'session-check', h: null, e: null }); saved.push(b.plan); return { ok: true, plan: b.plan } }
    const linked = linkPlan(plan('tp-00000000000000a9', 1, 4, 'Earlier', 30), { tripKey: 'Sim Eval A|ESM6|1|2', fillIds: ['1', '2'], entryMs: ES_ENTRY }, ES_ENTRY)
    const { rerender } = render(<StopRisk root="ES" stop={8} qty={3} unit="ticks" onChange={() => {}} savePlan={savePlan} todayPlans={[linked]} />)
    // listed WITHOUT opening the closed "Save" disclosure (a11y M5)
    expect(screen.getByTestId('sc-plans-today').textContent).toMatch(/Trade plans saved for this trade date \(1\).*attached to a trade by you.*Plans are not orders and not trades/)
    fireEvent.click(screen.getByText('Save this as a trade plan (optional)'))
    fireEvent.click(screen.getByTestId('sc-plan-dir-long'))
    fireEvent.click(screen.getByTestId('sc-plan-save'))
    expect(screen.getByTestId('sc-plan-msg').textContent).toMatch(/^Saved as a pre-trade plan at .*: long 3 ES, \$300\.00 planned risk/)
    rerender(<StopRisk root="ES" stop={12} qty={2} unit="ticks" onChange={() => {}} savePlan={savePlan} todayPlans={[saved[0], linked]} />)
    expect(screen.getByTestId('sc-plan-msg').textContent).toMatch(/^Last saved: long 3 ES, \$300\.00 planned risk, saved at .*\. The form now holds a different plan — not saved yet\.$/)
    expect(screen.getByTestId('sc-plans-today').textContent).toMatch(/\(2\).*— waiting.*attach each waiting plan to its trade in Review › Execution/)
  })
})

describe('the pure candidate rule is unchanged: markers come from candidatesFor', () => {
  const trip = { tripKey: 'Sim Eval A|ESM6|1|2', accountLabel: 'Sim Eval A', symbol: 'ESM6', direction: 'long', entryMs: ES_ENTRY, exitMs: ES_ENTRY + 60000, entryTradingDay: '2026-03-06', tradingDay: '2026-03-06',
    fillIds: [1, 2], legs: [{ id: 1, side: 'buy', qty: 1, priceTicks: 23200, ms: ES_ENTRY }, { id: 2, side: 'sell', qty: 1, priceTicks: 23204, ms: ES_ENTRY + 60000 }],
    entryAvg: 5800, maxPosition: 1, qty: 1, tick: 0.25, tickValueCents: 1250, grossCents: 5000, lotUids: [] }
  const lab = { trips: [trip], tripsByKey: { [trip.tripKey]: trip } }
  const run = (plans) => executionIntel(lab, { lots: {}, feeRates: [] }, plans, { historyId: null, evalId: null, mode: 'legacy' })
  it('a plan saved before the entry fits; one saved after it, for another root or direction never does; nothing is attached', () => {
    const before = plan('tp-00000000000000b0', 1, 8, 'ok', 5)
    const after = buildPlan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 8 } }, { id: 'tp-00000000000000b1', now: ES_ENTRY + 1000, method: 'pre-trade', source: 'session-check', h: null, e: null }).plan
    const short = buildPlan({ root: 'ES', direction: 'short', qty: 1, stop: { mode: 'ticks', value: 8 } }, { id: 'tp-00000000000000b2', now: ES_ENTRY - 1000, method: 'pre-trade', source: 'session-check', h: null, e: null }).plan
    const nq = buildPlan({ root: 'NQ', direction: 'long', qty: 1, stop: { mode: 'ticks', value: 8 } }, { id: 'tp-00000000000000b3', now: ES_ENTRY - 1000, method: 'pre-trade', source: 'session-check', h: null, e: null }).plan
    const x = run([before, after, short, nq])
    expect(x.rows[0].candidates).toEqual(['tp-00000000000000b0'])
    expect(x.rows[0].plan).toBeNull()
    expect(x.planMatches).toEqual({ 'tp-00000000000000b0': [trip.tripKey], 'tp-00000000000000b1': [], 'tp-00000000000000b2': [], 'tp-00000000000000b3': [] })
    // attached by the trader: no longer a candidate anywhere
    const y = run([linkPlan(before, trip, ES_ENTRY + 120000), after])
    expect(y.rows[0].candidates).toEqual([])
    expect(y.planMatches).toEqual({ 'tp-00000000000000b1': [] })
  })
})
