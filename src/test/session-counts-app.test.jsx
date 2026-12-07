// 2026-11-13 CSV-assisted Session Check counts + safe corrections, in the real App. SYNTHETIC data only.
// Pins: the "11 of 3" / "21 of 2" root cause (the latch floor reappearing in an emptied count field), impossible counts,
// CSV adoption that only fills or raises, the after-fee losing confirmation, the latch that no lower count / CSV /
// correction lifts, the audit kept across reload and the 18:00 ET roll, and multi-tab audit appends.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act } from '@testing-library/react'

vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: async () => {}, recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {},
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: false, reason: 'import-off', importOff: true }),
  fetchAccountFills: async () => ({ connected: false, reason: 'import-off', importOff: true }),
}))
vi.mock('../feed/useVixFeed.js', () => ({
  useVixFeed: () => ({ status: 'off', data: null, error: '', lastCheck: null, refresh: () => {} }),
  default: () => ({ status: 'off', data: null, error: '', lastCheck: null, refresh: () => {} }),
}))

const { default: App } = await import('../App.jsx')
const { setLabDayCounts } = await import('../ui/review/labBridge.js')
const { auditRecord } = await import('../session/limitAudit.js')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }
const D = '2026-10-14'

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-10-14T14:30:00Z')) // Wed 10:30 EDT, inside the window, trade date 2026-10-14
})
afterEach(() => { cleanup(); setLabDayCounts(null); vi.useRealTimers(); vi.restoreAllMocks() })

const sc = () => document.getElementById('view-panel-check')
const flow = () => sc().querySelector('.sflow')
const gateState = (label) => within(sc().querySelector('.gate-list')).getByText(label).closest('.gate').className
const field = (label) => within(sc()).getByLabelText(label)
const T = 'Trades taken this session', L = 'Losing trades this session'
const settle = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve() }) }
async function open() {
  render(<App auth={auth} />)
  await settle()
  fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
}
// what a browser does when a digit is typed at the end of the field: the new value is the old text + the digit
const typeDigit = (label, d) => { const el = field(label); fireEvent.change(el, { target: { value: el.value + d } }) }
const clearField = (label) => fireEvent.change(field(label), { target: { value: '' } })
const auditEvents = () => {
  const k = Object.keys(window.localStorage).find((x) => x.startsWith('tc-session-limit-audit-'))
  return k ? JSON.parse(window.localStorage.getItem(k)).events : []
}
const correct = (trades, losses, note = 'typed 21 instead of 1 on my phone') => {
  const lim = within(sc()).getByTestId('ca-limit')
  fireEvent.change(within(lim).getByLabelText('Trades taken'), { target: { value: String(trades) } })
  fireEvent.change(within(lim).getByLabelText('Losing trades'), { target: { value: String(losses) } })
  fireEvent.change(within(lim).getByLabelText('What happened'), { target: { value: note } })
  fireEvent.click(within(lim).getByLabelText(/I understand the restriction stays in force/))
  fireEvent.click(within(lim).getByRole('button', { name: 'Keep this correction' }))
}
const startSession = () => fireEvent.click(within(sc()).getByRole('button', { name: 'Start session — no trades yet' }))
const plusTrade = () => fireEvent.click(within(sc()).getByRole('button', { name: '+1 trade taken' }))

describe('root cause: an emptied count field never shows the latched number again', () => {
  it('1 trade, 2 losing reaches the loss limit; clearing "Losing" and typing 1 gives 1 (never 21); the limit stays', async () => {
    await open()
    typeDigit(T, '1'); typeDigit(L, '2')
    expect(flow().textContent).toMatch(/Limit reached — done for this trade date/)
    clearField(L)
    expect(field(L).value).toBe('') // before the fix the latched "2" came back here ...
    typeDigit(L, '1')
    expect(field(L).value).toBe('1') // ... and this keystroke produced "21"
    expect(within(sc()).getByTestId('ca-floor').textContent).toMatch(/In use for the limit: 2 losing trades/)
    expect(flow().textContent).toMatch(/2 of 2 losing/) // the gate still reads the latched floor
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
  })
})

