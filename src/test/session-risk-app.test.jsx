// SESSION MANAGEMENT & RISK INTELLIGENCE V1 in the real App (SYNTHETIC data): the command center at the top of Session
// Check, the session plan, the end-of-session declaration (explicit confirmation, CSV prefill labelled, discrepancies),
// Journal → Sessions, and Insights → Risk intelligence. The store is an in-memory double with the REAL document builders
// and stale-revision rule; the clock is faked. The key guarantee: a declaration never changes the live Session Check
// counts or the loss-limit check (review decision 2026-10-27, rule 7).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act, waitFor } from '@testing-library/react'
import { goJournal, goInsights } from './nav.js'

const live = { journal: [], jsink: null, sessions: {}, ssink: null, writes: [] }
const pushS = () => live.ssink && live.ssink(JSON.parse(JSON.stringify(live.sessions)))
vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { live.jsink = onData; onData([...live.journal]); return () => { live.jsink = null } },
  logTrade: async () => {}, recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {}, addCsvTrips: async () => [],
  addManualTrade: async () => {}, updateManualTrade: async () => {},
}))
vi.mock('../session/sessionStore.js', async () => {
  const { newSessionDoc, planPatch, confirmPatch, reopenPatch, revisionOf } = await import('../session/sessionDoc.js')
  const write = (uid, date, build, expected) => {
    const stored = live.sessions[date] || null
    if (expected !== undefined && revisionOf(stored) !== expected) return Promise.reject(Object.assign(new Error('stale'), { code: 'stale-session', latest: stored }))
    const patch = build(stored)
    live.sessions = { ...live.sessions, [date]: { ...(stored || newSessionDoc(date)), ...patch, id: date } }
    live.writes.push({ uid, date, patch })
    pushS()
    return Promise.resolve()
  }
  return {
    subscribeSessions: (uid, onData) => { live.ssink = onData; onData(JSON.parse(JSON.stringify(live.sessions))); return () => { live.ssink = null } },
    saveSessionPlan: (uid, date, plan) => write(uid, date, () => planPatch(plan)),
    confirmSession: (uid, date, { value, csvEvidence = null, journal = null, discrepancies = [] }, rev) => write(uid, date, (s) => confirmPatch({ value, revision: revisionOf(s) + 1, csvEvidence, journal, discrepancies }), rev),
    reopenSession: (uid, date, rev) => write(uid, date, (s) => reopenPatch(s), rev),
  }
})
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
  fetchAccountFills: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
}))

const { default: App } = await import('../App.jsx')
const { setLabDayCounts } = await import('../ui/review/labBridge.js')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }
const TODAY = '2026-10-14'
const manual = (id, date, time, pnl, r, over = {}) => ({ id, source: 'manual-entry', manualVersion: 1, tradeDate: date, ts: `${date}T${time}:00Z`, instrument: 'MES', instrumentRoot: 'MES', direction: 'long', outcomeRecorded: true, outcome: { pnl, resultR: r, pnlBasis: 'net', ruleAdherence: true }, manual: { riskUsd: 20, fees: 1.24, entryTs: `${date}T${time}:00Z`, exitTs: `${date}T${time}:00Z` }, ...over })

beforeEach(() => {
  live.journal = []; live.sessions = {}; live.writes = []
  Element.prototype.scrollIntoView = vi.fn()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-10-14T14:30:00Z')) // Wed 10:30 EDT, trade date 2026-10-14
})
afterEach(() => { cleanup(); setLabDayCounts(null); vi.useRealTimers(); vi.restoreAllMocks() })
vi.setConfig({ testTimeout: 30000 })

const sc = () => document.getElementById('view-panel-check')
const cc = () => document.getElementById('sc-command')
const decl = () => document.getElementById('sc-declare')
const go = (name) => fireEvent.click(screen.getAllByRole('tab').find((t) => new RegExp(`^\\W*${name}`).test(t.textContent.trim())))
const gateState = (label) => within(sc().querySelector('.gate-list')).getByText(label).closest('.gate').className
async function settle() { await act(async () => { await Promise.resolve(); await Promise.resolve() }) }

