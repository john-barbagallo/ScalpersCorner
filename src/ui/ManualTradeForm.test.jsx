// MANUAL TRADE ENTRY in the Journal: add, validation, double-entry warning, failure recovery, editing with stale-form
// protection, filters + totals; Insights → Performance. SYNTHETIC records; writers are test doubles.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, within, cleanup, waitFor } from '@testing-library/react'
import JournalPanel from './JournalPanel.jsx'
import ManualTradeForm from './ManualTradeForm.jsx'
import PerformancePanel from './PerformancePanel.jsx'
import { manualTradeDoc, validateManualTrade, emptyManualForm, manualFingerprint } from '../journal/manualTrade.js'
import { StaleManualError } from '../journal/firestore.js'

vi.mock('../firebase.js', () => ({ db: {} }))
afterEach(cleanup)

const NOW = Date.parse('2026-10-26T20:00:00Z')
const recordOf = (id, over = {}) => ({ id, ...manualTradeDoc(validateManualTrade(emptyManualForm({ ruleAdherence: true, instrument: 'MES', direction: 'long', qty: '2', entryDate: '2026-10-14', entryTime: '10:12', exitTime: '10:41', entryAvg: '6012.25', exitAvg: '6016.75', stop: '6007.25', fees: '2.48', setupTag: 'vwap reclaim', notes: 'held above VWAP', ...over }), { now: NOW }).value) })

const form = () => screen.getByRole('form', { name: /Add a trade|Edit this trade/ })
const type = (label, value, root = form()) => fireEvent.change(within(root).getByLabelText(label), { target: { value } })
function fillValid(root = form()) {
  fireEvent.click(within(root).getByLabelText('Long'))
  fireEvent.click(within(root).getByLabelText('Yes'))
  type('Contracts', '2', root)
  type('Entry date (ET)', '2026-10-14', root)
  type('Entry time (ET)', '10:12', root)
  type('Exit time (ET)', '10:41', root)
  type('Average entry price', '6012.25', root)
  type('Average exit price', '6016.75', root)
  type('Initial stop price', '6007.25', root)
}
const save = (name = 'Save trade') => fireEvent.click(within(form()).getByRole('button', { name }))