describe('impossible counts', () => {
  it('0 trades / 1 losing (below the limits): needs correcting, check incomplete, nothing changed for the trader', async () => {
    await open()
    typeDigit(T, '0'); typeDigit(L, '1')
    expect(flow().textContent).toMatch(/Counts need correcting — resolve before trading/)
    expect(flow().textContent).toMatch(/More losing trades than trades taken is not possible/)
    expect(within(sc()).queryByTestId('ca-invalid')).toBeNull() // said once, in the flow card (UX review M8)
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
    expect(field(T).value).toBe('0'); expect(field(L).value).toBe('1')
    expect(within(sc()).queryByRole('button', { name: '+1 trade taken' })).toBeNull()
  })
  it('11 / 21 (the production observation): the limit stays failed AND the impossible counts are named', async () => {
    await open()
    typeDigit(T, '1'); typeDigit(T, '1'); typeDigit(L, '2'); typeDigit(L, '1')
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
    expect(within(sc()).getByTestId('ca-invalid').textContent).toMatch(/21 losing trades but 11 trades taken/)
    // the impossible latched reading awaits a correction; the restriction is in force either way
    expect(within(sc()).getByTestId('ca-limit-state').textContent).toBe('ACTIVE · AWAITING CORRECTION')
  })
})

describe('genuine limits and the latch', () => {
  it('3 trades reached, then a lower count: still the limit (no auto-unlock); the event is on record', async () => {
    await open()
    startSession()
    for (let i = 0; i < 3; i++) plusTrade()
    clearField(T); typeDigit(T, '1')
    expect(flow().textContent).toMatch(/3 of 3 trades/)
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
    expect(auditEvents().filter((e) => e.kind === 'reached').at(-1)).toMatchObject({ tradeDate: D, trades: 3 })
  })
  it('2 losing reached, then a CSV with fewer: the CSV never clears the limit and never lowers a count', async () => {
    await open()
    typeDigit(T, '2'); typeDigit(L, '2')
    act(() => { setLabDayCounts({ [D]: { trades: 1, losersGross: 0, provisional: 0, accounts: 1, unproven: 0, byAccount: { 'Sim A': 1 } } }) })
    expect(within(sc()).getByTestId('ca-trades-fewer').textContent).toMatch(/your count is kept/)
    expect(within(sc()).queryByTestId('ca-adopt-trades')).toBeNull()
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
    expect(flow().textContent).toMatch(/2 of 2 losing/)
  })
  it('Undo right after the change that reached the limit still lifts it (unchanged), and is recorded', async () => {
    await open()
    startSession()
    for (let i = 0; i < 3; i++) plusTrade()
    fireEvent.click(within(sc()).getByRole('button', { name: 'Undo last change' }))
    expect(flow().textContent).toMatch(/2 of 3 trades/)
    expect(auditEvents().map((e) => e.kind)).toEqual(['reached', 'undone'])
  })
})