describe('Session Check: command center + declaration', () => {
  it('the command center shows the check\'s own counts (missing, never 0) and saves a session plan', async () => {
    render(<App auth={auth} />)
    await settle()
    go('Session Check')
    expect(within(cc()).getByText('Counts not entered')).toBeTruthy()
    expect([...cc().querySelectorAll('.cc-meter__v')].map((x) => x.textContent)).toEqual(['not entered', 'not entered'])
    expect(cc().querySelector('.cc__src').textContent).toBe('Counts: not entered.')
    expect(within(cc()).getByText(/No balance yet/)).toBeTruthy()
    fireEvent.click(within(cc()).getByRole('button', { name: 'Prepare the session' }))
    fireEvent.change(within(cc()).getByLabelText('Plan for this session'), { target: { value: 'Two setups only; stop after 2 losses.' } })
    fireEvent.change(within(cc()).getByLabelText('Instrument'), { target: { value: 'MES' } })
    fireEvent.change(within(cc()).getByLabelText('Balance for the slice (optional)'), { target: { value: '50,000' } })
    fireEvent.click(within(cc()).getByRole('button', { name: 'Save plan' }))
    await settle()
    expect(live.sessions[TODAY].plan).toEqual({ note: 'Two setups only; stop after 2 losses.', instrument: 'MES', balanceCents: 5000000 })
    await waitFor(() => expect(within(cc()).getByText('Two setups only; stop after 2 losses.')).toBeTruthy())
    // the plan's balance gives the illustrative 1% slice and the DERIVED budget (2 × slice)
    expect(within(cc()).getByText('Risk slice per trade').nextSibling.textContent).toMatch(/^\$500\.00/)
    expect(within(cc()).getByText('Derived loss budget').nextSibling.textContent).toMatch(/^\$1,000\.00.*derived/)
  })

  it('declaring the session needs the explicit confirmation, stores it, flags the Journal gap — and NEVER changes the live counts or the loss-limit check', async () => {
    live.journal = [manual('a', TODAY, '14:05', -20, -1)]
    render(<App auth={auth} />)
    await settle()
    go('Session Check')
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
    fireEvent.click(within(decl()).getByRole('button', { name: 'Declare this session' }))
    const f = within(decl()).getByRole('form')
    fireEvent.change(within(f).getByLabelText(/^Trades you took/), { target: { value: '2' } })
    fireEvent.change(within(f).getByLabelText(/^Losing trades/), { target: { value: '1' } })
    fireEvent.click(within(f).getByRole('button', { name: 'Confirm session complete' }))
    // not ticked: refused, summary focused, nothing written
    const summary = f.querySelector('.mt-summary')
    expect(summary.textContent).toMatch(/Confirmation/)
    // the summary takes focus on the next tick (a real timer: Date is frozen here, which waitFor cannot poll against)
    await act(() => new Promise((r) => setTimeout(r, 30)))
    expect(document.activeElement).toBe(summary)
    expect(live.writes).toHaveLength(0)
    fireEvent.click(within(f).getByLabelText(/These are all my trades/))
    // the live comparison already names the gap before saving
    expect(within(f).getByText(/1 of your 2 declared trades is not in the Journal/)).toBeTruthy()
    fireEvent.click(within(f).getByRole('button', { name: 'Confirm session complete' }))
    await settle()
    const s = live.sessions[TODAY]
    expect(s.declaration).toMatchObject({ status: 'complete', trades: 2, losses: 1, basis: 'manual', revision: 1 })
    expect(s.journalAtConfirm).toMatchObject({ records: 1, losses: 1, user: 1 })
    // the live Session Check counts are not entered: flagged (never filled in from the declaration)
    expect(s.discrepancies).toBe('live-counts:unverified,journal-trades:missing')
    await waitFor(() => expect(within(cc()).getByTestId('cc-live-gap').textContent).toMatch(/Session Check counts were not entered/))
    await waitFor(() => expect(within(decl()).getAllByText('Declared — needs attention').length).toBeGreaterThan(0))
    // rule 7: the live Session Check counts and the loss-limit check are untouched by the declaration
    expect(within(cc()).getByText('Counts not entered')).toBeTruthy()
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
    expect(within(cc()).getByText(/Session declaration:/).textContent).toMatch(/Declared/)
  })

  it('a clean CSV day prefills the count, gross and (V1.8) the losers before fees, labelled; an uncertain day prefills nothing', async () => {
    render(<App auth={auth} />)
    await settle()
    // after the Lab mounted (it publishes this device's own day counts): a SYNTHETIC CSV day
    act(() => setLabDayCounts({ [TODAY]: { trades: 3, losersGross: 1, provisional: 0, accounts: 1, grossCents: 12550, winnersGross: 2, feesEntered: 1 } }))
    go('Session Check')
    fireEvent.click(within(decl()).getByRole('button', { name: 'Declare this session' }))
    const f = within(decl()).getByRole('form')
    expect(within(f).getByLabelText(/^Trades you took/).value).toBe('3')
    expect(within(f).getByLabelText(/^Gross P&L/).value).toBe('125.50')
    expect(within(f).getByLabelText(/^Losing trades/).value).toBe('1')
    expect(within(f).getAllByText('from CSV')).toHaveLength(2)
    expect(within(f).getByText('from CSV · before fees')).toBeTruthy()
    expect(within(f).getByText(/Prefilled from your Performance CSV: trade count, gross P&L, losing trades/)).toBeTruthy()
    // the CSV is never a confirmation: refused without the tick, and a before-fees count is not the after-commission one
    fireEvent.click(within(f).getByLabelText(/These are all my trades/))
    fireEvent.click(within(f).getByRole('button', { name: 'Confirm session complete' }))
    expect(live.writes).toHaveLength(0)
    expect(within(f).getAllByText(/The CSV proves at least 1 before fees\. Confirm 1 is your count after commission/).length).toBeGreaterThan(0) // the summary and the field
    fireEvent.click(within(f).getByLabelText(/These are all my trades/)) // untick: the tick alone is still required
    fireEvent.click(within(f).getByRole('button', { name: '1 is my count after commission' }))
    fireEvent.click(within(f).getByRole('button', { name: 'Confirm session complete' }))
    expect(live.writes).toHaveLength(0)
    fireEvent.click(within(f).getByLabelText(/These are all my trades/))
    fireEvent.click(within(f).getByRole('button', { name: 'Confirm session complete' }))
    await settle()
    expect(live.sessions[TODAY].declaration).toMatchObject({ basis: 'csv-prefill', fromCsv: ['trades', 'gross'], losses: 1, grossCents: 12550, netCents: null })
    expect(live.sessions[TODAY].csvEvidence).toMatchObject({ trades: 3, losersMin: 1, grossCents: 12550 })
    cleanup()
    live.sessions = {}
    render(<App auth={auth} />)
    await settle()
    act(() => setLabDayCounts({ [TODAY]: { trades: 3, losersGross: 1, provisional: 1, accounts: 1 } }))
    go('Session Check')
    fireEvent.click(within(decl()).getByRole('button', { name: 'Declare this session' }))
    const g = within(decl()).getByRole('form')
    expect(within(g).getByLabelText(/^Trades you took/).value).toBe('')
    expect(within(g).getByText(/Nothing prefilled: the CSV still holds provisional round trips/)).toBeTruthy()
  })

  it('a declaration changed elsewhere is not overwritten (stale revision)', async () => {
    render(<App auth={auth} />)
    await settle()
    go('Session Check')
    fireEvent.click(within(decl()).getByRole('button', { name: 'Declare this session' }))
    // another device confirms meanwhile
    const { declarationRecord, validateDeclaration, emptyDeclarationForm } = await import('../session/declaration.js')
    live.sessions = { [TODAY]: { tradeDate: TODAY, declaration: declarationRecord(validateDeclaration({ ...emptyDeclarationForm(), trades: '1', losses: '0', confirmAll: true }).value, 1) } }
    const f = within(decl()).getByRole('form')
    fireEvent.change(within(f).getByLabelText(/^Trades you took/), { target: { value: '0' } })
    fireEvent.change(within(f).getByLabelText(/^Losing trades/), { target: { value: '0' } })
    fireEvent.click(within(f).getByLabelText(/These are all my trades/))
    fireEvent.click(within(f).getByRole('button', { name: 'Confirm session complete' }))
    await settle()
    expect(live.sessions[TODAY].declaration.trades).toBe(1)
    expect(within(decl()).getAllByText(/changed on another tab or device/).length).toBeGreaterThan(0)
  })
})