describe('Journal → Add a trade', () => {
  it('opens the form, shows the computed result live, saves a manual record and clears for the next trade', async () => {
    const onAdd = vi.fn(async () => {})
    render(<JournalPanel entries={[]} onRecordOutcome={vi.fn()} onDelete={vi.fn()} onAddManual={onAdd} onUpdateManual={vi.fn()} />)
    expect(screen.getByText(/Use/).textContent).toMatch(/Add a trade/)
    fireEvent.click(screen.getByRole('button', { name: '+ Add a trade' }))
    fillValid()
    type('Fees ($, total)', '2.48')
    expect(form().textContent).toMatch(/Gross \+\$45\.00/)
    expect(form().textContent).toMatch(/Net \+\$42\.52/)
    expect(form().textContent).toMatch(/R 0\.9 \(risk 5 pts = \$50\.00\)/)
    save()
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1))
    const doc = onAdd.mock.calls[0][0]
    expect(doc).toMatchObject({ source: 'manual-entry', instrument: 'MES', direction: 'long', tradeDate: '2026-10-14', outcome: { resultR: 0.9, pnl: 42.52, pnlBasis: 'net', rSource: 'manual' } })
    await screen.findByText(/Trade saved to the Journal/)
    expect(within(form()).getByLabelText('Average entry price').value).toBe('')
    expect(within(form()).getByLabelText('Entry date (ET)').value).toBe('2026-10-14') // the session's date is kept
  })

  it('an incomplete form is not saved: a summary lists each fix and takes focus; fields are marked invalid', async () => {
    const onAdd = vi.fn()
    render(<ManualTradeForm onSubmit={onAdd} now={() => NOW} />)
    save()
    expect((await screen.findByRole('alert')).textContent).toBe('Not saved — 6 fields need a fix.')
    const summary = document.querySelector('.mt-summary')
    expect(summary.textContent).toMatch(/Not saved — 6 fields need a fix:/)
    expect(summary.textContent).toMatch(/follow your rules.*Choose yes or no/)
    await waitFor(() => expect(document.activeElement).toBe(summary))
    expect(within(form()).getByLabelText('Average entry price').getAttribute('aria-invalid')).toBe('true')
    expect(onAdd).not.toHaveBeenCalled()
    fireEvent.click(within(summary).getByText('Enter the average entry price.'))
    expect(document.activeElement).toBe(within(form()).getByLabelText('Average entry price'))
    // fixing fields: the visible count and list follow; the announcement stays the attempt's (not re-read per keystroke)
    type('Average entry price', '6012.25'); fireEvent.click(within(form()).getByLabelText('Yes'))
    expect(document.querySelector('.mt-summary').textContent).toMatch(/Not saved — 4 fields need a fix:/)
    expect(screen.getByRole('alert').textContent).toBe('Not saved — 6 fields need a fix.')
  })

  it('a stop on the wrong side is explained', async () => {
    render(<ManualTradeForm onSubmit={vi.fn()} now={() => NOW} />)
    fillValid(); type('Initial stop price', '6020'); save()
    await screen.findByRole('alert')
    expect(document.querySelector('.mt-summary').textContent).toMatch(/For a long, the stop is below the entry/)
  })

  it('a possible double entry asks first; “Save anyway” saves, “Go back” does not', async () => {
    const onAdd = vi.fn(async () => {})
    render(<ManualTradeForm onSubmit={onAdd} entries={[recordOf('x1')]} now={() => NOW} />)
    fillValid(); save()
    expect((await screen.findByRole('alert')).textContent).toMatch(/may already be in your Journal/)
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }))
    expect(onAdd).not.toHaveBeenCalled()
    await waitFor(() => expect(document.activeElement).toBe(within(form()).getByRole('button', { name: 'Save trade' }))) // focus never lost
    save()
    fireEvent.click(await screen.findByRole('button', { name: 'Save anyway' }))
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1))
  })

  it('a failed save keeps every typed value and says why; a retry saves', async () => {
    const onAdd = vi.fn().mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'unavailable' })).mockResolvedValueOnce(undefined)
    render(<ManualTradeForm onSubmit={onAdd} now={() => NOW} />)
    fillValid(); save()
    expect((await screen.findByRole('alert')).textContent).toMatch(/cannot be reached.*your values are still here/)
    expect(within(form()).getByLabelText('Average exit price').value).toBe('6016.75')
    save()
    await screen.findByText(/Trade saved/)
    expect(onAdd).toHaveBeenCalledTimes(2)
  })

  it('refused by the database (e.g. a reset elsewhere) / the reset guard: told to reload, values kept', async () => {
    const onAdd = vi.fn().mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'permission-denied' })).mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'erased' }))
    render(<ManualTradeForm onSubmit={onAdd} now={() => NOW} />)
    fillValid(); save()
    expect((await screen.findByRole('alert')).textContent).toMatch(/refused the write.*reload the cockpit/)
    save()
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/reset of your trading data/))
    expect(within(form()).getByLabelText('Average entry price').value).toBe('6012.25')
  })
})