describe('correcting a mistaken entry', () => {
  it('11 / 21 corrected to 2 / 1: AWAITING CORRECTION -> CORRECTION ON RECORD, original kept, restriction stays; survives reload and the roll', async () => {
    await open()
    typeDigit(T, '1'); typeDigit(T, '1'); typeDigit(L, '2'); typeDigit(L, '1')
    correct(2, 1)
    expect(within(sc()).getByTestId('ca-limit-state').textContent).toBe('ACTIVE · CORRECTION ON RECORD')
    expect(within(sc()).getByTestId('ca-correction').textContent).toMatch(/correct counts 2 trades, 1 losing trade — “typed 21 instead of 1 on my phone”/)
    expect(gateState('Loss limit')).toMatch(/gate--fail/) // never re-opens trading
    expect(field(T).value).toBe('2'); expect(field(L).value).toBe('1')
    expect(within(sc()).getByTestId('ca-floor').textContent).toMatch(/11 trades · 21 losing trades/)
    expect(within(sc()).queryByTestId('ca-invalid')).toBeNull() // the correction is the factual record
    expect(auditEvents().find((e) => e.kind === 'correction')).toMatchObject({ trades: 11, losses: 21, corrected: { trades: 2, losses: 1 } })
    // reload
    cleanup(); await open()
    expect(within(sc()).getByTestId('ca-limit-state').textContent).toBe('ACTIVE · CORRECTION ON RECORD')
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
    // the 18:00 ET roll: the restriction ends as before, the history stays
    act(() => { vi.setSystemTime(new Date('2026-10-14T22:00:30Z')); vi.advanceTimersByTime(20000) })
    expect(within(sc()).queryByTestId('ca-limit-state')).toBeNull()
    expect(within(sc()).getByTestId('ca-history').textContent).toMatch(/2026-10-14: HISTORICALLY REACHED at 11 trades · 21 losing — corrected by you to 2 · 1/)
  })
  it('a correction with losing > trades is refused and nothing is recorded', async () => {
    await open()
    typeDigit(T, '3'); typeDigit(L, '0')
    correct(1, 2)
    expect(within(sc()).getByRole('alert').textContent).toMatch(/losing trades cannot be more than trades taken/)
    expect(within(sc()).getByTestId('ca-limit-state').textContent).toBe('ACTIVE')
    expect(auditEvents().some((e) => e.kind === 'correction')).toBe(false)
  })
})

