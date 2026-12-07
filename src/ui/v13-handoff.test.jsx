// V1.3 (D1) — the owner's Lab note prefills the Journal's CSV confirmation, labelled; nothing is saved until the owner
// confirms; a changed field becomes the owner's own; the row the owner moved on from collapses.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import JournalPanel from './JournalPanel.jsx'

afterEach(cleanup)

const csvRec = (id, extra = {}) => ({
  id, source: 'tradovate-csv', ts: '2026-10-28T14:05:00.000Z', accountLabel: 'Eval-1', attribution: 'csv-label', accountId: null,
  instrument: 'MESZ6', direction: 'long', setupTag: '', importedTripKey: 'k-' + id, importedFillIds: ['1', '2'],
  sizeSuggestion: { stopPts: null, contracts: 2 },
  roundTrip: { entryAvg: 5000.25, exitAvg: 5002.75, grossPnl: 25, commission: null, stopPrice: null, qty: 2, maxPosition: 2, entryTs: '2026-10-28T14:00:00.000Z', exitTs: '2026-10-28T14:05:00.000Z' },
  outcome: { resultR: null, pnl: null, ruleAdherence: null, notes: '', tags: ['imported', 'csv'], rSource: null },
  outcomeRecorded: false, csvSource: { syncId: id, fingerprint: 'fp-' + id, tradingDay: '2026-10-28' }, ...extra,
})
const notes = { 'k-a': { account: 'Eval-1', day: '2026-10-28', stop: 4998.25, rules: true, setup: 'ORB', feesCents: 990 } }

describe('Journal CSV confirmation — Lab prefill', () => {
  it('shows the Lab values labelled; confirming writes exactly them (owner action), R and net computed as usual', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined)
    render(<JournalPanel entries={[csvRec('a')]} onRecordOutcome={vi.fn()} onDelete={vi.fn()} onConfirmCsv={onConfirm} labNotes={notes} />)
    fireEvent.click(screen.getByRole('button', { name: 'Enrich the first one' }))
    const form = await screen.findByTestId('csvc-form')
    expect(within(form).getByTestId('csvc-lab-note').textContent).toMatch(/Filled in from your Lab note/)
    expect(within(form).getByLabelText(/Initial stop price/).value).toBe('4998.25')
    expect(within(form).getByLabelText(/Fees/).value).toBe('9.90')
    expect(within(form).getByLabelText(/Setup/).value).toBe('ORB')
    // the rules answer is never filled in — the Lab note's answer is a hint and the owner answers here
    expect(within(form).getByRole('radio', { name: 'Yes' }).checked).toBe(false)
    expect(within(form).getByTestId('csvc-lab-rules-hint').textContent).toMatch(/Your Lab note says: yes/)
    for (const k of ['stop', 'fees', 'setupTag']) expect(within(form).getByTestId(`csvc-lab-${k}`).textContent).toBe('from your Lab note')
    expect(onConfirm).not.toHaveBeenCalled() // nothing is saved by the prefill
    fireEvent.click(within(form).getByRole('radio', { name: 'Yes' }))
    fireEvent.change(within(form).getByLabelText(/Fees/), { target: { value: '12.00' } })
    expect(within(form).queryByTestId('csvc-lab-fees')).toBeNull() // the owner's value now
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm trade' }))
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1))
    const [id, patch] = onConfirm.mock.calls[0]
    expect(id).toBe('a')
    expect(patch.csvConfirm).toMatchObject({ stopPrice: 4998.25, fees: 12, ruleAdherence: true, rBasis: 'stop' })
    expect(patch.setupTag).toBe('ORB')
  })
  it('no prefill for a trip on another account label (coverage check)', async () => {
    render(<JournalPanel entries={[csvRec('a', { accountLabel: 'Eval-2' })]} onRecordOutcome={vi.fn()} onDelete={vi.fn()} onConfirmCsv={vi.fn()} labNotes={notes} />)
    fireEvent.click(screen.getByRole('button', { name: 'Enrich the first one' }))
    const form = await screen.findByTestId('csvc-form')
    expect(within(form).queryByTestId('csvc-lab-note')).toBeNull()
    expect(within(form).getByLabelText(/Initial stop price/).value).toBe('')
    expect(within(form).getByRole('radio', { name: 'Yes' }).checked).toBe(false)
  })
  it('"Next trade to confirm" collapses the row it leaves', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined)
    render(<JournalPanel entries={[csvRec('a'), csvRec('b', { ts: '2026-10-28T15:05:00.000Z' })]} onRecordOutcome={vi.fn()} onDelete={vi.fn()} onConfirmCsv={onConfirm} labNotes={notes} />)
    fireEvent.click(screen.getByRole('button', { name: 'Enrich the first one' }))
    const form = await screen.findByTestId('csvc-form')
    fireEvent.click(within(form).getByRole('radio', { name: 'Yes' }))
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm trade' }))
    await within(form).findByRole('button', { name: 'Next trade to confirm' })
    fireEvent.click(within(form).getByRole('button', { name: 'Next trade to confirm' }))
    const rowA = document.querySelector('li[data-entry-id="a"]')
    await waitFor(() => expect(rowA.querySelector('.jr__head').getAttribute('aria-expanded')).toBe('false'))
    expect(document.querySelector('li[data-entry-id="b"] .jr__head').getAttribute('aria-expanded')).toBe('true')
  })
})

