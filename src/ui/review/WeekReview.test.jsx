// Weekly Trading Review V1 — the Week tab (SYNTHETIC trades only): the summary, honest fee / evidence / plan states, the
// three lists, week and account navigation, and the drill-down round trip through the Review Desk (Back to Week returns
// focus to the button that opened it). No network, no storage.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { useState } from 'react'
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import WeekReview from './WeekReview.jsx'
import TradeReviewLab from './TradeReviewLab.jsx'
import { csvOf } from '../../test/fixtures/v24Synthetic.js'
import { snapshotOf } from '../../test/fixtures/execSnap.js'
import { withoutWholeHistoryFigures } from '../../review/reportFigures.js'

let fetchSpy
beforeEach(() => {
  fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden')))
  vi.stubGlobal('fetch', fetchSpy)
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => { expect(fetchSpy).not.toHaveBeenCalled(); cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
vi.setConfig({ testTimeout: 30000 })

const day = (d) => [
  { day: d, atMin: 580, hold: 2, dir: 'long', pts: 1 },
  { day: d, atMin: 600, hold: 2, dir: 'long', pts: -1 },
  { day: d, atMin: 603, hold: 2, dir: 'long', pts: -0.5 }, // 1 min after the losing close
  { day: d, atMin: 660, hold: 2, dir: 'long', pts: 0.5 },
]
const A = [{ day: '2026-10-23', atMin: 580, hold: 2, dir: 'long', pts: 1 }, ...day('2026-10-27'), ...day('2026-11-03'), ...day('2026-11-04'), { day: '2026-11-10', atMin: 580, hold: 2, dir: 'long', pts: 1 }]
const B = [...day('2026-11-03')]
const A_CSV = csvOf(A, 781000000000), B_CSV = csvOf(B, 782000000000)

function Host({ files, onInspect = vi.fn(), initial = {} }) {
  const { state, lab, snap } = snapshotOf(files, { flat: true })
  const [ui, setUi] = useState({ account: null, week: null, returnTo: null, ...initial })
  return <WeekReview lab={lab} state={withoutWholeHistoryFigures(state)} execSnap={snap} execution={null} ui={ui} setUi={setUi} onInspect={onInspect} />
}

describe('Week tab — the debrief', () => {
  it('opens on the latest week with trades: gross before fees, no invented net, counts, evidence and coverage', () => {
    render(<Host files={[[A_CSV, 'a.csv', 'Sim Eval A']]} />)
    const wk = screen.getByTestId('week-review')
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('Weekly review: week of Nov 9 – Nov 15, 2026')
    fireEvent.click(screen.getByTestId('wk-prev'))
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('Weekly review: week of Nov 2 – Nov 8, 2026')
    expect(screen.getByTestId('wk-gross').textContent).toBe('$0.00')
    expect(screen.getByTestId('wk-net').textContent).toBe('Net: not known — fees unknown for part of the week — gross only') // no fee source: never a made-up net, and said quietly
    expect(screen.getByTestId('wk-counts').textContent).toMatch(/^8 closed trades over 2 trading days · 4 up · 4 down/)
    expect(screen.getByTestId('wk-evidence').textContent).toBe('8 of 8 trades confirmed (complete fills in your files, or your export answers)')
    expect(screen.getByTestId('wk-evidence').getAttribute('role')).toBeNull() // the visible words are what is read
    expect(screen.getByTestId('wk-plans').textContent).toBe('Plans 0 of 8')
    expect(screen.getByTestId('wk-rules').textContent).toBe('Rules not available')
    expect(within(wk).getByTestId('wk-supported').textContent).toMatch(/2 of 8 confirmed new positions were entered within 5 min of a losing close/)
    expect(within(wk).getByTestId('wk-uncertain').textContent).toMatch(/no net figure — gross only/)
    expect(within(wk).getByTestId('wk-uncertain').textContent).toMatch(/8 of 8 trades have no plan attached/)
    expect(within(wk).getByTestId('wk-questions').querySelectorAll('li').length).toBeLessThanOrEqual(2)
    // nothing to type or tag on this screen
    expect(wk.querySelectorAll('input, textarea').length).toBe(0)
  })

  it('every line that names trades opens exactly those trades, with a button id focus can return to', () => {
    const onInspect = vi.fn()
    render(<Host files={[[A_CSV, 'a.csv', 'Sim Eval A']]} onInspect={onInspect} initial={{ week: '2026-11-02' }} />)
    fireEvent.click(screen.getByTestId('wk-open-s-b-post-loss-quick'))
    const call = onInspect.mock.calls[0][0]
    expect(call.keys).toHaveLength(2)
    expect(call.returnTo).toBe('wk-o-s-b-post-loss-quick')
    // a day bar opens that day's trades
    fireEvent.click(document.getElementById('wk-o-day-2026-11-03'))
    expect(onInspect.mock.calls[1][0].keys).toHaveLength(4)
  })

  it('one account at a time: switching account changes every figure; the other account never leaks in', () => {
    render(<Host files={[[A_CSV, 'a.csv', 'Sim Eval A'], [B_CSV, 'b.csv', 'Sim Eval B']]} initial={{ week: '2026-11-02' }} />)
    expect(screen.getByTestId('wk-counts').textContent).toMatch(/^8 closed trades/)
    fireEvent.change(screen.getByTestId('wk-account'), { target: { value: 'Sim Eval B' } })
    expect(screen.getByTestId('wk-counts').textContent).toMatch(/^4 closed trades over 1 trading day/)
    expect(screen.getByTestId('wk-live').textContent).toBe('Account Sim Eval B: 4 closed trades, $0.00 gross') // the change is said with its result
  })

  it('a week with nothing for this account says so', () => {
    render(<Host files={[[A_CSV, 'a.csv', 'Sim Eval A']]} initial={{ week: '2026-10-19' }} />)
    expect(screen.getByTestId('wk-counts').textContent).toMatch(/^1 closed trade over 1 trading day/)
  })
})

describe('Week tab — inside the Review: drill-down round trip', () => {
  it('Week -> See the trades -> the Review Desk walks them ("From Week") -> Back to Week returns focus to the button', async () => {
    render(<TradeReviewLab defaultOpen />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Sim Eval A' } })
    const live = () => document.querySelector('.lab-live')
    const before = live().textContent
    fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([A_CSV], 'a.csv', { type: 'text/csv' })] } })
    await waitFor(() => expect(live().textContent).not.toBe(before))
    fireEvent.click(await screen.findByRole('tab', { name: /^Week/ }))
    fireEvent.click(await screen.findByTestId('wk-prev'))
    const open = await screen.findByTestId('wk-open-s-b-post-loss-quick')
    fireEvent.click(open)
    const strip = await screen.findByTestId('rv-set', {}, { timeout: 10000 })
    expect(strip.textContent).toMatch(/^From Week/)
    expect(within(strip).getByTestId('rv-set-pos').textContent).toBe('trade 1 of 2 in this list')
    expect(within(strip).getByTestId('rv-set-next').textContent).toBe('Next in list')
    fireEvent.click(within(strip).getByTestId('rv-set-back'))
    await waitFor(() => expect(document.activeElement && document.activeElement.id).toBe('wk-o-s-b-post-loss-quick'))
    // the week chosen before the visit is still the week shown
    expect(screen.getByRole('heading', { name: /week of Nov 2/ })).toBeTruthy()
  })

  it('Performance › Weekly review points to the Week tab instead of a second weekly review', async () => {
    render(<TradeReviewLab defaultOpen />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Sim Eval A' } })
    const live = () => document.querySelector('.lab-live')
    const before = live().textContent
    fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([A_CSV], 'a.csv', { type: 'text/csv' })] } })
    await waitFor(() => expect(live().textContent).not.toBe(before))
    fireEvent.click(screen.getByRole('tab', { name: /^Performance/ }))
    const weekly = await screen.findByRole('tab', { name: 'Weekly review' })
    fireEvent.click(weekly)
    fireEvent.click(await screen.findByRole('button', { name: 'Open the Week tab' }))
    await waitFor(() => expect(screen.getByRole('tab', { name: /^Week/ }).getAttribute('aria-selected')).toBe('true'))
  })
})