describe('editing a manual trade', () => {
  it('a manual row opens on its details and an edit form prefilled from the record; saving sends the base it opened on', async () => {
    const rec = recordOf('t1')
    const onUpdate = vi.fn(async () => {})
    render(<JournalPanel entries={[rec]} onRecordOutcome={vi.fn()} onDelete={vi.fn()} onAddManual={vi.fn()} onUpdateManual={onUpdate} />)
    fireEvent.click(screen.getByRole('button', { name: /Manual trade/ }))
    expect(screen.getByText('Net P&L').nextSibling.textContent).toBe('+$42.52')
    expect(screen.getByText('Initial stop').nextSibling.textContent).toBe('6,007.25 (risk 5 pts = $50.00)')
    expect(screen.getByText('MES ($5 per point)')).toBeTruthy()
    expect(screen.queryByText('Record outcome')).toBeNull() // a manual trade is edited as a whole, not via the outcome form
    const f = form()
    expect(within(f).getByLabelText('Average exit price').value).toBe('6016.75')
    type('Average exit price', '6018', f)
    fireEvent.click(within(f).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1))
    const [id, doc, expected] = onUpdate.mock.calls[0]
    expect(id).toBe('t1'); expect(expected).toBe(manualFingerprint(rec))
    expect(doc.outcome.pnl).toBe(55.02)
    await screen.findByText('Trade updated.')
  })

  it('changed elsewhere (refused save): load the latest, or save mine over it after a confirmation', async () => {
    const rec = recordOf('t1')
    const latest = { ...rec, outcome: { ...rec.outcome, notes: 'edited on the phone' } }
    const onUpdate = vi.fn().mockRejectedValueOnce(new StaleManualError(latest)).mockResolvedValueOnce(undefined)
    render(<ManualTradeForm mode="edit" entry={rec} onSubmit={(doc, ctx) => onUpdate(ctx.id, doc, ctx.expected)} now={() => NOW} />)
    type('Notes', 'mine')
    save('Save changes')
    await screen.findByText(/changed elsewhere/)
    expect(within(form()).getByRole('button', { name: 'Save changes' }).disabled).toBe(true)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Save mine over it…' })))
    fireEvent.click(screen.getByRole('button', { name: 'Save mine over it…' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Yes, save mine' })))
    fireEvent.click(screen.getByRole('button', { name: 'No' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Save mine over it…' })))
    fireEvent.click(screen.getByRole('button', { name: 'Save mine over it…' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, save mine' }))
    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(2))
    expect(onUpdate.mock.calls[1][2]).toBe(manualFingerprint(latest))
    expect(onUpdate.mock.calls[1][1].outcome.notes).toBe('mine')
  })

  it('load the latest discards my edits and re-bases on it', async () => {
    const rec = recordOf('t1')
    const latest = { ...rec, outcome: { ...rec.outcome, notes: 'edited on the phone' } }
    const onUpdate = vi.fn().mockRejectedValueOnce(new StaleManualError(latest))
    render(<ManualTradeForm mode="edit" entry={rec} onSubmit={(doc, ctx) => onUpdate(ctx.id, doc, ctx.expected)} now={() => NOW} />)
    type('Notes', 'mine'); save('Save changes')
    fireEvent.click(await screen.findByRole('button', { name: 'Load the latest (discard my changes)' }))
    expect(within(form()).getByLabelText('Notes').value).toBe('edited on the phone')
    await waitFor(() => expect(document.activeElement).toBe(within(form()).getByRole('button', { name: 'Save changes' })))
  })

  it('the live record moving on is shown before saving; my own save never looks like a change elsewhere', async () => {
    const rec = recordOf('t1')
    const onSubmit = vi.fn(async () => {})
    const { rerender } = render(<ManualTradeForm mode="edit" entry={rec} onSubmit={onSubmit} now={() => NOW} />)
    type('Notes', 'mine'); save('Save changes')
    await screen.findByText('Trade updated.')
    const saved = { id: 't1', ...onSubmit.mock.calls[0][0] }
    rerender(<ManualTradeForm mode="edit" entry={rec} onSubmit={onSubmit} now={() => NOW} />) // the list still shows the old version
    expect(screen.queryByText(/changed elsewhere/)).toBeNull()
    rerender(<ManualTradeForm mode="edit" entry={saved} onSubmit={onSubmit} now={() => NOW} />) // caught up
    expect(screen.queryByText(/changed elsewhere/)).toBeNull()
    rerender(<ManualTradeForm mode="edit" entry={{ ...saved, outcome: { ...saved.outcome, notes: 'other device' } }} onSubmit={onSubmit} now={() => NOW} />)
    expect(screen.getByText(/changed elsewhere/)).toBeTruthy()
  })
})

describe('Journal filters and totals', () => {
  it('instrument, search and setup filters narrow the list; totals follow what is shown', () => {
    const a = recordOf('a'), b = recordOf('b', { instrument: 'ES', qty: '1', direction: 'short', entryAvg: '6020', exitAvg: '6023.5', stop: '6024', fees: '', setupTag: 'fade', notes: 'chased' })
    render(<JournalPanel entries={[a, b]} onRecordOutcome={vi.fn()} onDelete={vi.fn()} />)
    expect(screen.getByTestId('journal-totals').textContent).toMatch(/2 with an outcome · P&L -\$132\.48 over 2 \(1 gross — fees not entered\) · \+0\.02R over 2/)
    fireEvent.change(screen.getByLabelText('Instrument'), { target: { value: 'ES' } })
    expect(screen.getByText('1 of 2 shown')).toBeTruthy()
    expect(screen.getByTestId('journal-totals').textContent).toMatch(/Shown: 1 with an outcome · P&L -\$175\.00 over 1/)
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }))
    fireEvent.change(screen.getByLabelText('Search notes, setups and tags'), { target: { value: 'vwap' } })
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(screen.queryByText('Add a trade')).toBeNull() // no writers given -> no add control
  })
})

describe('Insights → Performance', () => {
  it('shows counts, the building flag and the scope notes; a range narrows it', () => {
    const recs = [recordOf('a'), recordOf('b', { entryDate: '2026-09-01', exitAvg: '6010' }), { id: 'csv', source: 'tradovate-csv', ts: '2026-10-14T15:00:00Z', outcomeRecorded: true, outcome: { resultR: 3, pnl: 300 } }]
    render(<PerformancePanel entries={recs} today="2026-10-26" />)
    const panel = screen.getByRole('heading', { name: /Performance/ }).closest('.pf-panel')
    expect(panel.textContent).toMatch(/Building — 2 of 20/)
    expect(screen.getByTestId('pf-scope').textContent).toMatch(/1 CSV round trip .* not counted here/)
    expect(panel.textContent).toMatch(/2 trades with an outcome · all trade dates/)
    fireEvent.change(screen.getByLabelText('Trade dates'), { target: { value: '30d' } })
    expect(panel.textContent).toMatch(/1 trade with an outcome/)
    expect(screen.getByRole('table', { name: 'By weekday (of the trade date)' })).toBeTruthy()
    expect(screen.getByRole('img', { name: /Cumulative P&L over 1 trades, ending at \+\$42\.52/ })).toBeTruthy()
  })
  it('custom dates; an empty range says so', () => {
    render(<PerformancePanel entries={[recordOf('a')]} today="2026-10-26" />)
    fireEvent.change(screen.getByLabelText('Trade dates'), { target: { value: 'custom' } })
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-01-01' } })
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-02-01' } })
    expect(screen.getByText(/No trades with a recorded outcome in this range/)).toBeTruthy()
  })
})

describe('accessibility wiring', () => {
  it('every id in the form is unique and every field has a label; the setup suggestions are their own list', () => {
    const { container } = render(<ManualTradeForm onSubmit={vi.fn()} tagPool={['orb']} now={() => NOW} />)
    const ids = [...container.querySelectorAll('[id]')].map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const el of container.querySelectorAll('input, select, textarea')) {
      const named = (el.labels && el.labels.length) || el.getAttribute('aria-label')
      expect(named, `${el.type} ${el.id}`).toBeTruthy()
    }
    const setup = within(container).getByLabelText('Setup')
    expect(document.getElementById(setup.getAttribute('list')).tagName).toBe('DATALIST')
    expect(within(container).getByLabelText('Tags (comma separated)').tagName).toBe('INPUT')
  })
})

describe('review fixes', () => {
  it('no P&L recorded -> the drawdown tile shows —, never $0.00; gross-only P&L is named on the tile', () => {
    const rOnly = { id: 'l1', ts: '2026-10-14T15:00:00Z', inputsSnapshot: { provenanceVersion: 3, tradeDate: '2026-10-14' }, outcomeRecorded: true, outcome: { resultR: 1, pnl: null } }
    const { unmount } = render(<PerformancePanel entries={[rOnly]} today="2026-10-26" />)
    const tile = screen.getByText('Max drawdown ($)').parentElement
    expect(tile.textContent).toMatch(/—no P&L recorded/)
    unmount()
    render(<PerformancePanel entries={[recordOf('g', { fees: '' })]} today="2026-10-26" />)
    expect(screen.getByText('P&L (net + gross-only)').parentElement.textContent).toMatch(/1 gross — fees not entered/)
  })
  it('the Journal totals say when they include records Insights leaves out', () => {
    const csv = { id: 'c1', source: 'tradovate-csv', ts: '2026-10-14T15:00:00Z', outcomeRecorded: true, outcome: { resultR: null, pnl: 10 } }
    render(<JournalPanel entries={[recordOf('a'), csv]} onRecordOutcome={vi.fn()} onDelete={vi.fn()} />)
    expect(screen.getByTestId('journal-totals').textContent).toMatch(/includes 1 unconfirmed-CSV \/ unverified-account record that Insights leaves out/)
  })
  it('a manual trade whose outcome was changed outside the form is flagged in its details', () => {
    const rec = recordOf('t1')
    render(<JournalPanel entries={[{ ...rec, outcome: { ...rec.outcome, pnl: 10 } }]} onRecordOutcome={vi.fn()} onDelete={vi.fn()} onAddManual={vi.fn()} onUpdateManual={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /Manual trade/ }))
    expect(screen.getByText(/changed outside this trade form/)).toBeTruthy()
  })
})
