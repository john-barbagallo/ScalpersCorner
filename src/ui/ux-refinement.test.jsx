// UX refinement: the precise Session Check summary, the Today command center and the grouped Journal.
// Display only — the check states, journal records and every calculation are unchanged (asserted below).

import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react'
import { checkSummary } from '../session/checkSummary.js'
import { recordKind, tradeDateOf, describe as describeRecord, groupByTradeDate, readableInstrument } from '../journal/journalView.js'
import Verdict from './Verdict.jsx'
import TodayView from './shell/TodayView.jsx'
import JournalPanel from './JournalPanel.jsx'

afterEach(cleanup)

const gates = (r, v, l, w) => ({ readiness: { state: r, text: r === 'incomplete' ? 'not entered for this session: focus, stress, sleep' : null }, volatility: { state: v }, lossLimit: { state: l }, window: { state: w } })
const checkOf = (state, g) => ({ state, gates: g, items: Object.entries(g).map(([key, x]) => ({ key, label: key, state: x.state })) })

describe('checkSummary — precise counts, never a vague banner', () => {
  it('1 failed · 2 incomplete · 1 passed, names the failed check and the next one to fill in', () => {
    const s = checkSummary(checkOf('failed', gates('incomplete', 'incomplete', 'pass', 'fail')))
    expect(s.line).toBe('1 failed · 2 incomplete · 1 passed')
    expect(s.failedNames).toEqual(['Session window'])
    expect(s.next).toMatchObject({ key: 'readiness', label: 'Readiness' })
  })
  it('all passed / all incomplete', () => {
    expect(checkSummary(checkOf('complete', gates('pass', 'pass', 'pass', 'pass'))).line).toBe('4 passed')
    expect(checkSummary(checkOf('incomplete', gates('incomplete', 'incomplete', 'incomplete', 'pass'))).line).toBe('3 incomplete · 1 passed')
  })
  it('the Verdict keeps an unmistakable failed headline when a gate fails, with the counts under it', () => {
    const c = checkOf('failed', gates('incomplete', 'incomplete', 'pass', 'fail'))
    const { container } = render(<Verdict state="failed" summary={checkSummary(c)} />)
    expect(container.querySelector('.verdict--failed .verdict__value').textContent).toBe('Check failed')
    expect(container.textContent).toMatch(/1 failed · 2 incomplete · 1 passed/)
    expect(container.textContent).toMatch(/Failed: Session window/)
    expect(container.textContent).toMatch(/Next: Readiness — not entered for this session/)
  })
  it('only the short headline + counts are a live region (not the whole summary box)', () => {
    const c = checkOf('failed', gates('incomplete', 'incomplete', 'pass', 'fail'))
    const { container } = render(<Verdict state="failed" summary={checkSummary(c)} />)
    const live = container.querySelectorAll('[aria-live]')
    expect(live).toHaveLength(1)
    expect(live[0].textContent).toBe('Check failed. 1 failed · 2 incomplete · 1 passed')
  })
  it('only incomplete inputs read "Checks incomplete", never "failed"', () => {
    const c = checkOf('incomplete', gates('incomplete', 'incomplete', 'incomplete', 'pass'))
    const { container } = render(<Verdict state="incomplete" summary={checkSummary(c)} />)
    expect(container.querySelector('.verdict__value').textContent).toBe('Checks incomplete')
    expect(container.textContent).not.toMatch(/failed/i)
  })
})

describe('Today — command center', () => {
  const base = {
    clock: '10:30 ET', tradeDate: '2026-10-15', windowText: 'window A open', windowOpen: true,
    broker: { state: 'connected', label: 'Broker: connected', detail: 'Live', ageMs: 60000 },
    check: checkOf('incomplete', gates('incomplete', 'pass', 'pass', 'pass')),
    onOpenCheck: () => {}, onOpenLab: () => {}, onLogTrade: () => {}, logStatus: '', journalCount: 3, onOpenBroker: () => {}, pending: 0, reviewUnsaved: false,
  }
  it('shows the precise summary, broker freshness and the journal latest entry; Open Journal is one click', () => {
    let opened = 0
    render(<TodayView {...base} latestJournalTs="2026-10-14T17:05:00Z" onOpenJournal={() => { opened++ }} />)
    expect(screen.getByText('1 incomplete · 3 passed')).toBeTruthy()
    expect(screen.getByText(/Broker: connected/).textContent).toMatch(/1m old/)
    expect(screen.getByText(/latest/).textContent).toMatch(/latest/)
    fireEvent.click(screen.getByRole('button', { name: 'Open Journal' }))
    expect(opened).toBe(1)
    expect(screen.getByRole('button', { name: 'Continue Session Check' })).toBeTruthy() // V1.5 Today: one primary action (V1.6.1 wording)
  })
  it('no journal entries -> no "latest" line; never shows a balance or CSV figure', () => {
    const { container } = render(<TodayView {...base} journalCount={0} onOpenJournal={() => {}} />)
    expect(container.textContent).not.toMatch(/latest/)
    expect(container.textContent).not.toMatch(/\$\d/)
  })
})

