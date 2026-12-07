// V1.3 — Confirm by trade date: one pass per ES trade date, an explicit rules answer per trade, one Save, the unchanged
// writer per row, look-alikes reviewed on their own, completed rows collapsed. Synthetic records; the writer is a mock.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import JournalPanel from './JournalPanel.jsx'
import { csvByTradeDate } from './CsvDayConfirm.jsx'
import { confirmFingerprint, validateCsvConfirm, confirmPatch } from '../journal/csvConfirm.js'

afterEach(cleanup)

let n = 0
const csvRec = (day, hh, extra = {}) => {
  const id = `c${++n}`
  const entryTs = `${day}T${hh}:00:00.000Z`, exitTs = `${day}T${hh}:05:00.000Z`
  return {
    id, source: 'tradovate-csv', ts: exitTs, accountLabel: 'Eval-1', attribution: 'csv-label', accountId: null,
    instrument: 'MESZ6', direction: 'long', setupTag: '', importedTripKey: 'k-' + id, importedFillIds: [id + 'a', id + 'b'],
    roundTrip: { entryAvg: 5000.25, exitAvg: 5002.75, grossPnl: 25, commission: null, stopPrice: null, qty: 2, maxPosition: 2, entryTs, exitTs },
    outcome: { resultR: null, pnl: null, ruleAdherence: null, notes: '', tags: ['imported', 'csv'], rSource: null },
    outcomeRecorded: false, csvSource: { syncId: id, fingerprint: 'fp-' + id, tradingDay: day }, ...extra,
  }
}
const open = (entries, onConfirm, labNotes = null) => {
  render(<JournalPanel entries={entries} onRecordOutcome={vi.fn()} onDelete={vi.fn()} onConfirmCsv={onConfirm} labNotes={labNotes} />)
  fireEvent.click(screen.getByRole('button', { name: 'Enrich by trade date' }))
  return screen.getByTestId('cdc')
}
const rowsOf = (cdc) => within(cdc).getAllByTestId('cdc-row')
const yes = (row) => fireEvent.click(within(row).getByRole('radio', { name: 'Rules yes' }))
const no = (row) => fireEvent.click(within(row).getByRole('radio', { name: 'Rules no' }))