describe('declaration (D4): the Session Check losing-trade count is a one-tap suggestion, never a prefill', () => {
  // V1.8: the CSV's before-fees count is now prefilled ("from CSV · before fees"); the Session Check's own count, when it
  // differs, is still offered as a one-tap suggestion — never applied by itself
  it('shows the count, fills it only on a tap, labelled; the Lab fee arrives labelled "from Lab"', async () => {
    const { default: SessionDeclaration } = await import('./session/SessionDeclaration.jsx')
    const { journalDayOf } = await import('../session/sessionReconcile.js')
    const journal = journalDayOf([], '2026-10-28')
    const csvRow = { trades: 4, losersGross: 1, provisional: 0, accounts: 1, breakEvenGross: 0, unproven: 0, feesEntered: 1, feesCents: 1980, winnersGross: 3, grossCents: 105000 }
    render(<SessionDeclaration tradeDate="2026-10-28" journal={journal} csvRow={csvRow} live={{ trades: 4, losses: 2 }} onConfirm={vi.fn()} idPrefix="t" />)
    fireEvent.click(screen.getByRole('button', { name: /^Declare this session/ }))
    expect(screen.getByLabelText(/^Losing trades/).value).toBe('1') // the CSV's count before fees — a minimum
    expect(screen.getByText('from CSV · before fees')).toBeTruthy()
    expect(screen.getByLabelText(/^Fees and commission/).value).toBe('19.80')
    expect(screen.getByText('from your Lab note')).toBeTruthy()
    const s = screen.getByTestId('t-losses-suggest')
    expect(s.textContent).toMatch(/Your Session Check recorded 2 losing trades for .*Oct.*28.*\(as you counted them during the session\)/)
    fireEvent.click(within(s).getByRole('button', { name: 'Use 2' }))
    expect(screen.getByLabelText(/^Losing trades/).value).toBe('2')
    expect(screen.getByText('from your Session Check')).toBeTruthy()
  })
})

describe('quick-log outcome (V1.3): "Followed rules" has no default', () => {
  const snap = (extra = {}) => ({ id: 's1', ts: '2026-10-28T14:05:00.000Z', strategy: 'x', inputsSnapshot: { tradeDate: '2026-10-28' }, outcome: { resultR: 0, pnl: 0, ruleAdherence: true, notes: '', tags: [] }, outcomeRecorded: false, ...extra })
  it('an unrecorded snapshot shows no answer and cannot be recorded until the trader answers', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<JournalPanel entries={[snap()]} onRecordOutcome={onSave} onDelete={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /no outcome yet/ }))
    const yesR = screen.getByRole('radio', { name: 'Yes' }), noR = screen.getByRole('radio', { name: 'No' })
    expect(yesR.checked).toBe(false); expect(noR.checked).toBe(false) // the schema's stored true is not the trader's answer
    expect(screen.getByRole('button', { name: 'Record outcome' }).disabled).toBe(true)
    expect(screen.getByTestId('jr-rules-needed')).toBeTruthy()
    fireEvent.click(noR)
    fireEvent.click(screen.getByRole('button', { name: 'Record outcome' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0][1].ruleAdherence).toBe(false)
  })
  it('a recorded outcome shows the stored answer', () => {
    render(<JournalPanel entries={[snap({ outcomeRecorded: true, outcome: { resultR: 1, pnl: 50, ruleAdherence: false, notes: '', tags: [] } })]} onRecordOutcome={vi.fn()} onDelete={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /outcome recorded/ }))
    expect(screen.getByRole('radio', { name: 'No' }).checked).toBe(true)
    expect(screen.getByRole('button', { name: 'Update outcome' }).disabled).toBe(false)
  })
})