const RT = { id: 'r1', ts: '2026-10-14T14:41:00Z', source: 'tradovate-roundtrip', importedTripKey: '3570918:901:904', importedFillIds: [901, 904], instrument: 'contract#3570918', direction: 'long', setupTag: 'vwap', strategy: 'round-trip: contract#3570918', grade: 'none', goNoGo: '', sizeSuggestion: { stopPts: 5, contracts: 2 }, roundTrip: { entryAvg: 6012.25, exitAvg: 6016.75, grossPnl: 45, commission: 2.48, stopPrice: null }, outcome: { resultR: null, pnl: 42.52, ruleAdherence: true, notes: '', tags: [] }, outcomeRecorded: true }
const SNAP = { id: 's1', ts: '2026-10-14T14:12:00Z', inputsSnapshot: { provenanceVersion: 3, tradeDate: '2026-10-14', atr: { value: 4 }, balance: 50000, balanceProvenance: 'broker-live', balanceAccountName: 'TPT-1', sessionCheck: { state: 'complete', gates: {} } }, sessionCheckState: 'complete', sizeSuggestion: { available: true, stopPts: 5, contracts: 20 }, outcome: { resultR: 0, pnl: 0 }, outcomeRecorded: false, direction: '' }
const LEG = { id: 'l1', ts: '2026-09-30T14:30:00Z', grade: 'A', strategy: 'ORB-continuation', goNoGo: 'GO', direction: 'long', sizeSuggestion: { stopPts: 5, contracts: 3 }, outcome: { resultR: 1.4, pnl: 105 }, outcomeRecorded: true }

describe('journalView — readable, never invented', () => {
  it('kinds', () => {
    expect([RT, SNAP, LEG].map(recordKind)).toEqual(['roundtrip', 'snapshot', 'legacy'])
  })
  it('trade date: the stored one, else the 18:00 ET trade date of the timestamp', () => {
    expect(tradeDateOf(SNAP)).toBe('2026-10-14')
    expect(tradeDateOf({ ts: '2026-10-14T22:30:00Z' })).toBe('2026-10-15') // 18:30 EDT rolls to the next trade date
    expect(tradeDateOf({})).toBeNull()
  })
  it('an unresolved contract id is never shown as an instrument name; the stored title is used when it has one', () => {
    expect(readableInstrument('contract#3570918')).toBeNull()
    expect(describeRecord(RT).title).toBe('Long 2 × unresolved contract')
    expect(describeRecord({ ...RT, instrument: undefined, strategy: 'round-trip: MESZ6' }).title).toBe('Long 2 × MESZ6')
  })
  it('a round trip shows its stored net P&L; a missing R is not shown (no 0R invented)', () => {
    expect(describeRecord(RT).result).toBe('+$42.52 net')
    expect(describeRecord({ ...RT, outcome: { ...RT.outcome, resultR: 0.85 } }).result).toBe('+$42.52 net · 0.85R')
  })
  it('a missing P&L is never shown as $0; an edited round-trip P&L is not called "net"', () => {
    expect(describeRecord({ ...RT, outcome: { ...RT.outcome, pnl: null } }).result).toBeNull()
    expect(describeRecord({ ...RT, outcome: { ...RT.outcome, pnl: '' } }).result).toBeNull()
    expect(describeRecord({ ...RT, outcome: { ...RT.outcome, pnl: 50 } }).result).toBe('+$50.00 (edited)')
    expect(describeRecord({ ...RT, direction: 5 }).title).toBe('2 × unresolved contract') // a non-string direction never crashes
    expect(describeRecord({ ...RT, roundTrip: undefined }).result).toBe('+$42.52') // cannot tell net vs edited: plain amount
  })
  it('an unrecorded outcome shows nothing (its stored zeros are defaults, not results)', () => {
    expect(describeRecord(SNAP).result).toBeNull()
    expect(describeRecord(LEG).result).toBe('1.4R · +$105.00')
  })
  it('groups by trade date, newest first', () => {
    expect(groupByTradeDate([LEG, SNAP, RT]).map((g) => [g.date, g.entries.map((e) => e.id)])).toEqual([['2026-10-14', ['r1', 's1']], ['2026-09-30', ['l1']]])
  })
})

