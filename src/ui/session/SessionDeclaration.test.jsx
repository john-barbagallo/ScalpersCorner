// SessionDeclaration (component): explicit confirmation, labelled CSV prefill, errors announced and focused, the saved
// record and its reopen, stale handling. SYNTHETIC data.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, waitFor, act } from '@testing-library/react'
import SessionDeclaration from './SessionDeclaration.jsx'
import { journalDayOf } from '../../session/sessionReconcile.js'
import { declarationRecord, validateDeclaration, emptyDeclarationForm } from '../../session/declaration.js'

afterEach(cleanup)
const D = '2026-10-20'
const j0 = journalDayOf([], D)
const csvRow = { trades: 2, losersGross: 1, provisional: 0, accounts: 1, grossCents: -3150 }
const stored = (over = {}) => ({ tradeDate: D, declaration: declarationRecord(validateDeclaration({ ...emptyDeclarationForm(), trades: '2', losses: '1', confirmAll: true, ...over }).value, 1) })
const form = () => screen.getByRole('form')
const type = (label, v) => fireEvent.change(within(form()).getByLabelText(label), { target: { value: v } })

describe('SessionDeclaration', () => {
  it('not declared: says the Journal is not assumed complete; opening focuses the first field', async () => {
    render(<SessionDeclaration tradeDate={D} journal={j0} onConfirm={vi.fn()} />)
    expect(screen.getByText('Not declared')).toBeTruthy()
    expect(document.querySelector('.ss-note').textContent).toMatch(/is not assumed to hold every trade/)
    fireEvent.click(screen.getByRole('button', { name: 'Declare this session' }))
    await waitFor(() => expect(document.activeElement).toBe(within(form()).getByLabelText(/^Trades you took/)))
  })
  it('errors: one summary, focused, with links to the fields; nothing saved', async () => {
    const onConfirm = vi.fn()
    render(<SessionDeclaration tradeDate={D} journal={j0} onConfirm={onConfirm} />)
    fireEvent.click(screen.getByRole('button', { name: 'Declare this session' }))
    fireEvent.click(within(form()).getByRole('button', { name: 'Confirm session complete' }))
    const summary = form().querySelector('.mt-summary')
    expect(within(summary).getAllByRole('link').map((a) => a.textContent)).toEqual(['Trades you took', 'Losing trades (after commission)', 'Confirmation'])
    await waitFor(() => expect(document.activeElement).toBe(summary))
    expect(within(form()).getByLabelText(/^Trades you took/).getAttribute('aria-invalid')).toBe('true')
    expect(onConfirm).not.toHaveBeenCalled()
  })
  it('typing keeps focus in the field (no remount per keystroke)', () => {
    render(<SessionDeclaration tradeDate={D} journal={j0} onConfirm={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Declare this session' }))
    const input = within(form()).getByLabelText(/^Gross P&L/)
    input.focus()
    fireEvent.change(input, { target: { value: '12' } })
    expect(within(form()).getByLabelText(/^Gross P&L/)).toBe(input)
    expect(document.activeElement).toBe(input)
  })
  it('CSV prefill labelled; confirm sends the value, the evidence, the Journal and the discrepancies with revision 0', async () => {
    const onConfirm = vi.fn(async () => {})
    render(<SessionDeclaration tradeDate={D} journal={j0} csvRow={csvRow} onConfirm={onConfirm} />)
    fireEvent.click(screen.getByRole('button', { name: 'Declare this session' }))
    expect(within(form()).getByLabelText(/^Trades you took/).value).toBe('2')
    expect(within(form()).getByLabelText(/^Gross P&L/).value).toBe('-31.50')
    expect(within(form()).getAllByText('from CSV')).toHaveLength(2)
    type(/^Trades you took/, '3') // the owner's own number
    expect(within(form()).getAllByText('from CSV')).toHaveLength(1)
    // V1.8: the losing trades arrive as the CSV's before-fees count — the owner confirms it as theirs
    expect(within(form()).getByLabelText(/^Losing trades/).value).toBe('1')
    expect(within(form()).getByText('from CSV · before fees')).toBeTruthy()
    fireEvent.click(within(form()).getByRole('button', { name: '1 is my count after commission' }))
    expect(within(form()).queryByText('from CSV · before fees')).toBe(null)
    fireEvent.click(within(form()).getByLabelText(/These are all my trades/))
    expect(within(form()).getByText(/The CSV shows 2 round trips; you declared 3/)).toBeTruthy()
    await act(async () => { fireEvent.click(within(form()).getByRole('button', { name: 'Confirm session complete' })) })
    expect(onConfirm).toHaveBeenCalledTimes(1)
    const [value, extras, rev] = onConfirm.mock.calls[0]
    expect(value).toMatchObject({ trades: 3, losses: 1, grossCents: -3150, fromCsv: ['gross'] })
    expect(extras.csvEvidence).toMatchObject({ trades: 2, losersMin: 1, grossCents: -3150 })
    expect(extras.journal.records).toBe(0)
    expect(extras.discrepancies.map((x) => [x.key, x.kind])).toEqual(expect.arrayContaining([['journal-trades', 'missing'], ['csv-trades', 'conflict']]))
    expect(rev).toBe(0)
    expect(screen.getAllByText(/confirmed complete — 2 items need attention/).length).toBeGreaterThan(0)
  })
  it('fin review: re-confirming on a device without the CSV keeps the stored CSV evidence and its comparison', async () => {
    const onConfirm = vi.fn(async () => {})
    const csvEvidence = { trades: 2, losersMin: 1, winnersGross: 1, breakEvenGross: 0, grossCents: -3150, provisional: 0, accounts: 1, unproven: 0, feesEntered: false }
    render(<SessionDeclaration tradeDate={D} session={{ ...stored({ trades: '3' }), csvEvidence }} journal={j0} csvRow={null} onConfirm={onConfirm} />)
    fireEvent.click(screen.getByRole('button', { name: 'Review or correct' }))
    fireEvent.click(within(form()).getByLabelText(/These are all my trades/))
    await act(async () => { fireEvent.click(within(form()).getByRole('button', { name: 'Confirm session complete' })) })
    const [, extras] = onConfirm.mock.calls[0]
    expect(extras.csvEvidence).toEqual(csvEvidence)
    expect(extras.discrepancies.find((x) => x.key === 'csv-trades')).toMatchObject({ kind: 'conflict' })
  })
  it('a stored declaration: evidence table, reopen with its revision; a stale save is reported', async () => {
    const onReopen = vi.fn(async () => {})
    const onConfirm = vi.fn(async () => { throw Object.assign(new Error('stale'), { code: 'stale-session' }) })
    render(<SessionDeclaration tradeDate={D} session={stored()} journal={journalDayOf([{ id: 'a', source: 'manual-entry', tradeDate: D, ts: `${D}T15:00:00Z`, outcomeRecorded: true, outcome: { pnl: -20, resultR: -1, pnlBasis: 'net' } }], D)} onConfirm={onConfirm} onReopen={onReopen} />)
    expect(screen.getByText('Declared — needs attention')).toBeTruthy()
    expect(screen.getByRole('table')).toBeTruthy()
    expect(screen.getByText(/1 of your 2 declared trades is not in the Journal/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Reopen (mark not complete)' }))
    expect(onReopen).not.toHaveBeenCalled() // asks first
    fireEvent.click(screen.getByRole('button', { name: 'Keep it complete' }))
    fireEvent.click(screen.getByRole('button', { name: 'Reopen (mark not complete)' }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Yes, reopen' })) })
    expect(onReopen).toHaveBeenCalledWith(1)
    fireEvent.click(screen.getByRole('button', { name: 'Review or correct' }))
    expect(within(form()).getByLabelText(/^Trades you took/).value).toBe('2')
    fireEvent.click(within(form()).getByLabelText(/These are all my trades/))
    await act(async () => { fireEvent.click(within(form()).getByRole('button', { name: 'Confirm session complete' })) })
    expect(onConfirm.mock.calls[0][2]).toBe(1)
    expect(screen.getByText(/changed on another tab or device; the latest is shown above/)).toBeTruthy()
  })
})

// V1.8 CSV-first (owner / the reviewer 2026-11-03): coverage, the before-fees losing count, and a CSV that changes mid-edit
describe('SessionDeclaration — CSV-first (V1.8)', () => {
  const multi = { trades: 6, losersGross: 2, provisional: 0, accounts: 2, grossCents: 27500, winnersGross: 3, breakEvenGross: 1, unproven: 2, feesEntered: 0, rows: 7, byAccount: { 'Sim Eval 1': 4, 'Sim Eval 2': 2 } }
  it('lists what the CSV covers: labels with their round trips, rows -> round trips, the export edges, known and not known', () => {
    render(<SessionDeclaration tradeDate={D} journal={j0} csvRow={multi} onConfirm={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Declare this session' }))
    const c = screen.getByTestId('sd-coverage').textContent
    expect(c).toMatch(/Account labels included: Sim Eval 1 \(4 round trips\), Sim Eval 2 \(2 round trips\) — each rebuilt on its own, then added\./)
    expect(c).toMatch(/7 export rows → 6 round trips, flat to flat per account\. Your evaluation firm may count trades differently\./)
    expect(c).toMatch(/2 round trips at the edge of the export are not proven complete by the files\./)
    expect(c).toMatch(/Not known from the CSV: losing trades after commission and fees and net P&L\./)
    expect(c).toMatch(/only you can confirm every account/)
    expect(within(form()).getByLabelText(/^Trades you took/).value).toBe('6')
    expect(within(form()).getByLabelText(/^Losing trades/).value).toBe('2')
  })
  it('a CSV that changes while the form is open is shown; the owner\'s figures are not touched; saving waits for an answer', async () => {
    const onConfirm = vi.fn(async () => {})
    const one = { ...multi, trades: 4, losersGross: 1, grossCents: 12500, accounts: 1, rows: 5, byAccount: { 'Sim Eval 1': 4 } }
    const { rerender } = render(<SessionDeclaration tradeDate={D} journal={j0} csvRow={one} onConfirm={onConfirm} />)
    fireEvent.click(screen.getByRole('button', { name: 'Declare this session' }))
    type(/^Gross P&L/, '130.00') // the owner's own figure
    rerender(<SessionDeclaration tradeDate={D} journal={j0} csvRow={multi} onConfirm={onConfirm} />) // a second CSV imported
    const g = screen.getByRole('alert', { name: 'Your CSV changed' })
    expect(g.textContent).toMatch(/It now shows 6 round trips, \+\$275\.00 gross, 2 losing before fees\. Nothing in the form was changed\./)
    expect(within(form()).getByLabelText(/^Trades you took/).value).toBe('4')
    fireEvent.click(within(form()).getByRole('button', { name: '1 is my count after commission' }))
    fireEvent.click(within(form()).getByLabelText(/These are all my trades/))
    await act(async () => { fireEvent.click(within(form()).getByRole('button', { name: 'Confirm session complete' })) })
    expect(onConfirm).not.toHaveBeenCalled()
    expect(form().querySelector('.mt-summary').textContent).toMatch(/CSV evidence: Your CSV changed while this form was open/)
    // use the new figures: only the fields still holding the CSV's figures change; the owner's gross stays
    fireEvent.click(within(g).getByRole('button', { name: 'Use the new CSV figures' }))
    expect(within(form()).getByLabelText(/^Trades you took/).value).toBe('6')
    expect(within(form()).getByLabelText(/^Losing trades/).value).toBe('1') // confirmed by the owner: theirs now, kept
    expect(within(form()).getByLabelText(/^Gross P&L/).value).toBe('130.00')
    expect(screen.queryByRole('alert', { name: 'Your CSV changed' })).toBe(null)
  })
  it('"Keep my figures" answers the change; the declaration then saves with the owner\'s values', async () => {
    const onConfirm = vi.fn(async () => {})
    const one = { ...multi, trades: 4, losersGross: 1, grossCents: 12500, accounts: 1, rows: 5, byAccount: { 'Sim Eval 1': 4 } }
    const { rerender } = render(<SessionDeclaration tradeDate={D} journal={j0} csvRow={one} onConfirm={onConfirm} />)
    fireEvent.click(screen.getByRole('button', { name: 'Declare this session' }))
    rerender(<SessionDeclaration tradeDate={D} journal={j0} csvRow={multi} onConfirm={onConfirm} />)
    fireEvent.click(within(screen.getByRole('alert', { name: 'Your CSV changed' })).getByRole('button', { name: 'Keep my figures' }))
    fireEvent.click(within(form()).getByRole('button', { name: '1 is my count after commission' }))
    fireEvent.click(within(form()).getByLabelText(/These are all my trades/))
    await act(async () => { fireEvent.click(within(form()).getByRole('button', { name: 'Confirm session complete' })) })
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onConfirm.mock.calls[0][0]).toMatchObject({ trades: 4, losses: 1, grossCents: 12500 })
  })
})

describe('SessionDeclaration — CSV-first review fixes (V1.8)', () => {
  const one = { trades: 4, losersGross: 1, provisional: 0, accounts: 1, grossCents: 12500, winnersGross: 2, breakEvenGross: 1, unproven: 0, feesEntered: 0, rows: 5, byAccount: { 'Sim Eval 1': 4 } }
  const two = { ...one, trades: 6, losersGross: 2, grossCents: 27500, accounts: 2, rows: 7, byAccount: { 'Sim Eval 1': 4, 'Sim Eval 2': 2 } }
  const three = { ...two, trades: 7, losersGross: 3, grossCents: 20000, rows: 8, byAccount: { 'Sim Eval 1': 4, 'Sim Eval 2': 3 } }
  const changed = () => screen.queryByRole('alert', { name: 'Your CSV changed' })
  it('after "Keep my figures", a further CSV change is shown again and blocks saving; kept figures are the owner\u2019s', async () => {
    const onConfirm = vi.fn(async () => {})
    const { rerender } = render(<SessionDeclaration tradeDate={D} journal={j0} csvRow={one} onConfirm={onConfirm} />)
    fireEvent.click(screen.getByRole('button', { name: 'Declare this session' }))
    rerender(<SessionDeclaration tradeDate={D} journal={j0} csvRow={two} onConfirm={onConfirm} />)
    fireEvent.click(within(changed()).getByRole('button', { name: 'Keep my figures' }))
    expect(within(form()).queryAllByText('from CSV')).toHaveLength(0) // trades and gross are now the owner's
    expect(within(form()).getByText('from CSV · before fees')).toBeTruthy() // the minimum still needs confirming
    await waitFor(() => expect(document.activeElement).toBe(within(form()).getByLabelText(/^Trades you took/)))
    rerender(<SessionDeclaration tradeDate={D} journal={j0} csvRow={three} onConfirm={onConfirm} />)
    expect(changed().textContent).toMatch(/It now shows 7 round trips/)
    expect(within(changed()).queryByRole('button', { name: 'Use the new CSV figures' })).toBeTruthy() // the losing count still holds the CSV's
    fireEvent.click(within(form()).getByRole('button', { name: '1 is my count after commission' }))
    expect(within(changed()).queryByRole('button', { name: 'Use the new CSV figures' })).toBe(null) // nothing left that it would change
    fireEvent.click(within(form()).getByLabelText(/These are all my trades/))
    await act(async () => { fireEvent.click(within(form()).getByRole('button', { name: 'Confirm session complete' })) })
    expect(onConfirm).not.toHaveBeenCalled()
    fireEvent.click(within(changed()).getByRole('button', { name: 'Keep my figures' }))
    await act(async () => { fireEvent.click(within(form()).getByRole('button', { name: 'Confirm session complete' })) })
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onConfirm.mock.calls[0][0]).toMatchObject({ trades: 4, losses: 1, grossCents: 12500, fromCsv: [] })
  })
  it('the CSV changing back removes the notice and its error', () => {
    const { rerender } = render(<SessionDeclaration tradeDate={D} journal={j0} csvRow={one} onConfirm={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Declare this session' }))
    rerender(<SessionDeclaration tradeDate={D} journal={j0} csvRow={two} onConfirm={vi.fn()} />)
    fireEvent.click(within(form()).getByRole('button', { name: 'Confirm session complete' }))
    expect(form().querySelector('.mt-summary').textContent).toMatch(/CSV evidence/)
    rerender(<SessionDeclaration tradeDate={D} journal={j0} csvRow={one} onConfirm={vi.fn()} />)
    expect(changed()).toBe(null)
    expect(form().querySelector('.mt-summary').textContent).not.toMatch(/CSV evidence/)
  })
  it('the Session Check suggestion below the CSV minimum says so before the tap', () => {
    render(<SessionDeclaration tradeDate={D} journal={j0} csvRow={two} live={{ trades: 6, losses: 1 }} onConfirm={vi.fn()} idPrefix="q" />)
    fireEvent.click(screen.getByRole('button', { name: 'Declare this session' }))
    expect(screen.getByTestId('q-losses-suggest').textContent).toMatch(/recorded 1 losing trade for .* — fewer than the 2 the CSV proves before fees\./)
  })
})

it('the CSV-change notice is not itself focusable (a WebKit touch tap is not spent on it); the error link goes to its "Keep my figures"', () => {
  const one = { trades: 4, losersGross: 1, provisional: 0, accounts: 1, grossCents: 12500, rows: 5, byAccount: { 'Sim Eval 1': 4 } }
  const { rerender } = render(<SessionDeclaration tradeDate={D} journal={j0} csvRow={one} onConfirm={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Declare this session' }))
  rerender(<SessionDeclaration tradeDate={D} journal={j0} csvRow={{ ...one, trades: 5, byAccount: { 'Sim Eval 1': 5 } }} onConfirm={vi.fn()} />)
  const n = screen.getByRole('alert', { name: 'Your CSV changed' })
  expect(n.hasAttribute('tabindex')).toBe(false)
  fireEvent.click(within(form()).getByRole('button', { name: 'Confirm session complete' }))
  fireEvent.click(within(form().querySelector('.mt-summary')).getByRole('link', { name: 'CSV evidence' }))
  expect(document.activeElement).toBe(within(n).getByRole('button', { name: 'Keep my figures' }))
})