describe('Journal → Sessions and Insights → Risk intelligence', () => {
  it('lists each trade date with its status; shows one day\'s trades; declares a past session in place', async () => {
    live.journal = [manual('a', '2026-10-13', '14:05', -20, -1), manual('b', '2026-10-13', '15:05', 30, 1.5), manual('c', '2026-10-12', '14:00', 10, 0.5)]
    const { declarationRecord, validateDeclaration, emptyDeclarationForm } = await import('../session/declaration.js')
    live.sessions = { '2026-10-12': { tradeDate: '2026-10-12', declaration: declarationRecord(validateDeclaration({ ...emptyDeclarationForm(), trades: '1', losses: '0', confirmAll: true }).value, 1) } }
    render(<App auth={auth} />)
    await settle()
    goJournal('entries')
    const js = document.querySelector('.jr-sessions')
    expect(within(js).getByText('2 trade dates · 1 not declared')).toBeTruthy()
    const rows = js.querySelectorAll('.jr-srow')
    expect(rows[0].className).toMatch(/not-declared/)
    expect(rows[1].className).toMatch(/jr-srow--complete/)
    fireEvent.click(within(rows[0]).getByRole('button', { name: "Show only this date's trades" }))
    expect(document.querySelectorAll('.journal-panel li.jr')).toHaveLength(2)
    fireEvent.click(within(rows[0]).getByRole('button', { name: 'Declare' }))
    fireEvent.click(within(rows[0]).getByRole('button', { name: 'Declare this session' }))
    const f = within(rows[0]).getByRole('form')
    fireEvent.change(within(f).getByLabelText(/^Trades you took/), { target: { value: '2' } })
    fireEvent.change(within(f).getByLabelText(/^Losing trades/), { target: { value: '1' } })
    fireEvent.change(within(f).getByLabelText(/^Net P&L/), { target: { value: '7.50' } })
    fireEvent.click(within(f).getByLabelText(/These are all my trades/))
    fireEvent.click(within(f).getByRole('button', { name: 'Confirm session complete' }))
    await settle()
    expect(live.sessions['2026-10-13'].declaration).toMatchObject({ trades: 2, losses: 1, netCents: 750 })
    // the Journal's net is $10.00: a money conflict is stored and shown
    expect(live.sessions['2026-10-13'].discrepancies).toBe('journal-net:conflict')
    await waitFor(() => expect(document.querySelector('.jr-sessions').textContent).toMatch(/1 conflict/))
  })

  it('Insights shows Risk intelligence from the declarations and the Journal', async () => {
    live.journal = [manual('a', '2026-10-13', '14:05', -20, -1), manual('b', '2026-10-13', '15:05', -26, -1.3)]
    const { declarationRecord, validateDeclaration, emptyDeclarationForm } = await import('../session/declaration.js')
    live.sessions = { '2026-10-13': { tradeDate: '2026-10-13', declaration: declarationRecord(validateDeclaration({ ...emptyDeclarationForm(), trades: '4', losses: '3', confirmAll: true }).value, 1) } }
    render(<App auth={auth} />)
    await settle()
    goInsights('discipline')
    const rk = document.querySelector('.rk-panel')
    expect(within(rk).getByRole('heading', { name: 'Risk intelligence' })).toBeTruthy()
    const stat = (label) => within(rk).getByText(label).closest('.pf-stat')
    expect(stat('Declared complete').textContent).toMatch(/1 of 1/)
    expect(stat('Over the trade limit').textContent).toMatch(/^Over the trade limit1/)
    expect(stat('Over the loss limit').textContent).toMatch(/^Over the loss limit1/)
    expect(stat('Losses beyond the plan').textContent).toMatch(/−1\.1R|-1\.30R|−1\.30R/)
    expect(within(rk).getByTestId('rk-mix').textContent).toMatch(/2 manual trades/)
  })
})