describe('CSV adoption', () => {
  const CSV = { trades: 2, losersGross: 0, breakEvenGross: 0, provisional: 0, accounts: 1, unproven: 0, grossCents: 130000, byAccount: { 'Sim Eval 3': 2 }, feesEntered: 0 }
  it('during the session: one tap for trades; the losing count needs your after-fee confirmation', async () => {
    await open()
    act(() => { setLabDayCounts({ [D]: CSV }) })
    const c = within(sc()).getByTestId('ca-csv')
    expect(c.textContent).toMatch(/From your imported CSV · trade date 2026-10-14/)
    expect(c.textContent).toMatch(/Completed round trips2 · Sim Eval 3Lost/)
    expect(c.textContent).toMatch(/\+\$1,300\.00 gross · no fee source for this date/)
    expect(within(sc()).getByTestId('ca-csv-scope').textContent).toMatch(/^Broker import is off: this is only what you uploaded, up to the moment you exported it — trades after that are not in it/)
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/) // nothing adopted by itself
    expect(within(sc()).getByTestId('ca-losses-after')).toBeTruthy() // never a losing button that can only fail
    expect(within(sc()).queryByTestId('ca-adopt-losses')).toBeNull()
    fireEvent.click(within(sc()).getByTestId('ca-adopt-trades'))
    expect(field(T).value).toBe('2')
    expect(within(sc()).getByTestId('ca-adopt-losses').disabled).toBe(true)
    fireEvent.click(within(sc()).getByTestId('ca-adopt-losses'))
    expect(field(L).value).toBe('')
    fireEvent.click(within(sc()).getByTestId('ca-confirm-losses'))
    fireEvent.click(within(sc()).getByTestId('ca-adopt-losses'))
    expect(field(L).value).toBe('0')
    expect(flow().textContent).toMatch(/2 of 3 trades · 0 of 2 losing/)
    expect(gateState('Loss limit')).toMatch(/gate--pass/)
    expect(within(sc()).getByTestId('ca-trades').textContent).toMatch(/Trades taken match the CSV \(2\) — taken from it at/)
    expect(auditEvents().filter((e) => e.kind === 'csv-adopted').map((e) => [e.field, e.value])).toEqual([['trades', 2], ['losses', 0]])
    // a later trade is recorded on top (the CSV is a snapshot)
    plusTrade()
    expect(flow().textContent).toMatch(/3 of 3 trades/)
  })
  it("2 CSV round trips vs the owner's 11: the 11 stays; nothing is lowered or replaced", async () => {
    await open()
    typeDigit(T, '1'); typeDigit(T, '1')
    act(() => { setLabDayCounts({ [D]: CSV }) })
    expect(within(sc()).getByTestId('ca-trades-fewer').textContent).toMatch(/The CSV shows fewer round trips \(2\) than your count — your count is kept/)
    expect(field(T).value).toBe('11')
  })
  it('a lower entry is raised only on tap; partial coverage and open positions are named', async () => {
    await open()
    typeDigit(T, '1')
    act(() => { setLabDayCounts({ [D]: { ...CSV, provisional: 1, unproven: 1 } }) })
    expect(within(sc()).getByTestId('ca-csv').textContent).toMatch(/1 round trip not proven complete by the files \(export boundaries\) · 1 position open at the end of the file/)
    expect(field(T).value).toBe('1')
    fireEvent.click(within(sc()).getByTestId('ca-adopt-trades'))
    expect(field(T).value).toBe('3')
  })
  it('several account labels: listed; no gross added across labels', async () => {
    await open()
    act(() => { setLabDayCounts({ [D]: { ...CSV, trades: 3, accounts: 2, byAccount: { 'Eval A': 1, 'Eval B': 2 }, grossCents: 5000 } }) })
    const c = within(sc()).getByTestId('ca-csv')
    expect(c.textContent).toMatch(/Eval A \(1 round trip\), Eval B \(2 round trips\)/)
    expect(c.textContent).not.toMatch(/gross ·/)
  })
  it('estimated fees are named per day, never per trade', async () => {
    await open()
    const fee = { day: D, state: 'estimated', suppliedFeesCents: null, estimatedFeesCents: 500, grossCents: 130000, accounts: [{ account: 'Sim Eval 3', state: 'estimated', source: 'rate', reason: null, feesCents: 500, grossCents: 130000, summaryFeesCents: null, typedFeesCents: null }] }
    act(() => { setLabDayCounts({ [D]: { ...CSV, fee } }) })
    expect(within(sc()).getByTestId('ca-csv').textContent).toMatch(/fees estimated from your fee rate \(per day — never per trade\)/)
  })
  it("a CSV from an earlier trade date is never offered as today's counts", async () => {
    await open()
    act(() => { setLabDayCounts({ '2026-10-13': CSV }) })
    expect(within(sc()).queryByTestId('ca-csv')).toBeNull()
  })
  it('after the window: no "snapshot" wording; the offer is still yours to confirm', async () => {
    vi.setSystemTime(new Date('2026-10-14T20:30:00Z')) // 16:30 EDT, window closed, before the roll
    await open()
    act(() => { setLabDayCounts({ [D]: CSV }) })
    expect(within(sc()).getByTestId('ca-csv-scope').textContent).not.toMatch(/up to the moment you exported it/)
    expect(within(sc()).getByTestId('ca-adopt-trades')).toBeTruthy()
  })
})

describe('multi-tab', () => {
  it("another tab's audit events are kept when this tab records a limit", async () => {
    await open()
    typeDigit(T, '0') // creates the scope's records
    const scopeKey = Object.keys(window.localStorage).find((k) => k.startsWith('tc-session-entries-'))
    const auditK = scopeKey.replace('tc-session-entries-', 'tc-session-limit-audit-')
    window.localStorage.setItem(auditK, JSON.stringify(auditRecord([], { tradeDate: '2026-10-13', kind: 'reached', atMs: 1, trades: 3, losses: 0 }, D)))
    clearField(T); typeDigit(T, '3'); typeDigit(L, '0')
    expect(auditEvents().map((e) => [e.tradeDate, e.kind])).toEqual([['2026-10-13', 'reached'], [D, 'reached']])
  })
})

describe('review fixes (App)', () => {
  it('fin H1: a stuck key typing 11111 trades reaches the limit without crashing, and a reload still works', async () => {
    await open()
    for (const d of '11111') typeDigit(T, d)
    typeDigit(L, '0')
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
    cleanup(); await open()
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
    expect(auditEvents().filter((e) => e.kind === 'reached').length).toBeLessThanOrEqual(2)
  })
  it('fin M1: correcting 3/0 to 2/1 keeps the correction on record (the stricter floor 3/1 is used)', async () => {
    await open()
    typeDigit(T, '3'); typeDigit(L, '0')
    correct(2, 1, 'one of the three was a small loss')
    expect(within(sc()).getByTestId('ca-limit-state').textContent).toBe('ACTIVE · CORRECTION ON RECORD')
    expect(flow().textContent).toMatch(/3 of 3 trades · 1 of 2 losing/)
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
  })
})

