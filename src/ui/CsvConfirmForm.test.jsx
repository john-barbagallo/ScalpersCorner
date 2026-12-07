// V1.1 — confirming a CSV round trip in the Journal (UI). Synthetic records; the writer is a mock.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import JournalPanel from './JournalPanel.jsx'
import { csvConfirmState } from '../journal/csvConfirmState.js'

afterEach(cleanup)

const csvRec = (id = 'csv-a', extra = {}) => ({
  id, source: 'tradovate-csv', ts: '2026-10-28T14:05:00.000Z', accountLabel: 'Eval-1', attribution: 'csv-label', accountId: null,
  instrument: 'MESZ6', direction: 'long', setupTag: '', importedTripKey: 'k', importedFillIds: ['1', '2'],
  sizeSuggestion: { stopPts: null, contracts: 2 },
  roundTrip: { entryAvg: 5000.25, exitAvg: 5002.75, grossPnl: 25, commission: null, stopPrice: null, qty: 2, maxPosition: 2, entryTs: '2026-10-28T14:00:00.000Z', exitTs: '2026-10-28T14:05:00.000Z' },
  outcome: { resultR: null, pnl: null, ruleAdherence: null, notes: '', tags: ['imported', 'csv'], rSource: null },
  outcomeRecorded: false, csvSource: { syncId: id, fingerprint: 'fp-' + id, tradingDay: '2026-10-28' }, ...extra,
})
const manual = (id) => ({
  id, source: 'manual-entry', instrument: 'MES', instrumentRoot: 'MES', direction: 'long', tradeDate: '2026-10-28', ts: '2026-10-28T14:05:00.000Z',
  manual: { entryTs: '2026-10-28T14:00:10.000Z', exitTs: '2026-10-28T14:05:00.000Z', qty: 2, entryAvg: 5000.25, exitAvg: 5002.75, riskUsd: null },
  outcome: { resultR: null, pnl: 25, pnlBasis: 'gross', ruleAdherence: true }, outcomeRecorded: true,
})
const panel = (entries, onConfirmCsv) => render(<JournalPanel entries={entries} onRecordOutcome={vi.fn()} onDelete={vi.fn()} onConfirmCsv={onConfirmCsv} />)

