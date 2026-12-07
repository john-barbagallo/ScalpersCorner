// UX safety follow-up A (the reviewer, 2026-10-16): changing a Journal filter never silently discards unsaved outcome edits —
// they are kept while the row is hidden, the panel says so, and they come back when the row shows again. SYNTHETIC data.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, within, waitFor, cleanup, act } from '@testing-library/react'
import JournalPanel from '../ui/JournalPanel.jsx'
import { planOutcomeWrite } from './outcomeConflict.js'

afterEach(cleanup)
const trip = (id, day, outcome = {}) => ({
  id, ts: `${day}T14:41:00.000Z`, schemaVersion: 2, source: 'tradovate-roundtrip', importedTripKey: id, instrument: 'MESZ6', direction: 'long',
  strategy: 'round-trip: MESZ6', grade: 'none', roundTrip: { grossPnl: 45, commission: 2.48 },
  outcome: { resultR: 0.85, pnl: 42.52, ruleAdherence: true, notes: '', tags: [], rSource: 'inferred', ...outcome }, outcomeRecorded: true,
})
const panel = (entries, onSave = vi.fn(async () => {})) => render(<JournalPanel entries={entries} error="" onRecordOutcome={onSave} onDelete={async () => {}} />)
const rowOf = (day) => [...document.querySelectorAll('li.jr')].find((li) => li.closest('section').querySelector('.jr-day__h').textContent.includes(day))
const dateFilter = () => screen.getByLabelText('Trade date')
const notes = (li) => within(li.querySelector('.jr-outcome')).getByLabelText('Notes')