describe('focused re-review (App)', () => {
  it('0 losers before fees: the note says so (not "at least 0"); with trades missing, losing waits', async () => {
    await open()
    act(() => { setLabDayCounts({ [D]: { trades: 2, losersGross: 0, breakEvenGross: 0, provisional: 0, accounts: 1, unproven: 0, byAccount: { 'Sim Eval 3': 2 } } }) })
    expect(within(sc()).getByTestId('ca-losses-after').textContent).toMatch(/enter or use trades taken first/)
    fireEvent.click(within(sc()).getByTestId('ca-adopt-trades'))
    expect(within(sc()).getByTestId('ca-losses').textContent).toMatch(/The CSV shows no losing trade before fees\./)
    expect(within(sc()).getByTestId('ca-losses').textContent).not.toMatch(/at least 0/)
  })
  it('one count typed, the other missing (broker off): the caption never says "from your broker"', async () => {
    await open()
    typeDigit(T, '1')
    expect(flow().textContent).not.toMatch(/from your broker/)
  })
  it('1 trade recorded, CSV 3 with 2 losers: update trades first, then the losing adoption works', async () => {
    await open()
    typeDigit(T, '1')
    act(() => { setLabDayCounts({ [D]: { trades: 3, losersGross: 2, breakEvenGross: 0, provisional: 0, accounts: 1, unproven: 0, byAccount: { 'Sim Eval 3': 3 } } }) })
    expect(within(sc()).getByTestId('ca-losses-after').textContent).toMatch(/update trades taken first/)
    fireEvent.click(within(sc()).getByTestId('ca-adopt-trades'))
    fireEvent.click(within(sc()).getByTestId('ca-confirm-losses'))
    fireEvent.click(within(sc()).getByTestId('ca-adopt-losses'))
    expect(field(L).value).toBe('2')
  })
})

// Review V2 (Session Check V3 acceptance finding 2): CSV-observed counts for TODAY are announced on the check's top line,
// with the way straight to Step 4's "From your imported CSV"; nothing is used until the trader chooses there
describe('CSV-observed counts are discoverable from the top of the check', () => {
  const cue = () => within(sc()).queryByTestId('sc-csv-counts-cue')
  const CSV = { trades: 2, losersGross: 0, breakEvenGross: 0, provisional: 0, accounts: 1, unproven: 0, grossCents: 130000, byAccount: { 'Sim Eval 3': 2 }, feesEntered: 0 }
  it('no CSV for today: no cue; a CSV that fills the counts: one cue that opens Discipline on the CSV panel', async () => {
    await open()
    expect(cue()).toBeNull()
    act(() => { setLabDayCounts({ [D]: CSV }) })
    expect(cue().textContent).toBe(' · Your CSV shows 2 trades for trade date 2026-10-14: check them in Discipline')
    expect(field(T).value).toBe('') // announcing changes nothing
    fireEvent.click(within(cue()).getByRole('button', { name: 'check them in Discipline' }))
    await act(async () => { await new Promise((r) => setTimeout(r, 5)) })
    expect(document.activeElement.id).toBe('ca-csv-h')
    expect(sc().querySelector('[data-sc-step="discipline"]').className).toMatch(/sc-step--active/)
  })
  it('counts that already match the CSV, or a higher own count, need nothing: no cue', async () => {
    await open()
    typeDigit(T, '1'); typeDigit(T, '1'); typeDigit(L, '0')
    act(() => { setLabDayCounts({ [D]: CSV }) })
    expect(within(sc()).getByTestId('ca-trades-fewer')).toBeTruthy()
    expect(cue()).toBeNull()
  })
})