describe('Journal — CSV trades to confirm', () => {
  it('lists how many CSV trips wait, and "Confirm the first one" opens its form (CSV figures shown, not editable)', async () => {
    panel([csvRec('a'), csvRec('b', { ts: '2026-10-28T13:05:00.000Z' })], vi.fn())
    expect(screen.getByTestId('jr-csv-todo').textContent).toMatch(/2 CSV round trips to enrich \(optional\)/)
    fireEvent.click(screen.getByRole('button', { name: 'Enrich the first one' }))
    const form = await screen.findByTestId('csvc-form')
    expect(within(form).getByText(/5,000\.25/)).toBeTruthy()
    expect(within(form).getByText('+$25.00')).toBeTruthy()
    // the CSV prices are not inputs
    expect(within(form).queryByDisplayValue('5000.25')).toBeNull()
    // the OLDEST waiting trip is opened first (b exits at 13:05)
    expect(form.closest('li').getAttribute('data-entry-id')).toBe('b')
  })
  it('the rules answer is required; a valid confirmation sends only the confirmation fields', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined)
    panel([csvRec()], onConfirm)
    fireEvent.click(screen.getByRole('button', { name: /CSV round trip/ }))
    const form = screen.getByTestId('csvc-form')
    fireEvent.change(within(form).getByLabelText('Initial stop price'), { target: { value: '4999.25' } })
    fireEvent.change(within(form).getByLabelText('Fees ($, total)'), { target: { value: '2.48' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm trade' }))
    expect(onConfirm).not.toHaveBeenCalled()
    expect(within(form).getAllByText(/follow your rules on this trade\? Choose/).length).toBeGreaterThan(0)
    fireEvent.click(within(form).getByRole('radio', { name: 'Yes' }))
    expect(within(form).getByTestId('csvc-preview').textContent).toMatch(/Net \+\$22\.52.*R 2\.5/)
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm trade' }))
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1))
    const [id, patch, expected] = onConfirm.mock.calls[0]
    expect(id).toBe('csv-a')
    expect(Object.keys(patch).sort()).toEqual(['csvConfirm', 'outcome', 'outcomeRecorded', 'setupTag'])
    expect(patch.csvConfirm).toMatchObject({ fingerprint: 'fp-csv-a', revision: 1, netPnl: 22.52, resultR: 2.5, ruleAdherence: true, duplicateOf: null })
    expect(typeof expected).toBe('string')
    expect(await within(form).findByText(/now counts in Insights/)).toBeTruthy()
  })
  it('a look-alike manual trade must be resolved first: "Same trade" marks the CSV trip as its duplicate', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined)
    panel([csvRec(), manual('m1')], onConfirm)
    fireEvent.click(screen.getByRole('button', { name: /CSV round trip/ }))
    const form = screen.getByTestId('csvc-form')
    expect(within(form).getByTestId('csvc-match').textContent).toMatch(/looks like a trade you entered by hand/)
    fireEvent.click(within(form).getByRole('radio', { name: 'Yes' }))
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm trade' }))
    expect(onConfirm).not.toHaveBeenCalled()
    expect(within(form).getByText(/First choose below: is this the same trade/)).toBeTruthy()
    fireEvent.click(within(form).getByRole('button', { name: /Same trade — keep the manual one/ }))
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1))
    const patch = onConfirm.mock.calls[0][1]
    expect(patch).toMatchObject({ outcomeRecorded: false, csvConfirm: { duplicateOf: 'm1', ruleAdherence: null } })
    expect(csvConfirmState({ ...csvRec(), ...patch })).toBe('duplicate')
  })
  it('"They are different trades" lets the owner confirm, and the answer is stored with the confirmation', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined)
    panel([csvRec(), manual('m1')], onConfirm)
    fireEvent.click(screen.getByRole('button', { name: /CSV round trip/ }))
    const form = screen.getByTestId('csvc-form')
    fireEvent.click(within(form).getByLabelText(/They are different trades/))
    fireEvent.click(within(form).getByRole('radio', { name: 'No' }))
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm trade' }))
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1))
    expect(onConfirm.mock.calls[0][1].csvConfirm).toMatchObject({ distinctFrom: ['m1'], ruleAdherence: false, netPnl: null, grossPnl: 25 })
  })
  it('a refused save (changed elsewhere) keeps the form and says what happened', async () => {
    const onConfirm = vi.fn().mockRejectedValue(Object.assign(new Error('x'), { code: 'stale-confirm' }))
    panel([csvRec()], onConfirm)
    fireEvent.click(screen.getByRole('button', { name: /CSV round trip/ }))
    const form = screen.getByTestId('csvc-form')
    fireEvent.click(within(form).getByRole('radio', { name: 'Yes' }))
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm trade' }))
    expect(await within(form).findByText(/changed elsewhere/)).toBeTruthy()
  })
  it('UX M1: under "Show only these", a trade confirmed there stays shown (result + Next kept) until the filter changes', async () => {
    let entries = [csvRec('a'), csvRec('b', { ts: '2026-10-28T13:05:00.000Z' })]
    const onConfirm = vi.fn(async (id, patch) => { entries = entries.map((e) => (e.id === id ? { ...e, ...patch, csvConfirm: { ...patch.csvConfirm, revision: 1 } } : e)); view.rerender(<JournalPanel entries={entries} onRecordOutcome={vi.fn()} onDelete={vi.fn()} onConfirmCsv={onConfirm} />) })
    const view = render(<JournalPanel entries={entries} onRecordOutcome={vi.fn()} onDelete={vi.fn()} onConfirmCsv={onConfirm} />)
    fireEvent.click(screen.getByRole('button', { name: 'Show only these' }))
    fireEvent.click(screen.getByRole('button', { name: 'Enrich the first one' }))
    const form = await screen.findByTestId('csvc-form')
    expect(form.closest('li').getAttribute('data-entry-id')).toBe('b')
    fireEvent.click(within(form).getByRole('radio', { name: 'Yes' }))
    fireEvent.click(within(form).getByRole('button', { name: 'Confirm trade' }))
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1))
    const row = document.querySelector('li.jr[data-entry-id="b"]')
    expect(row).toBeTruthy()
    expect(within(row).getByTestId('jr-csv-state').textContent).toBe('CSV · confirmed by you')
    expect(await within(row).findByRole('button', { name: 'Next trade to confirm' })).toBeTruthy()
    fireEvent.click(within(row).getByRole('button', { name: 'Next trade to confirm' }))
    await waitFor(() => expect(document.querySelector('li.jr[data-entry-id="a"] [data-testid="csvc-form"]')).toBeTruthy())
  })
  it('a mistaken answer is corrected in place: "different" -> "same trade", and "same trade" -> its own trade', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined)
    const diff = { ...csvRec(), outcomeRecorded: true, setupTag: '',
      outcome: { resultR: null, pnl: 25, pnlBasis: 'gross', ruleAdherence: true, notes: '', tags: ['imported', 'csv'], rSource: null },
      csvConfirm: { version: 1, fingerprint: 'fp-csv-a', revision: 1, stopPrice: null, fees: null, pointValue: 5, points: 2.5, riskPts: null, riskUsd: null, grossPnl: 25, netPnl: null, resultR: null, rBasis: null, ruleAdherence: true, duplicateOf: null, distinctFrom: ['m1'] } }
    const v1 = panel([diff, manual('m1')], onConfirm)
    fireEvent.click(screen.getByRole('button', { name: /CSV round trip/ }))
    let form = screen.getByTestId('csvc-form')
    expect(within(form).getByLabelText(/They are different trades/).checked).toBe(true)
    fireEvent.click(within(form).getByRole('button', { name: /Same trade — keep the manual one/ }))
    // a CONFIRMED trip is asked first (it clears the confirmation); Cancel writes nothing
    expect(within(form).getByTestId('csvc-ask-dup').textContent).toMatch(/stop, fees, rules answer and notes .* are cleared/)
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }))
    expect(within(form).queryByTestId('csvc-ask-dup')).toBeNull()
    expect(onConfirm).not.toHaveBeenCalled()
    fireEvent.click(within(form).getByRole('button', { name: /Same trade — keep the manual one/ }))
    fireEvent.click(within(form).getByRole('button', { name: 'Yes, it is the same trade' }))
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1))
    expect(onConfirm.mock.calls[0][1].csvConfirm).toMatchObject({ revision: 2, duplicateOf: 'm1', distinctFrom: [] })
    v1.unmount()
    // and back: the duplicate is confirmed as its own trade after all
    const onConfirm2 = vi.fn().mockResolvedValue(undefined)
    const dup = { ...diff, ...onConfirm.mock.calls[0][1], csvConfirm: { ...onConfirm.mock.calls[0][1].csvConfirm } }
    panel([dup, manual('m1')], onConfirm2)
    fireEvent.click(screen.getByRole('button', { name: /CSV round trip/ }))
    expect(screen.getByTestId('csvc-duplicate').textContent).toMatch(/then both count.*delete the manual trade first/)
    fireEvent.click(within(screen.getByTestId('csvc-duplicate')).getByRole('button', { name: 'They are different trades — confirm this one too' }))
    form = screen.getByTestId('csvc-form')
    // Cancel goes back to the duplicate view without writing
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel — keep it as the same trade' }))
    expect(screen.getByTestId('csvc-duplicate')).toBeTruthy()
    fireEvent.click(within(screen.getByTestId('csvc-duplicate')).getByRole('button', { name: 'They are different trades — confirm this one too' }))
    form = screen.getByTestId('csvc-form')
    fireEvent.click(within(form).getByRole('radio', { name: 'Yes' }))
    fireEvent.click(within(form).getByRole('button', { name: /Confirm trade|Update confirmation/ }))
    await waitFor(() => expect(onConfirm2).toHaveBeenCalledTimes(1))
    expect(onConfirm2.mock.calls[0][1].csvConfirm).toMatchObject({ revision: 3, duplicateOf: null, distinctFrom: ['m1'], ruleAdherence: true })
  })
  it('the row badge shows the state; a confirmed trip no longer appears in the to-do', () => {
    const done = { ...csvRec('z'), setupTag: '', outcomeRecorded: true,
      outcome: { resultR: null, pnl: 25, pnlBasis: 'gross', ruleAdherence: true, notes: '', tags: ['imported', 'csv'], rSource: null },
      csvConfirm: { version: 1, fingerprint: 'fp-z', revision: 1, grossPnl: 25, netPnl: null, resultR: null, ruleAdherence: true, duplicateOf: null, distinctFrom: [] } }
    panel([done], vi.fn())
    expect(screen.getByTestId('jr-csv-state').textContent).toBe('CSV · confirmed by you')
    expect(screen.queryByTestId('jr-csv-todo')).toBeNull()
  })
})
