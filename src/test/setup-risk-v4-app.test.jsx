// Setup-based Risk & size V4 in the real App (owner / PM 2026-11-18): the quick scalp path — contract → planned stop →
// contracts → dollar risk — comes first in Step 3; the 1.25 × ATR stop is shown only as a labelled volatility reference;
// the optional budget is typed, never a balance; Log trade, the limits, the checks and the declaration are untouched.
// SYNTHETIC figures only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act } from '@testing-library/react'
import { rate } from './ratingHelpers.js'

const logged = []
vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: async (uid, d) => { logged.push(d) },
  recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {},
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: false, reason: 'http-500' }),
  fetchAccountFills: async () => ({ connected: false, reason: 'http-500' }),
}))
vi.mock('../feed/useVixFeed.js', () => ({
  useVixFeed: () => ({ status: 'off', data: null, error: '', lastCheck: null, refresh: () => {} }),
  default: () => ({ status: 'off', data: null, error: '', lastCheck: null, refresh: () => {} }),
}))

const { default: App } = await import('../App.jsx')
const { makeTradeDoc } = await import('../journal/schema.js')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }

beforeEach(() => {
  logged.length = 0
  Element.prototype.scrollIntoView = vi.fn()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-10-14T14:30:00Z')) // Wed 10:30 EDT — the window is open
})
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); vi.useRealTimers(); vi.restoreAllMocks() })

const sc = () => document.getElementById('view-panel-check')
const size = () => document.getElementById('sc-size')
const settle = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve() }) }
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)) }) }
const stepBtn = (key) => screen.getByTestId(`sc-goto-${key}`)
const type = (label, value) => fireEvent.change(within(sc()).getByLabelText(label), { target: { value } })
const tid = (id) => screen.getByTestId(id)
const contract = () => within(sc()).getByTestId('sc-contract')
const pick = (root) => fireEvent.change(contract(), { target: { value: root } })
async function open() {
  render(<App auth={auth} />)
  await settle()
  fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
}
const toSize = async () => { fireEvent.click(stepBtn('size')); await flush() }
const plan = (stop, qty) => { fireEvent.change(tid('sc-risk-stop'), { target: { value: stop } }); if (qty != null) fireEvent.change(tid('sc-risk-qty'), { target: { value: qty } }) }
const others = () => Object.fromEntries(Object.keys(localStorage).filter((k) => !k.startsWith('tc-sc-risk-')).map((k) => [k, localStorage.getItem(k)]))

describe('V4 · the quick scalp path', () => {
  it('Step 3 opens on the trade plan: contract, then planned stop and contracts, BEFORE the volatility reference; nothing is defaulted', async () => {
    await open(); await toSize()
    const order = [contract(), tid('sc-stoprisk'), tid('sc-ref-h')]
    for (let i = 1; i < order.length; i++) expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(tid('sc-stoprisk').querySelector('h3').textContent).toBe('Trade plan · MES')
    expect(tid('sc-risk-stop').value).toBe('') // never a 2–4-point (or any) default
    expect(tid('sc-risk-qty').value).toBe('')
    expect(tid('sc-risk-budget').value).toBe('')
    expect(tid('sc-risk-unit-points').checked).toBe(true)
    expect(tid('sc-risk-out').textContent).toBe('Enter a planned stop to see its dollar risk.')
    expect(within(size()).getByLabelText('Planned stop (points)').getAttribute('inputmode')).toBe('decimal')
    expect(within(size()).getByLabelText('Number of contracts').getAttribute('inputmode')).toBe('numeric')
    expect(tid('sc-risk-costs').textContent).toMatch(/Commission, slippage and gaps can make the actual loss larger — a stop order is not guaranteed to fill at its price/)
  })
  it('ticks: MES 8 ticks × 2 = $20.00; switching to points keeps the same stop (2); ES 16 ticks × 2 = $400.00', async () => {
    await open(); await toSize()
    fireEvent.click(tid('sc-risk-unit-ticks'))
    expect(within(size()).getByLabelText('Planned stop (ticks)').getAttribute('inputmode')).toBe('numeric')
    plan('8', '2')
    expect(tid('sc-risk-out').textContent).toBe('2 points · 8 ticks × $1.25 = $10.00 per contract · × 2 = $20.00 at risk.')
    fireEvent.click(tid('sc-risk-unit-points'))
    expect(tid('sc-risk-stop').value).toBe('2')
    expect(tid('sc-risk-out').textContent).toBe('8 ticks × $1.25 = $10.00 per contract · × 2 = $20.00 at risk.')
    pick('ES'); fireEvent.click(tid('sc-risk-unit-ticks'))
    expect(tid('sc-risk-stop').value).toBe('8')
    plan('16')
    expect(tid('sc-risk-out').textContent).toMatch(/4 points · 16 ticks × \$12\.50 = \$200\.00 per contract · × 2 = \$400\.00 at risk/)
  })
  it('an off-grid stop is named once the trader leaves the field — never rounded for them', async () => {
    await open(); await toSize()
    fireEvent.click(tid('sc-risk-unit-ticks'))
    plan('2.5', '1')
    expect(tid('sc-risk-stop').getAttribute('aria-invalid')).toBeNull()
    fireEvent.blur(tid('sc-risk-stop'))
    expect(tid('sc-risk-stop').getAttribute('aria-invalid')).toBe('true')
    expect(size().querySelector('.mt-err').textContent).toMatch(/whole number of ticks/)
    expect(tid('sc-risk-out').textContent).toMatch(/No figure until the planned stop is corrected/)
  })
})