describe('Confirm by trade date', () => {
  it('opens on the oldest trade date with work; only that date\'s unconfirmed trades are rows', () => {
    const a = csvRec('2026-10-27', '14'), b = csvRec('2026-10-28', '14'), c = csvRec('2026-10-28', '15')
    const cdc = open([b, c, a], vi.fn())
    expect(rowsOf(cdc).map((r) => r.getAttribute('data-entry-id'))).toEqual([a.id])
    fireEvent.change(within(cdc).getByLabelText('Trade date'), { target: { value: '2026-10-28' } })
    expect(rowsOf(cdc).map((r) => r.getAttribute('data-entry-id'))).toEqual([b.id, c.id])
  })
  it('nothing is saved without an answer; one Save confirms exactly the answered trades with the unchanged writer', async () => {
    const a = csvRec('2026-10-28', '14'), b = csvRec('2026-10-28', '15'), c = csvRec('2026-10-28', '16')
    const onConfirm = vi.fn().mockResolvedValue(undefined)
    const cdc = open([a, b, c], onConfirm)
    expect(within(cdc).getByTestId('cdc-save').disabled).toBe(true)
    const [ra, rb] = rowsOf(cdc)
    yes(ra)
    fireEvent.change(within(ra).getByLabelText(/Initial stop price/), { target: { value: '4998.25' } })
    no(rb)
    expect(within(cdc).getByTestId('cdc-save').textContent).toBe('Confirm 2 answered trades')
    expect(cdc.textContent).toMatch(/1 without an answer stay to confirm/)
    fireEvent.click(within(cdc).getByTestId('cdc-save'))
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(2))
    const [[idA, pA, expA], [idB, pB, expB]] = onConfirm.mock.calls
    expect([idA, idB]).toEqual([a.id, b.id])
    expect(expA).toBe(confirmFingerprint(a)) // the same stale-write protection as the single form
    expect(pA.csvConfirm).toMatchObject({ revision: 1, ruleAdherence: true, stopPrice: 4998.25, rBasis: 'stop', fees: null })
    expect(pB.csvConfirm).toMatchObject({ ruleAdherence: false, stopPrice: null, resultR: null })
    expect(pB.outcome.pnlBasis).toBe('gross')
    await waitFor(() => expect(cdc.textContent).toMatch(/Confirmed 2 trades/))
  })
  it('an answered trade with an invalid stop is not saved and says why', async () => {
    const a = csvRec('2026-10-28', '14')
    const onConfirm = vi.fn().mockResolvedValue(undefined)
    const cdc = open([a], onConfirm)
    const [ra] = rowsOf(cdc)
    yes(ra)
    fireEvent.change(within(ra).getByLabelText(/Initial stop price/), { target: { value: '5001' } }) // above a long's entry
    expect(within(ra).queryByText(/below the average entry/)).toBeNull() // not while typing
    fireEvent.blur(within(ra).getByLabelText(/Initial stop price/))
    expect(within(ra).getByText(/below the average entry/)).toBeTruthy()
    fireEvent.click(within(cdc).getByTestId('cdc-save'))
    expect(onConfirm).not.toHaveBeenCalled()
    expect(cdc.textContent).toMatch(/Not saved: fix the trade marked below/)
  })
  it('a look-alike of a manual trade is never confirmed here — it is reviewed on its own', () => {
    const a = csvRec('2026-10-28', '14')
    const manual = { id: 'm1', source: 'manual-entry', instrument: 'MES', instrumentRoot: 'MES', direction: 'long', tradeDate: '2026-10-28', ts: a.ts,
      manual: { entryTs: '2026-10-28T14:00:20.000Z', exitTs: '2026-10-28T14:05:00.000Z', qty: 2, entryAvg: 5000.25, exitAvg: 5002.75 }, outcome: { pnl: 25, ruleAdherence: true }, outcomeRecorded: true }
    const cdc = open([a, manual], vi.fn())
    const [ra] = rowsOf(cdc)
    expect(within(ra).queryByRole('radio')).toBeNull()
    fireEvent.click(within(ra).getByRole('button', { name: 'Review it on its own' }))
    expect(screen.getByTestId('cdc').closest('[hidden]')).toBeTruthy() // hidden, answers kept
    expect(document.querySelector(`li[data-entry-id="${a.id}"] .jr__head`).getAttribute('aria-expanded')).toBe('true')
  })
  it('a writer refusal is shown on its trade; the others are saved', async () => {
    const a = csvRec('2026-10-28', '14'), b = csvRec('2026-10-28', '15')
    const onConfirm = vi.fn().mockImplementation(async (id) => { if (id === a.id) throw Object.assign(new Error('x'), { code: 'stale-confirm' }) })
    const cdc = open([a, b], onConfirm)
    const [ra, rb] = rowsOf(cdc)
    yes(ra); yes(rb)
    fireEvent.click(within(cdc).getByTestId('cdc-save'))
    await waitFor(() => expect(cdc.textContent).toMatch(/Confirmed 1 trade.*1 not saved/))
    expect(rowsOf(cdc)[0].querySelector('.mt-err').textContent).toMatch(/changed elsewhere/)
  })
  it('the Lab note prefills (labelled) and confirmed trades collapse to one line each', async () => {
    const a = csvRec('2026-10-28', '14')
    const notes = { [a.importedTripKey]: { account: 'Eval-1', day: '2026-10-28', stop: 4998.25, rules: true, setup: 'ORB', feesCents: 990 } }
    const { rerender } = render(<JournalPanel entries={[a]} onRecordOutcome={vi.fn()} onDelete={vi.fn()} onConfirmCsv={vi.fn()} labNotes={notes} />)
    fireEvent.click(screen.getByRole('button', { name: 'Enrich by trade date' }))
    let cdc = screen.getByTestId('cdc')
    const [ra] = rowsOf(cdc)
    expect(within(ra).getByRole('radio', { name: 'Rules yes' }).checked).toBe(false) // a hint, never an answer
    expect(within(ra).getByTestId('cdc-lab-rules-hint').textContent).toBe('Lab note: yes')
    expect(within(cdc).getByTestId('cdc-save').disabled).toBe(true)
    expect(within(ra).getByLabelText(/Initial stop price/).value).toBe('4998.25')
    expect(within(ra).getByLabelText(/Fees/).value).toBe('9.90')
    expect(within(ra).getAllByText('from your Lab note').length).toBe(3)
    // the record now stored as confirmed: one compact line, no inputs
    const v = validateCsvConfirm(a, { stop: '4998.25', fees: '9.90', ruleAdherence: true, setupTag: 'ORB', notes: '', tags: '', resultR: '' })
    const done = { ...a, ...confirmPatch(v.value, 1, []) }
    rerender(<JournalPanel entries={[done, csvRec('2026-10-29', '14')]} onRecordOutcome={vi.fn()} onDelete={vi.fn()} onConfirmCsv={vi.fn()} labNotes={notes} />)
    cdc = screen.getByTestId('cdc')
    expect(within(cdc).getAllByTestId('cdc-done')[0].textContent).toMatch(/rules yes · 1.25R · net \+\$15.10/)
    expect(within(cdc).queryAllByTestId('cdc-row').length).toBe(0)
    fireEvent.click(within(cdc).getByRole('button', { name: /Next trade date/ }))
    expect(rowsOf(screen.getByTestId('cdc')).length).toBe(1)
  })
  it('groups by the stored trading day (the Lab\'s 18:00 ET day)', () => {
    const g = csvByTradeDate([csvRec('2026-10-28', '23')])
    expect(Object.keys(g)).toEqual(['2026-10-28'])
  })
})

describe('review fix (fin M2): a row changed elsewhere after the owner started on it is refused', () => {
  it('the save sends the fingerprint the owner answered, and refuses a row whose record moved on', async () => {
    const a = csvRec('2026-10-30', '14')
    const onConfirm = vi.fn().mockResolvedValue(undefined)
    const { rerender } = render(<JournalPanel entries={[a]} onRecordOutcome={vi.fn()} onDelete={vi.fn()} onConfirmCsv={onConfirm} />)
    fireEvent.click(screen.getByRole('button', { name: 'Enrich by trade date' }))
    yes(rowsOf(screen.getByTestId('cdc'))[0])
    // another tab / device re-synced the trip: its content (setup) changed under the open list
    rerender(<JournalPanel entries={[{ ...a, setupTag: 'edited elsewhere' }]} onRecordOutcome={vi.fn()} onDelete={vi.fn()} onConfirmCsv={onConfirm} />)
    fireEvent.click(within(screen.getByTestId('cdc')).getByTestId('cdc-save'))
    await waitFor(() => expect(screen.getByTestId('cdc').textContent).toMatch(/changed elsewhere after you started on it/))
    expect(onConfirm).not.toHaveBeenCalled()
  })
})
