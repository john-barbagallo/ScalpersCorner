// S6 Session Check automation (2026-10-21), in the real App: Start session, one-tap counts, the completed-session review
// from the CSV, and the labelled manual balance. (The A/B/C window list and the one-evening confirmation were retired by
// window policy SW-3 — see session-window-sw3-app.test.jsx.) The gates are
// unchanged (engine untouched): these tests pin that they still decide, and that nothing is assumed or carried over.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act } from '@testing-library/react'

const broker = { mode: 'off' }
vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: async () => {}, recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {},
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
const { setLabDayCounts } = await import('../ui/review/labBridge.js')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-10-14T14:30:00Z')) // Wed 10:30 EDT, trade date 2026-10-14
  broker.mode = 'off'
})
afterEach(() => { cleanup(); setLabDayCounts(null); vi.useRealTimers(); vi.restoreAllMocks() })

const sc = () => document.getElementById('view-panel-check')
const flow = () => sc().querySelector('.sflow')
const gateState = (label) => within(sc().querySelector('.gate-list')).getByText(label).closest('.gate').className
const btn = (name) => within(sc()).getByRole('button', { name })
const settle = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve() }) }
const tick = (iso) => act(() => { vi.setSystemTime(new Date(iso)); vi.advanceTimersByTime(20000) })
const START = 'Start session — no trades yet'
const LOSS = 'Last trade was a loss (+1 losing)'
async function open() {
  render(<App auth={auth} />)
  await settle()
  fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
}

describe('Pre-session: Start session', () => {
  it('one explicit tap records 0 / 0 for this trade date, labelled self-reported; before it, nothing is assumed', async () => {
    await open()
    expect(flow().querySelector('h3').textContent).toBe('Start trade date 2026-10-14')
    expect(flow().textContent).toMatch(/nothing is assumed/)
    expect(flow().textContent).not.toMatch(/0 of 3/)
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
    fireEvent.click(btn(START))
    expect(flow().textContent).toMatch(/0 of 3 trades · 0 of 2 losing/)
    expect(flow().textContent).toMatch(/self-reported by you — not broker verified · trade date 2026-10-14/)
    expect(flow().textContent).toMatch(/Limit reached after 3 more trades or 2 more losing trades\. A count, not permission to trade/)
    expect(gateState('Loss limit')).not.toMatch(/gate--incomplete|gate--fail/)
  })
})

describe('During the session', () => {
  it('one trade, then another, then a loss: remaining counts follow; the third trade reaches the limit and the check fails', async () => {
    await open()
    fireEvent.click(btn(START))
    fireEvent.click(btn('+1 trade taken'))
    expect(flow().textContent).toMatch(/Limit reached after 2 more trades or 2 more losing trades/)
    fireEvent.click(btn('+1 trade taken'))
    fireEvent.click(btn(LOSS))
    expect(flow().textContent).toMatch(/Limit reached after 1 more trade or 1 more losing trade/)
    fireEvent.click(btn('+1 trade taken'))
    expect(flow().textContent).toMatch(/3 of 3 trades reached — no more trades until the 18:00 ET roll/)
    expect(flow().textContent).not.toMatch(/Limit reached after/)
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
    expect(within(sc()).queryByRole('button', { name: '+1 trade taken' })).toBeNull()
  })

  it('two losing trades reach the limit', async () => {
    await open()
    fireEvent.click(btn(START))
    for (let i = 0; i < 2; i++) { fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn(LOSS)) }
    expect(flow().textContent).toMatch(/2 of 2 losing trades reached/)
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
  })

  it('broker disconnected: never a silent zero', async () => {
    await open()
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
    expect(flow().textContent).not.toMatch(/0 of 3/)
  })
})

describe('18:00 ET roll', () => {
  it('counts expire; the new trade date starts unknown; yesterday’s CSV is review only, never today’s count', async () => {
    await open()
    fireEvent.click(btn(START))
    fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn(LOSS)); fireEvent.click(btn('+1 trade taken'))
    tick('2026-10-14T22:00:30Z') // 18:00:30 ET -> trade date 2026-10-15
    act(() => { setLabDayCounts({ '2026-10-14': { trades: 2, losersGross: 1, provisional: 0, accounts: 1, breakEvenGross: 0, unproven: 2, feesEntered: 0 } }) })
    expect(flow().querySelector('h3').textContent).toBe('Start trade date 2026-10-15')
    expect(btn(START)).toBeTruthy() // yesterday's trades never block or fill today
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
    const a = sc().querySelector('.aftr')
    expect(a.textContent).toMatch(/Trade date 2026-10-14 · completed at the 18:00 ET roll/)
    expect(a.textContent).toMatch(/Recorded in this tab during that session: 2 trades, 1 losing \(self-reported\)\. Trade count matches/)
  })
})

describe('End-of-day CSV: completed-session review', () => {
  it('only what the CSV supports; fees, open positions, coverage and attempts named as not known; verdict unchanged', async () => {
    await open()
    fireEvent.click(btn(START))
    fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('+1 trade taken'))
    const before = [gateState('Loss limit'), sc().querySelector('.verdict__value').textContent]
    act(() => { setLabDayCounts({ '2026-10-14': { trades: 2, losersGross: 0, provisional: 1, accounts: 1, breakEvenGross: 1, unproven: 2, feesEntered: 0 } }) })
    const a = sc().querySelector('.aftr')
    expect(a.textContent).toMatch(/Session review · from your imported Performance CSV/)
    expect(a.textContent).toMatch(/Before feeswinners not known · 0 lost · 1 break-even \(once commission is charged at least 1 lost — a break-even or small winner can become a loss\)Gross P&Lnot knownFeesnot entered — net P&L and the losing count after commission are not known/)
    expect(a.textContent).toMatch(/Incomplete positions1 provisional round trip \(a position open at the end of the file\) — not counted/)
    expect(a.textContent).toMatch(/Export coverage2 of 2 not proven complete by the imported files \(the CSV has no time range\); answer the export-boundary questions in Review/)
    expect(a.textContent).toMatch(/Not in the CSV: trade attempts \(orders that did not fill\) and your broker.s or evaluation firm.s own trade-count rule/)
    expect(a.textContent).toMatch(/Not compared: the CSV has provisional round trips/)
    expect(a.textContent).toMatch(/adding trades to the Journal stays a separate step you confirm/)
    expect([gateState('Loss limit'), sc().querySelector('.verdict__value').textContent]).toEqual(before)
    expect(flow().textContent).toMatch(/2 of 3 trades · 0 of 2 losing/)
  })

  it('a day count without the S6 facts (older Lab data) says "not known", never 0', async () => {
    await open()
    act(() => { setLabDayCounts({ '2026-10-14': { trades: 1, losersGross: 0, provisional: 0, accounts: 1 } }) })
    const a = sc().querySelector('.aftr')
    expect(a.textContent).toMatch(/Feesnot knownIncomplete/)
    expect(a.textContent).toMatch(/Export coveragenot known — the CSV has no time range/)
  })
})

describe('Account balance (manual)', () => {
  it('labelled manual, not a live broker balance, with its entry time; expired after the roll', async () => {
    await open()
    fireEvent.change(within(sc()).getByLabelText('Account balance ($)'), { target: { value: '50000' } })
    expect(sc().textContent).toMatch(/Manual balance: \$50,000 · entered at 10:30 am ET · not broker verified · trade date 2026-10-14/)
    tick('2026-10-14T22:00:30Z')
    expect(sc().textContent).toMatch(/Balance expired — your entry for trade date 2026-10-14 expired at the 18:00 ET roll/)
  })
})