describe('V4 · the volatility reference stays the engine\'s, labelled, never the planned stop', () => {
  it('ATR 12, MES, $50,000: the size card still assumes the 15-pt reference (6 contracts); a 3-pt plan is flagged as different', async () => {
    await open()
    fireEvent.click(stepBtn('conditions'))
    type('Current ATR — 5-minute ATR(14), points', '12')
    expect(tid('sc-cond-stop').textContent).toMatch(/Volatility reference: 15 pts — 1\.25 × your 12-pt ATR\. The optional size suggestion \(Step 3\) assumes it; it is not your planned stop\./)
    await toSize()
    type('Account balance ($)', '50000')
    expect(tid('stop-basis').textContent).toMatch(/^Volatility reference \(not your planned stop\): 15 pts/)
    expect(size().querySelector('.size-card__num').textContent).toBe('6') // the engine, unchanged
    expect(screen.queryByTestId('sc-risk-ref-differs')).toBeNull() // nothing planned yet
    plan('3', '2')
    expect(tid('sc-risk-out').textContent).toMatch(/12 ticks × \$1\.25 = \$15\.00 per contract · × 2 = \$30\.00 at risk/)
    expect(tid('sc-risk-ref-differs').textContent).toBe('The optional size suggestion below assumes the 15-pt volatility reference, not your 3-pt planned stop — its contract count is not sized for your stop.')
    expect(size().querySelector('.size-card__num').textContent).toBe('6') // the plan never feeds the engine
    // the budget is never filled from the balance
    expect(tid('sc-risk-budget').value).toBe('')
    plan('15')
    expect(screen.queryByTestId('sc-risk-ref-differs')).toBeNull() // same stop: nothing to flag
  })
  it('NQ: a planned stop gives the dollar risk; still no size and no ATR reference', async () => {
    await open(); await toSize()
    pick('NQ')
    plan('3', '1')
    expect(tid('sc-risk-out').textContent).toMatch(/12 ticks × \$5\.00 = \$60\.00 per contract · × 1 = \$60\.00 at risk/)
    expect(screen.queryByTestId('sc-ref-h')).toBeNull()
    expect(screen.queryByTestId('sc-risk-ref-differs')).toBeNull()
    expect(tid('size-unsupported')).toBeTruthy()
  })
})