describe('Journal filter and unsaved outcome edits', () => {
  it('a filter that hides an edited row keeps the edits, says so, and gives them back', () => {
    const entries = [trip('a', '2026-10-14'), trip('b', '2026-10-13')]
    panel(entries)
    const a = document.querySelector('li.jr')
    fireEvent.click(a.querySelector('.jr__head'))
    fireEvent.change(notes(a), { target: { value: 'typed, not saved' } })
    // filter to the other day: row a disappears
    const other = [...dateFilter().options].find((o) => o.value === '2026-10-13').value
    fireEvent.change(dateFilter(), { target: { value: other } })
    expect(document.querySelectorAll('li.jr')).toHaveLength(1)
    const note = document.querySelector('.jr-hidden-drafts:not(.jr-hidden-drafts--empty)')
    expect(note.textContent).toMatch(/Unsaved outcome changes in one entry are hidden by this filter\. They are kept, not discarded\./)
    fireEvent.click(within(note).getByRole('button', { name: 'Show all and go to the unsaved changes' }))
    expect(document.querySelector('.jr-hidden-drafts:not(.jr-hidden-drafts--empty)')).toBeNull()
    const back = [...document.querySelectorAll('li.jr')].find((li) => li.querySelector('.jr-outcome'))
    expect(back).toBeTruthy() // it re-opens on its edits
    expect(notes(back).value).toBe('typed, not saved')
  })

  it('a saved form leaves no draft behind (the notice never shows for saved work)', async () => {
    let stored = trip('a', '2026-10-14')
    const onSave = vi.fn(async (id, o) => { stored = { ...stored, ...planOutcomeWrite({ stored, expected: o.base, outcome: o }).data } })
    const r = panel([stored, trip('b', '2026-10-13')], onSave)
    const a = document.querySelector('li.jr')
    fireEvent.click(a.querySelector('.jr__head'))
    fireEvent.change(notes(a), { target: { value: 'saved note' } })
    fireEvent.click(within(a).getByRole('button', { name: 'Update outcome' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    r.rerender(<JournalPanel entries={[stored, trip('b', '2026-10-13')]} error="" onRecordOutcome={onSave} onDelete={async () => {}} />)
    fireEvent.change(dateFilter(), { target: { value: '2026-10-13' } })
    expect(document.querySelector('.jr-hidden-drafts:not(.jr-hidden-drafts--empty)')).toBeNull()
  })

  it('a record changed elsewhere while its edits were hidden still shows the conflict when it returns', () => {
    const r = panel([trip('a', '2026-10-14'), trip('b', '2026-10-13')])
    const a = document.querySelector('li.jr')
    fireEvent.click(a.querySelector('.jr__head'))
    fireEvent.change(notes(a), { target: { value: 'mine' } })
    fireEvent.change(dateFilter(), { target: { value: '2026-10-13' } })
    // another tab saves a new P&L on entry a meanwhile
    r.rerender(<JournalPanel entries={[trip('a', '2026-10-14', { pnl: 40 }), trip('b', '2026-10-13')]} error="" onRecordOutcome={vi.fn()} onDelete={async () => {}} />)
    fireEvent.click(within(document.querySelector('.jr-hidden-drafts:not(.jr-hidden-drafts--empty)')).getByRole('button', { name: 'Show all and go to the unsaved changes' }))
    const back = [...document.querySelectorAll('li.jr')].find((li) => li.querySelector('.jr-outcome'))
    expect(notes(back).value).toBe('mine')
    expect(back.querySelector('.jr-conflict').textContent).toMatch(/Saved now: 0\.85R \(inferred\) · \$40/)
  })

  it('an entry deleted while hidden takes its draft with it (no phantom notice)', () => {
    const r = panel([trip('a', '2026-10-14'), trip('b', '2026-10-13')])
    const a = document.querySelector('li.jr')
    fireEvent.click(a.querySelector('.jr__head'))
    fireEvent.change(notes(a), { target: { value: 'x' } })
    fireEvent.change(dateFilter(), { target: { value: '2026-10-13' } })
    expect(document.querySelector('.jr-hidden-drafts:not(.jr-hidden-drafts--empty)')).toBeTruthy()
    r.rerender(<JournalPanel entries={[trip('b', '2026-10-13')]} error="" onRecordOutcome={vi.fn()} onDelete={async () => {}} />)
    expect(document.querySelector('.jr-hidden-drafts:not(.jr-hidden-drafts--empty)')).toBeNull()
  })
})

describe('review fixes (filter drafts)', () => {
  it('a save still in flight when a filter hides the row: once it lands, nothing is reported unsaved and no false conflict appears', async () => {
    let stored = trip('a', '2026-10-14')
    let release
    const onSave = vi.fn((id, o) => new Promise((res) => { release = () => { stored = { ...stored, ...planOutcomeWrite({ stored, expected: o.base, outcome: o }).data }; res() } }))
    const r = panel([stored, trip('b', '2026-10-13')], onSave)
    const a = document.querySelector('li.jr')
    fireEvent.click(a.querySelector('.jr__head'))
    fireEvent.change(notes(a), { target: { value: 'saving' } })
    fireEvent.click(within(a).getByRole('button', { name: 'Update outcome' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    fireEvent.change(dateFilter(), { target: { value: '2026-10-13' } }) // hidden while the write is in flight
    await act(async () => { release(); await new Promise((res) => setTimeout(res, 20)) })
    r.rerender(<JournalPanel entries={[stored, trip('b', '2026-10-13')]} error="" onRecordOutcome={onSave} onDelete={async () => {}} />)
    expect(document.querySelector('.jr-hidden-drafts:not(.jr-hidden-drafts--empty)')).toBeNull()
    fireEvent.change(dateFilter(), { target: { value: 'all' } })
    expect(document.querySelector('.jr-conflict')).toBeNull()
    expect(stored.outcome.notes).toBe('saving')
  })

  it('a save that FAILS while its row is hidden keeps the edits AND the failure for the return', async () => {
    let reject
    const onSave = vi.fn(() => new Promise((res, rej) => { reject = rej }))
    panel([trip('a', '2026-10-14'), trip('b', '2026-10-13')], onSave)
    const a = document.querySelector('li.jr')
    fireEvent.click(a.querySelector('.jr__head'))
    fireEvent.change(notes(a), { target: { value: 'mine' } })
    fireEvent.click(within(a).getByRole('button', { name: 'Update outcome' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    fireEvent.change(dateFilter(), { target: { value: '2026-10-13' } })
    await act(async () => { reject(Object.assign(new Error('offline'), { code: 'unavailable' })); await new Promise((res) => setTimeout(res, 20)) })
    const note = document.querySelector('.jr-hidden-drafts:not(.jr-hidden-drafts--empty)')
    expect(note).toBeTruthy()
    fireEvent.click(within(note).getByRole('button', { name: 'Show all and go to the unsaved changes' }))
    const back = document.querySelector('li.jr[data-draft="1"]')
    expect(notes(back).value).toBe('mine')
    expect(within(back).getByRole('alert').textContent).toMatch(/cannot be reached right now/)
    await waitFor(() => expect(document.activeElement).toBe(back.querySelector('.jr__head')))
  })

  it('a refused save hidden before the list catches up still shows the conflict on return', async () => {
    const latest = trip('a', '2026-10-14', { pnl: 40 })
    const onSave = vi.fn(async () => { const { StaleOutcomeError, baseOf } = await import('./outcomeConflict.js'); throw new StaleOutcomeError(baseOf(latest)) })
    panel([trip('a', '2026-10-14'), trip('b', '2026-10-13')], onSave)
    const a = document.querySelector('li.jr')
    fireEvent.click(a.querySelector('.jr__head'))
    fireEvent.change(notes(a), { target: { value: 'mine' } })
    fireEvent.click(within(a).getByRole('button', { name: 'Update outcome' }))
    await waitFor(() => expect(document.querySelector('.jr-conflict')).toBeTruthy())
    fireEvent.change(dateFilter(), { target: { value: '2026-10-13' } })
    fireEvent.change(dateFilter(), { target: { value: 'all' } })
    const back = document.querySelector('li.jr[data-draft="1"]')
    expect(back.querySelector('.jr-conflict').textContent).toMatch(/\$40/)
    expect(within(back).getByRole('button', { name: 'Update outcome' }).disabled).toBe(true)
  })
})

describe('re-verification fix (filter drafts)', () => {
  it('a failed save of an UNCHANGED form while hidden leaves no false "unsaved" notice', async () => {
    let reject
    const onSave = vi.fn(() => new Promise((res, rej) => { reject = rej }))
    panel([trip('a', '2026-10-14'), trip('b', '2026-10-13')], onSave)
    const a = document.querySelector('li.jr')
    fireEvent.click(a.querySelector('.jr__head'))
    fireEvent.click(within(a).getByRole('button', { name: 'Update outcome' })) // nothing changed
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    fireEvent.change(dateFilter(), { target: { value: '2026-10-13' } })
    await act(async () => { reject(Object.assign(new Error('offline'), { code: 'unavailable' })); await new Promise((res) => setTimeout(res, 20)) })
    expect(document.querySelector('.jr-hidden-drafts:not(.jr-hidden-drafts--empty)')).toBeNull()
  })
})