describe('JournalPanel — grouped, keyboard-operable, filters, records untouched', () => {
  const noop = async () => {}
  it('renders date groups and kind badges; the toggle is a real button with aria-expanded', () => {
    const entries = [LEG, SNAP, RT].map((e) => JSON.parse(JSON.stringify(e)))
    const before = JSON.stringify(entries)
    const { container } = render(<JournalPanel entries={entries} error="" onRecordOutcome={noop} onDelete={noop} />)
    expect([...container.querySelectorAll('.jr-day__h')].map((h) => h.textContent)).toEqual([expect.stringMatching(/Oct 14, 2026.*2 records/), expect.stringMatching(/Sep 30, 2026.*1 record/)])
    const head = screen.getByRole('button', { name: /^Broker round trip Long 2 × unresolved contract/ })
    expect(head.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(head)
    expect(head.getAttribute('aria-expanded')).toBe('true')
    // the original contract id stays visible in the details
    expect(container.textContent).toMatch(/Instrument \(as stored\)contract#3570918/)
    expect(container.textContent).toMatch(/Trip key3570918:901:904/)
    expect(JSON.stringify(entries)).toBe(before) // display never mutates a record
  })
  it('filters by record type and by trade date, and says how many are shown', () => {
    render(<JournalPanel entries={[LEG, SNAP, RT]} error="" onRecordOutcome={noop} onDelete={noop} />)
    fireEvent.change(screen.getByLabelText('Record type'), { target: { value: 'legacy' } })
    expect(screen.getByText('1 of 3 shown')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /unresolved contract/ })).toBeNull()
    fireEvent.change(screen.getByLabelText('Record type'), { target: { value: 'all' } })
    fireEvent.change(screen.getByLabelText('Trade date'), { target: { value: '2026-10-14' } })
    expect(screen.getByText('2 of 3 shown')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }))
    expect(screen.queryByText(/of 3 shown/)).toBeNull()
  })
  it('keyboard focus is never lost: confirm focuses Cancel, Cancel/Escape return to ✕, Show all focuses the filter', async () => {
    render(<JournalPanel entries={[LEG, SNAP]} error="" onRecordOutcome={noop} onDelete={noop} />)
    const del = screen.getByRole('button', { name: /Delete entry: ORB-continuation/ })
    fireEvent.click(del)
    expect(document.activeElement.textContent).toBe('Cancel')
    fireEvent.click(document.activeElement)
    expect(document.activeElement.getAttribute('aria-label')).toMatch(/Delete entry: ORB-continuation/)
    fireEvent.click(document.activeElement)
    fireEvent.keyDown(document.activeElement, { key: 'Escape' })
    expect(document.activeElement.getAttribute('aria-label')).toMatch(/Delete entry: ORB-continuation/)
    fireEvent.change(screen.getByLabelText('Record type'), { target: { value: 'legacy' } })
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }))
    expect(document.activeElement).toBe(screen.getByLabelText('Record type'))
  })
  it('after a delete, focus moves to the Journal heading', async () => {
    render(<JournalPanel entries={[LEG]} error="" onRecordOutcome={noop} onDelete={async () => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /Delete entry: ORB-continuation/ }))
    fireEvent.click(within(document.querySelector('.jr__confirm')).getByRole('button', { name: 'Delete' }))
    await new Promise((r) => setTimeout(r, 0))
    expect(document.activeElement.tagName).toBe('H2')
  })
  it('delete is a separate, labelled button with a confirmation; nothing is deleted without it', () => {
    let deleted = null
    render(<JournalPanel entries={[LEG]} error="" onRecordOutcome={noop} onDelete={async (id) => { deleted = id }} />)
    fireEvent.click(screen.getByRole('button', { name: /Delete entry: ORB-continuation/ }))
    expect(deleted).toBeNull()
    fireEvent.click(within(document.querySelector('.jr__confirm')).getByRole('button', { name: 'Delete' }))
    expect(deleted).toBe('l1')
  })
})
