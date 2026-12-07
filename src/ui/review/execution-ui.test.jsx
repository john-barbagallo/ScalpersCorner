// Execution Intelligence V1 — the Review's Execution tab and Risk & size's "Save this as a trade plan". SYNTHETIC only.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import TradeReviewLab from './TradeReviewLab.jsx'
import { StopRisk } from '../session/ContractRisk.jsx'
import { buildPlan } from '../../execution/tradePlan.js'
import { plansError } from '../../execution/tradePlan.js'
import { tradovateCsv } from '../../test/fixtures/ntCrossSynthetic.js'

let fetchSpy
beforeEach(() => { fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden'))); vi.stubGlobal('fetch', fetchSpy); Element.prototype.scrollIntoView = vi.fn() })
afterEach(() => { expect(fetchSpy).not.toHaveBeenCalled(); cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

// an in-memory stand-in for the device plan store (App.updatePlans semantics: fn(current) -> next | { error })
function store(initial = []) {
  const s = { plans: initial, invalid: false, historyId: null, evalId: null, mode: 'legacy', obs: null }
  s.update = (fn) => { const next = fn(s.plans); if (next && next.error) return { ok: false, message: next.error }; const bad = plansError(next); if (bad) return { ok: false, message: bad }; s.plans = next; return { ok: true } }
  return s
}
const live = () => document.querySelector('.lab-live')
async function importCsv(text) {
  fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Sim Eval A' } })
  const before = live().textContent
  fireEvent.change(document.querySelector('#lab-import input[type="file"]'), { target: { files: [new File([text], 'Performance.csv', { type: 'text/csv' })] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
  await waitFor(() => expect(screen.getByRole('tablist')).toBeTruthy())
}
// the ES long of 2026-03-06 enters at 09:35 ET (14:35Z): a plan saved ten minutes before
const ES_ENTRY = Date.parse('2026-03-06T14:35:00Z')
const prePlan = () => buildPlan({ root: 'ES', direction: 'long', qty: 3, stop: { mode: 'ticks', value: 8 }, setup: 'Opening drive' }, { id: 'tp-00000000000000aa', now: ES_ENTRY - 600000, method: 'pre-trade', source: 'session-check', h: null, e: null }).plan

describe('Review › Execution', () => {
  it('appears only when the app supplies plan storage; the standalone Lab keeps its tabs', async () => {
    render(<TradeReviewLab defaultOpen />)
    await importCsv(tradovateCsv())
    expect(screen.queryByRole('tab', { name: /^Execution/ })).toBeNull()
  })

  it('overview, needs-attention and patterns; a plan is never attached on its own; attaching gives R; detach keeps the plan', async () => {
    const st = store([prePlan()])
    const { rerender } = render(<TradeReviewLab defaultOpen execution={st} />)
    await importCsv(tradovateCsv())
    fireEvent.click(screen.getByRole('tab', { name: /^Execution/ }))
    const ov = screen.getByTestId('exi-overview')
    expect(ov.textContent).toMatch(/Trades33/)
    expect(ov.textContent).toMatch(/Plans attached0 of 33/)
    expect(ov.textContent).toMatch(/Trades with valid R0 of 33/)
    expect(screen.getByTestId('exi-issue-no-plan').textContent).toMatch(/No plan attached — no R — 33 trades/)
    expect(screen.getByTestId('exi-issues').textContent).toMatch(/A losing trade is never listed as a plan issue on its own/)
    expect(screen.getByTestId('exi-unattached').textContent).toMatch(/Plans waiting for a trade \(1\)/)
    expect(screen.getByTestId('exi-patterns').textContent).toMatch(/building: under 20/)
    // open the ES long of 03-06 and attach the plan
    const row = screen.getAllByRole('button', { name: /^2026-03-06 09:35:00 ?, ?Long [0-9]+ ESM6/ })[0]
    fireEvent.click(row)
    const d = screen.getByTestId('exi-detail')
    expect(within(d).getByTestId('exi-noplan').textContent).toMatch(/Pre-trade plan saved .*\(10\.0 min before entry\): 3 ES, 8 ticks stop, \$300\.00 risk · Opening drive/)
    expect(within(d).getByTestId('exi-mgmt').textContent).toMatch(/Peak position3/)
    expect(within(d).getByTestId('exi-timeline').querySelectorAll('tbody tr')).toHaveLength(4)
    expect(d.textContent).toMatch(/How far the position went for or against you while open is not shown/)
    fireEvent.click(within(d).getByTestId('exi-attach'))
    rerender(<TradeReviewLab defaultOpen execution={{ ...st }} />)
    await waitFor(() => expect(screen.getByTestId('exi-r').textContent).toMatch(/gross R — .* realized ÷ \$300\.00 planned risk \(2 pt stop\)/))
    expect(screen.getByTestId('exi-r').textContent).toMatch(/After-fee R: not available — no approved per-contract fee rate/)
    expect(st.plans[0].link.tripKey).toMatch(/^Sim Eval A\|ESM6\|/)
    // detach (in-page confirmation), the plan is kept
    fireEvent.click(screen.getByRole('button', { name: 'Detach plan…' }))
    fireEvent.click(screen.getByRole('button', { name: 'Detach' }))
    expect(st.plans).toHaveLength(1)
    expect(st.plans[0].link).toBeNull()
  })

  it('a retrospective plan is labelled as such; a correction needs a reason and is kept in the plan history', async () => {
    const st = store([])
    const { rerender } = render(<TradeReviewLab defaultOpen execution={st} />)
    await importCsv(tradovateCsv())
    fireEvent.click(screen.getByRole('tab', { name: /^Execution/ }))
    fireEvent.click(screen.getAllByRole('button', { name: /, ?Short [0-9]+ GCM6 ?,/ })[0])
    const d = screen.getByTestId('exi-detail')
    fireEvent.click(within(d).getByText('Record a plan for this trade after the fact (retrospective)'))
    fireEvent.change(within(d).getByLabelText('Planned initial stop'), { target: { value: '1.5' } })
    fireEvent.change(within(d).getByLabelText('Intended contracts'), { target: { value: '1' } })
    fireEvent.click(within(d).getByRole('button', { name: 'Save retrospective plan' }))
    expect(st.plans[0]).toMatchObject({ method: 'retrospective', source: 'review', root: 'GC', direction: 'short', baseline: { riskCents: 15000 } })
    rerender(<TradeReviewLab defaultOpen execution={{ ...st }} />)
    await waitFor(() => expect(screen.getByTestId('exi-plan').textContent).toMatch(/^Retrospective plan/))
    expect(screen.getByTestId('exi-r').textContent).toMatch(/retrospective estimate \(plan recorded after the trade\)/)
    fireEvent.click(screen.getByText('Correct this plan (recorded, with a reason)'))
    fireEvent.change(screen.getByLabelText('Corrected contracts'), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save correction' }))
    expect(screen.getByRole('alert').textContent).toMatch(/Say why the plan is being corrected/)
    fireEvent.change(screen.getByLabelText('Reason for the correction'), { target: { value: 'two contracts were intended' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save correction' }))
    expect(st.plans[0].baseline.qty).toBe(2)
    expect(st.plans[0].audit.at(-1)).toMatchObject({ kind: 'corrected', reason: 'two contracts were intended' })
  })
})

describe('typed numbers are never re-read (SC-R1.8, SC-031)', () => {
  const openRetro = async (st) => {
    render(<TradeReviewLab defaultOpen execution={st} />)
    await importCsv(tradovateCsv())
    fireEvent.click(screen.getByRole('tab', { name: /^Execution/ }))
    fireEvent.click(screen.getAllByRole('button', { name: /, ?Short [0-9]+ GCM6 ?,/ })[0])
    const d = screen.getByTestId('exi-detail')
    fireEvent.click(within(d).getByText('Record a plan for this trade after the fact (retrospective)'))
    return d
  }
  it('retrospective plan: 8.4 ticks, 1,000 points and 1e1 contracts are refused and nothing is stored', async () => {
    const st = store([])
    const d = await openRetro(st)
    const set = (label, v) => fireEvent.change(within(d).getByLabelText(label), { target: { value: v } })
    const save = () => fireEvent.click(within(d).getByRole('button', { name: 'Save retrospective plan' }))
    set('Stop in', 'ticks'); set('Planned initial stop', '8.4'); set('Intended contracts', '1'); save()
    expect(within(d).getByRole('alert').textContent).toMatch(/whole number of ticks/)
    set('Stop in', 'points'); set('Planned initial stop', '1,000'); save()
    expect(within(d).getByRole('alert').textContent).toMatch(/could mean 1000 or 1\.000/)
    set('Planned initial stop', '1,5'); set('Intended contracts', '1e1'); save()
    expect(within(d).getByRole('alert').textContent).toMatch(/contracts/)
    expect(st.plans).toEqual([])
    set('Intended contracts', '1'); save() // a decimal comma that can only be a decimal
    expect(st.plans[0].baseline).toMatchObject({ riskCents: 15000, qty: 1 })
  })
  it('correction: 8.4 ticks, an ambiguous stop and 2.5 contracts are refused; the plan is unchanged', async () => {
    const st = store([])
    const d = await openRetro(st)
    fireEvent.change(within(d).getByLabelText('Stop in'), { target: { value: 'ticks' } })
    fireEvent.change(within(d).getByLabelText('Planned initial stop'), { target: { value: '15' } })
    fireEvent.change(within(d).getByLabelText('Intended contracts'), { target: { value: '1' } })
    fireEvent.click(within(d).getByRole('button', { name: 'Save retrospective plan' }))
    cleanup()
    render(<TradeReviewLab defaultOpen execution={{ ...st }} />)
    await importCsv(tradovateCsv())
    fireEvent.click(screen.getByRole('tab', { name: /^Execution/ }))
    fireEvent.click(screen.getAllByRole('button', { name: /, ?Short [0-9]+ GCM6 ?,/ })[0])
    await waitFor(() => screen.getByTestId('exi-plan'))
    fireEvent.click(screen.getByText('Correct this plan (recorded, with a reason)'))
    fireEvent.change(screen.getByLabelText('Reason for the correction'), { target: { value: 'mistyped' } })
    const before = JSON.stringify(st.plans)
    const tryIt = (stop, qty) => {
      fireEvent.change(screen.getByLabelText('Corrected stop (ticks)'), { target: { value: stop } })
      fireEvent.change(screen.getByLabelText('Corrected contracts'), { target: { value: qty } })
      fireEvent.click(screen.getByRole('button', { name: 'Save correction' }))
      expect(screen.getByRole('alert').textContent.length).toBeGreaterThan(0)
      expect(JSON.stringify(st.plans)).toBe(before)
    }
    tryIt('8.4', '1'); tryIt('1,000', '1'); tryIt('', '1'); tryIt('15', '2.5')
  })
  it('a Session Check plan: an entry of 6,000 is refused with both readings (it was saved as 6)', () => {
    const savePlan = vi.fn(() => ({ ok: true, plan: { capturedAt: ES_ENTRY, baseline: { riskCents: 2000 } } }))
    render(<StopRisk root="MES" stop="16" qty="1" unit="ticks" onChange={() => {}} savePlan={savePlan} />)
    fireEvent.click(screen.getByTestId('sc-plan-dir-long'))
    const set = (t, v) => fireEvent.change(screen.getByTestId(t), { target: { value: v } })
    const save = () => fireEvent.click(screen.getByTestId('sc-plan-save'))
    set('sc-plan-entry', '6,000'); save()
    expect(screen.getByTestId('sc-plan-msg').textContent).toMatch(/could mean 6000 or 6\.000/)
    set('sc-plan-entry', '0x10'); save()
    expect(savePlan).not.toHaveBeenCalled()
    set('sc-plan-entry', '6,000.25'); save()
    expect(screen.getByTestId('sc-plan-msg').textContent).toMatch(/without the thousands comma: 6000\.25/)
    set('sc-plan-entry', '6000.25'); set('sc-plan-target', '25,000'); save()
    expect(savePlan).not.toHaveBeenCalled()
    set('sc-plan-target', '6010,5'); save()
    expect(savePlan.mock.calls[0][0]).toMatchObject({ entry: { price: 6000.25 }, target: 6010.5 })
  })
})

describe('Session Check › Risk & size › Save this as a trade plan', () => {
  it('saves the plan typed above (no default stop), with direction, entry, target, setup and the scaling rule', () => {
    const savePlan = vi.fn(() => ({ ok: true, plan: { capturedAt: Date.parse('2026-03-06T14:25:00Z'), baseline: { riskCents: 2000 } } }))
    render(<StopRisk root="MES" stop="16" qty="1" unit="ticks" budget="25" onChange={() => {}} savePlan={savePlan} />)
    const box = screen.getByTestId('sc-saveplan')
    expect(within(box).getByTestId('sc-plan-save').disabled).toBe(true) // no direction yet
    fireEvent.click(within(box).getByTestId('sc-plan-dir-short'))
    fireEvent.change(within(box).getByTestId('sc-plan-entry'), { target: { value: '5801.25' } })
    fireEvent.change(within(box).getByTestId('sc-plan-target'), { target: { value: '5795' } })
    fireEvent.change(within(box).getByTestId('sc-plan-setup'), { target: { value: 'Failed breakout' } })
    fireEvent.change(within(box).getByTestId('sc-plan-scaling'), { target: { value: 'not-allowed' } })
    fireEvent.click(within(box).getByTestId('sc-plan-save'))
    expect(savePlan).toHaveBeenCalledWith({ root: 'MES', direction: 'short', qty: 1, stop: { mode: 'ticks', value: 16 }, entry: { price: 5801.25 }, target: 5795, setup: 'Failed breakout', scaling: 'not-allowed', budgetCents: 2500 })
    expect(within(box).getByTestId('sc-plan-msg').textContent).toMatch(/Saved as a pre-trade plan at .*: short 1 MES, \$20\.00 planned risk\. After you import the trade, attach this plan to it in Review › Execution\./)
  })
  it('without a valid stop and contracts there is nothing to save', () => {
    render(<StopRisk root="ES" stop="" qty="" onChange={() => {}} savePlan={vi.fn()} />)
    fireEvent.click(screen.getByTestId('sc-plan-dir-long'))
    expect(screen.getByTestId('sc-plan-save').disabled).toBe(true)
  })
})

describe('no plan leaves the device', () => {
  it('no Execution module imports Firebase, the Journal writer or the network', () => {
    const dir = path.resolve('src/execution')
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js') && !x.endsWith('.test.js'))) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8')
      expect(src).not.toMatch(/firebase|journal\/firestore|fetch\(|XMLHttpRequest/)
    }
    const ui = fs.readFileSync(path.resolve('src/ui/review/ExecutionSection.jsx'), 'utf8')
    expect(ui).not.toMatch(/firebase|journal\/firestore|fetch\(/)
  })
})