describe('V4 · the optional budget', () => {
  it('within, then over — said in dollars, nothing changed for the trader; explained as never a balance', async () => {
    await open(); await toSize()
    pick('ES')
    plan('4', '2') // $400
    const b = tid('sc-budget')
    expect(b.open).toBe(false)
    fireEvent.click(within(b).getByText('Risk budget (optional) · compare, and contracts within it'))
    fireEvent.change(tid('sc-risk-budget'), { target: { value: '500' } })
    expect(tid('sc-budget-out').textContent).toBe('Gross risk is within your $500.00 budget ($100.00 below it).')
    fireEvent.change(tid('sc-risk-budget'), { target: { value: '$100' } })
    expect(tid('sc-budget-out').textContent).toBe('Gross risk is over your $100.00 budget by $300.00. Nothing is changed for you.')
    expect(tid('sc-risk-stop').value).toBe('4') // never tightened to fit
    expect(tid('sc-risk-qty').value).toBe('2')
    expect(within(b).getByLabelText('Your risk budget for this trade ($)').getAttribute('aria-describedby')).toMatch(/budget-help/)
    expect(b.textContent).toMatch(/never read from an account balance — an evaluation's nominal balance is not money available to risk/)
    // review M1: clearing the field never collapses the panel around it
    fireEvent.change(tid('sc-risk-budget'), { target: { value: '' } })
    expect(b.open).toBe(true)
    fireEvent.change(tid('sc-risk-budget'), { target: { value: '-5' } })
    fireEvent.blur(tid('sc-risk-budget'))
    expect(tid('sc-risk-budget').getAttribute('aria-invalid')).toBe('true')
    expect(tid('sc-budget-out').textContent).toBe('Enter a budget to compare.')
    // an unreadable stop is cleared on a unit switch, never re-read as ticks
    plan('4.1'); fireEvent.click(tid('sc-risk-unit-ticks'))
    expect(tid('sc-risk-stop').value).toBe('')
  })
})

describe('V4 · reload, roll, and no silent changes', () => {
  it('contract, unit, stop, quantity and budget survive a reload of the trade date; the 18:00 ET roll clears them', async () => {
    await open(); await toSize()
    pick('MNQ'); fireEvent.click(tid('sc-risk-unit-ticks')); plan('40', '3')
    fireEvent.change(tid('sc-risk-budget'), { target: { value: '75' } })
    expect(tid('sc-budget-out').textContent).toBe('Gross risk is within your $75.00 budget ($15.00 below it).') // 40 × $0.50 × 3 = $60
    cleanup()
    await open(); await toSize()
    expect(contract().value).toBe('MNQ')
    expect(tid('sc-risk-unit-ticks').checked).toBe(true)
    expect(tid('sc-risk-stop').value).toBe('40')
    expect(tid('sc-risk-budget').value).toBe('75')
    expect(tid('sc-budget').open).toBe(true) // a saved budget opens its details
    expect(tid('sc-risk-out').textContent).toMatch(/\$60\.00 at risk/)
    cleanup()
    vi.setSystemTime(new Date('2026-10-14T22:01:00Z')) // 18:01 EDT: the next trade date
    await open(); await toSize()
    expect(tid('sc-risk-stop').value).toBe('')
    expect(tid('sc-risk-budget').value).toBe('')
    expect(tid('sc-risk-unit-points').checked).toBe(true)
  })
  it('the trade plan writes only its own device record: entries, counts, limits, declaration state and the verdict are untouched', async () => {
    await open()
    rate(sc(), 'Focus', '7'); rate(sc(), 'Stress', '3'); rate(sc(), 'Sleep', '7')
    fireEvent.click(stepBtn('discipline'))
    fireEvent.click(within(sc()).getByRole('button', { name: 'Start session — no trades yet' }))
    fireEvent.click(within(sc()).getByRole('button', { name: '+1 trade taken' }))
    await flush()
    const before = others()
    const verdict = sc().querySelector('.verdict__value').textContent
    const strip = tid('sc-strip').textContent
    await toSize()
    pick('GC'); fireEvent.click(tid('sc-risk-unit-ticks')); plan('20', '1')
    fireEvent.change(tid('sc-risk-budget'), { target: { value: '50' } })
    await flush()
    expect(others()).toEqual(before)
    expect(sc().querySelector('.verdict__value').textContent).toBe(verdict)
    expect(tid('sc-strip').textContent).toBe(strip)
    expect(Object.keys(localStorage).filter((k) => k.startsWith('tc-sc-risk-'))).toHaveLength(1)
  })
  it('Log trade is unchanged: it records the engine\'s size and reference stop, never the planned stop or the budget', async () => {
    await open()
    fireEvent.click(stepBtn('conditions'))
    type('Current ATR — 5-minute ATR(14), points', '12')
    await toSize()
    type('Account balance ($)', '50000')
    fireEvent.click(tid('sc-risk-unit-ticks')); plan('12', '2')
    fireEvent.change(tid('sc-risk-budget'), { target: { value: '40' } })
    fireEvent.click(within(sc()).getByRole('button', { name: 'Log trade' }))
    await settle()
    expect(logged).toHaveLength(1)
    const doc = makeTradeDoc(logged[0])
    expect(doc.sizeSuggestion).toMatchObject({ stopPts: 15, contracts: 6 })
    const text = JSON.stringify(logged[0])
    expect(text).not.toMatch(/budget|"unit"|plannedStop/)
  })
})
