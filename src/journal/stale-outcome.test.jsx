// Financial safety follow-up B (the reviewer, 2026-10-16): a journal outcome form that went STALE (the record changed after it
// opened — another tab or device) never silently overwrites the newer R, P&L or provenance. SYNTHETIC records only.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, within, waitFor, cleanup } from '@testing-library/react'
import JournalPanel from '../ui/JournalPanel.jsx'
import { planOutcomeWrite, sameOutcome, outcomeKey, baseOf, StaleOutcomeError } from './outcomeConflict.js'
import { outcomeFields } from './outcome.js'

afterEach(cleanup)

const trip = (outcome, extra = {}) => ({
  id: 'r1', ts: '2026-10-14T14:41:00.000Z', schemaVersion: 2, source: 'tradovate-roundtrip', importedTripKey: 'k', instrument: 'MESZ6', direction: 'long',
  strategy: 'round-trip: MESZ6', grade: 'none', roundTrip: { grossPnl: 45, commission: 2.48, proposedR: 0.85 },
  outcome: { resultR: 0.85, pnl: 42.52, ruleAdherence: true, notes: 'held above VWAP', tags: ['imported'], rSource: 'inferred', ...outcome }, outcomeRecorded: true, ...extra,
})

describe('planOutcomeWrite — the storage-boundary rule (run inside the write transaction)', () => {
  const stored = trip({})
  it('the same outcome (numbers in any spelling) is not a conflict; provenance is decided against what is stored', () => {
    const p = planOutcomeWrite({ stored, expected: baseOf(trip({ resultR: '0.85', pnl: '42.52' })), outcome: { resultR: '0.85', pnl: '42.52', ruleAdherence: true, notes: 'x', tags: [] } })
    expect(p.data.outcome).toMatchObject({ resultR: 0.85, rSource: 'inferred', notes: 'x' })
  })
  it('a newer R, P&L, provenance, note or recorded flag is a conflict — nothing is written', () => {
    for (const changed of [{ resultR: 2 }, { pnl: 10 }, { rSource: 'manual' }, { notes: 'edited elsewhere' }, { resultR: null }]) {
      const p = planOutcomeWrite({ stored: trip(changed), expected: baseOf(stored), outcome: { resultR: '1' } })
      expect(p).toMatchObject({ conflict: true })
      expect(p.data).toBeUndefined()
    }
    expect(planOutcomeWrite({ stored: trip({}, { outcomeRecorded: false }), expected: baseOf(stored), outcome: {} }).conflict).toBe(true)
  })
  it('a deleted entry is reported, never re-created', () => {
    expect(planOutcomeWrite({ stored: null, expected: baseOf(stored), outcome: {} })).toEqual({ missing: true })
  })
  it('without an expected base the previous behaviour is unchanged', () => {
    expect(planOutcomeWrite({ stored: trip({ resultR: 2 }), expected: undefined, outcome: { resultR: '' } }).data.outcome.resultR).toBeNull()
  })
  it('outcomeKey normalises spelling but keeps missing distinct from 0', () => {
    expect(sameOutcome(trip({ pnl: 0 }), trip({ pnl: null }))).toBe(false)
    expect(sameOutcome(trip({ pnl: '0' }), trip({ pnl: 0 }))).toBe(true)
    expect(outcomeKey(trip({ tags: ['a'] }))).not.toBe(outcomeKey(trip({ tags: ['b'] })))
  })
})

const open = (entry, onSave) => {
  const r = render(<JournalPanel entries={[entry]} error="" onRecordOutcome={onSave} onDelete={async () => {}} />)
  fireEvent.click(document.querySelector('.jr__head'))
  return r
}
const field = (label) => within(document.querySelector('.jr-outcome')).getByLabelText(label)

describe('the outcome form — the record changed after it opened', () => {
  it('holds the save, keeps the trader’s edits, and offers Load the latest / Save mine over it', async () => {
    const onSave = vi.fn(async () => {})
    const e = trip({})
    const r = open(e, onSave)
    fireEvent.change(field('Result (R)'), { target: { value: '1.2' } })
    fireEvent.change(field('Notes'), { target: { value: 'mine' } })
    // the live subscription delivers another tab's save
    r.rerender(<JournalPanel entries={[trip({ resultR: 2, rSource: 'manual', notes: 'other tab' })]} error="" onRecordOutcome={onSave} onDelete={async () => {}} />)
    const c = document.querySelector('.jr-conflict')
    expect(c.textContent).toMatch(/changed elsewhere \(another tab or device\) after you opened it/)
    expect(c.textContent).toMatch(/Saved now: 2R \(entered\) · \$42\.52 · notes “other tab”/)
    expect(c.textContent).toMatch(/saves only what you changed here \(R: 2R → 1\.2R; notes: “other tab” → “mine”\)/)
    expect(c.textContent).toMatch(/Your unsaved changes are still in the form/)
    expect(screen.getByRole('button', { name: 'Update outcome' }).disabled).toBe(true)
    expect(field('Result (R)').value).toBe('1.2') // nothing typed is lost
    expect(field('Notes').value).toBe('mine')
    fireEvent.click(within(c).getByRole('button', { name: 'Apply my changes to it' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const sent = onSave.mock.calls[0][1]
    expect(sent.base.outcome).toMatchObject({ resultR: 2, notes: 'other tab' }) // explicit overwrite of the NEWER one
    expect(sent.prevOutcome).toMatchObject({ resultR: 2 })
    expect(outcomeFields(sent, sent.prevOutcome)).toMatchObject({ resultR: 1.2, rSource: 'manual', notes: 'mine' })
  })

  it('Load the latest replaces the edits only after a confirmation', () => {
    const r = open(trip({}), vi.fn())
    fireEvent.change(field('Result (R)'), { target: { value: '1.2' } })
    r.rerender(<JournalPanel entries={[trip({ resultR: 2, rSource: 'manual' })]} error="" onRecordOutcome={vi.fn()} onDelete={async () => {}} />)
    const c = document.querySelector('.jr-conflict')
    fireEvent.click(within(c).getByRole('button', { name: 'Load the latest' }))
    expect(field('Result (R)').value).toBe('1.2') // not yet
    fireEvent.click(within(document.querySelector('.jr-conflict')).getByRole('button', { name: 'Keep my changes' }))
    expect(field('Result (R)').value).toBe('1.2')
    fireEvent.click(within(document.querySelector('.jr-conflict')).getByRole('button', { name: 'Load the latest' }))
    fireEvent.click(within(document.querySelector('.jr-conflict')).getByRole('button', { name: 'Yes, load the latest' }))
    expect(field('Result (R)').value).toBe('2')
    expect(document.querySelector('.jr-conflict')).toBeNull()
    expect(screen.getByRole('button', { name: 'Update outcome' }).disabled).toBe(false)
  })

  it('with nothing changed in the form, Load the latest needs no confirmation and no overwrite is offered', () => {
    const r = open(trip({}), vi.fn())
    r.rerender(<JournalPanel entries={[trip({ pnl: 40 })]} error="" onRecordOutcome={vi.fn()} onDelete={async () => {}} />)
    const c = document.querySelector('.jr-conflict')
    expect(within(c).queryByRole('button', { name: 'Apply my changes to it' })).toBeNull()
    fireEvent.click(within(c).getByRole('button', { name: 'Load the latest' }))
    expect(field('P&L ($)').value).toBe('40')
  })

  it('its own save is not mistaken for a change elsewhere (no false conflict after saving)', async () => {
    let stored = trip({})
    const onSave = vi.fn(async (id, o) => { stored = { ...stored, ...planOutcomeWrite({ stored, expected: o.base, outcome: o }).data } })
    const r = open(stored, onSave)
    fireEvent.change(field('Result (R)'), { target: { value: '1.5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Update outcome' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    r.rerender(<JournalPanel entries={[stored]} error="" onRecordOutcome={onSave} onDelete={async () => {}} />)
    await waitFor(() => expect(screen.getByText('Outcome saved.')).toBeTruthy())
    expect(document.querySelector('.jr-conflict')).toBeNull()
  })
})

describe('two tabs, one record: the second save is refused at the store, not overwritten', () => {
  it('tab 1 saves; tab 2 (still showing the old record) saves -> refused with the newer outcome; its edits stay; explicit overwrite works', async () => {
    let stored = trip({})
    const store = vi.fn(async (id, o) => {
      const plan = planOutcomeWrite({ stored, expected: o.base, outcome: o })
      if (plan.conflict) throw new StaleOutcomeError(plan.latest)
      stored = { ...stored, ...plan.data }
    })
    // tab 1 and tab 2 open the same record
    const t1 = render(<div id="tab1"><JournalPanel entries={[stored]} error="" onRecordOutcome={store} onDelete={async () => {}} /></div>)
    const t2 = render(<div id="tab2"><JournalPanel entries={[stored]} error="" onRecordOutcome={store} onDelete={async () => {}} /></div>)
    const tab = (n) => (n === 1 ? t1 : t2).container
    for (const n of [1, 2]) fireEvent.click(tab(n).querySelector('.jr__head'))
    const f = (n, label) => within(tab(n).querySelector('.jr-outcome')).getByLabelText(label)
    fireEvent.change(f(1, 'P&L ($)'), { target: { value: '40' } })
    fireEvent.click(within(tab(1)).getByRole('button', { name: 'Update outcome' }))
    await waitFor(() => expect(stored.outcome.pnl).toBe(40))
    // tab 2 has not received the update yet and saves its own edit
    fireEvent.change(f(2, 'Result (R)'), { target: { value: '3' } })
    fireEvent.click(within(tab(2)).getByRole('button', { name: 'Update outcome' }))
    await waitFor(() => expect(within(tab(2)).getByRole('alert').textContent).toMatch(/Not saved: this outcome was changed elsewhere after you opened it/))
    expect(stored.outcome).toMatchObject({ pnl: 40, resultR: 0.85, rSource: 'inferred' }) // tab 1's save intact
    expect(f(2, 'Result (R)').value).toBe('3') // tab 2's edit kept
    expect(tab(2).querySelector('.jr-conflict').textContent).toMatch(/Saved now: 0\.85R \(inferred\) · \$40/)
    fireEvent.click(within(tab(2).querySelector('.jr-conflict')).getByRole('button', { name: 'Apply my changes to it' }))
    await waitFor(() => expect(stored.outcome.resultR).toBe(3))
    expect(stored.outcome).toMatchObject({ resultR: 3, rSource: 'manual', pnl: 40 }) // tab 2's R applied; tab 1's newer P&L kept
  })
})

describe('review fixes (Repair B)', () => {
  it('HIGH: applying a notes-only edit to a newer outcome keeps its R, P&L and provenance', async () => {
    // tab B opened an UNRECORDED entry (blank R / P&L) and typed only a note; tab A recorded 2R / $100 meanwhile
    let stored = trip({ resultR: 0, pnl: 0, notes: '', rSource: undefined }, { outcomeRecorded: false })
    const store = vi.fn(async (id, o) => {
      const plan = planOutcomeWrite({ stored, expected: o.base, outcome: o })
      if (plan.conflict) throw new StaleOutcomeError(plan.latest)
      stored = { ...stored, ...plan.data }
    })
    const r = open(stored, store)
    expect(field('Result (R)').value).toBe('')
    fireEvent.change(field('Notes'), { target: { value: 'my note' } })
    stored = { ...stored, outcomeRecorded: true, outcome: { resultR: 2, pnl: 100, ruleAdherence: true, notes: '', tags: [], rSource: 'manual' } }
    r.rerender(<JournalPanel entries={[stored]} error="" onRecordOutcome={store} onDelete={async () => {}} />)
    const c = document.querySelector('.jr-conflict')
    expect(c.textContent).toMatch(/saves only what you changed here \(notes: none → “my note”\)/)
    fireEvent.click(within(c).getByRole('button', { name: 'Apply my changes to it' }))
    await waitFor(() => expect(stored.outcome.notes).toBe('my note'))
    expect(stored.outcome).toMatchObject({ resultR: 2, pnl: 100, rSource: 'manual', notes: 'my note' })
  })

  it('MEDIUM: no false conflict when the save resolves BEFORE the live update arrives', async () => {
    let stored = trip({})
    const onSave = vi.fn(async (id, o) => { stored = { ...stored, ...planOutcomeWrite({ stored, expected: o.base, outcome: o }).data } })
    const before = stored
    const r = open(before, onSave)
    fireEvent.change(field('Result (R)'), { target: { value: '1.5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Update outcome' }))
    await waitFor(() => expect(screen.getByText('Outcome saved.')).toBeTruthy())
    // the list still shows the pre-save record for a moment
    r.rerender(<JournalPanel entries={[before]} error="" onRecordOutcome={onSave} onDelete={async () => {}} />)
    expect(document.querySelector('.jr-conflict')).toBeNull()
    expect(screen.queryAllByRole('alert')).toHaveLength(0)
    r.rerender(<JournalPanel entries={[stored]} error="" onRecordOutcome={onSave} onDelete={async () => {}} />)
    expect(document.querySelector('.jr-conflict')).toBeNull()
    // a real change elsewhere afterwards is still detected
    r.rerender(<JournalPanel entries={[{ ...stored, outcome: { ...stored.outcome, pnl: 5 } }]} error="" onRecordOutcome={onSave} onDelete={async () => {}} />)
    expect(document.querySelector('.jr-conflict')).toBeTruthy()
  })

  it('MEDIUM: no conflict flash when the live update arrives WHILE the save is in flight', async () => {
    let stored = trip({})
    let release
    const onSave = vi.fn((id, o) => new Promise((res) => { release = () => { stored = { ...stored, ...planOutcomeWrite({ stored, expected: o.base, outcome: o }).data }; res() } }))
    const r = open(stored, onSave)
    fireEvent.change(field('Result (R)'), { target: { value: '1.5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Update outcome' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    // the latency-compensated snapshot shows the new value before the write resolves
    const optimistic = { ...stored, outcome: outcomeFields(onSave.mock.calls[0][1], stored.outcome) }
    r.rerender(<JournalPanel entries={[optimistic]} error="" onRecordOutcome={onSave} onDelete={async () => {}} />)
    expect(document.querySelector('.jr-conflict')).toBeNull()
    release()
    await waitFor(() => expect(screen.getByText('Outcome saved.')).toBeTruthy())
    r.rerender(<JournalPanel entries={[stored]} error="" onRecordOutcome={onSave} onDelete={async () => {}} />)
    expect(document.querySelector('.jr-conflict')).toBeNull()
  })

  it('collapsing and re-opening a row keeps what was typed in its outcome form', () => {
    open(trip({}), vi.fn())
    fireEvent.change(field('Notes'), { target: { value: 'typed, not saved' } })
    fireEvent.click(document.querySelector('.jr__head')) // collapse
    fireEvent.click(document.querySelector('.jr__head')) // re-open
    expect(field('Notes').value).toBe('typed, not saved')
  })

  it('an unreachable journal (offline) says so; the edits stay', async () => {
    const onSave = vi.fn(async () => { throw Object.assign(new Error('offline'), { code: 'unavailable' }) })
    open(trip({}), onSave)
    fireEvent.change(field('Notes'), { target: { value: 'kept' } })
    fireEvent.click(screen.getByRole('button', { name: 'Update outcome' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/cannot be reached right now \(no connection\)/))
    expect(field('Notes').value).toBe('kept')
  })
})

describe('re-verification fixes (Repair B)', () => {
  it('tags retyped with other spacing are not a change (the newer tags are kept)', async () => {
    const onSave = vi.fn(async () => {})
    const r = open(trip({ tags: ['a', 'b'] }), onSave)
    fireEvent.change(field('Tags (comma separated)'), { target: { value: 'a,b' } })
    fireEvent.change(field('Notes'), { target: { value: 'n2' } })
    r.rerender(<JournalPanel entries={[trip({ tags: ['a', 'b', 'c'] })]} error="" onRecordOutcome={onSave} onDelete={async () => {}} />)
    const c = document.querySelector('.jr-conflict')
    expect(c.textContent).not.toMatch(/tags:/)
    fireEvent.click(within(c).getByRole('button', { name: 'Apply my changes to it' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(onSave.mock.calls[0][1].tags).toEqual(['a', 'b', 'c'])
  })

  it('no dead end: the record written back to the old outcome after this form saved -> the refused save shows the choice', async () => {
    let stored = trip({})
    const old = stored
    const store = vi.fn(async (id, o) => {
      const plan = planOutcomeWrite({ stored, expected: o.base, outcome: o })
      if (plan.conflict) throw new StaleOutcomeError(plan.latest)
      stored = { ...stored, ...plan.data }
    })
    const r = open(stored, store)
    fireEvent.change(field('Result (R)'), { target: { value: '1.5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Update outcome' }))
    await waitFor(() => expect(screen.getByText('Outcome saved.')).toBeTruthy())
    stored = old // another device writes back exactly the old outcome; the list skipped the intermediate state
    r.rerender(<JournalPanel entries={[old]} error="" onRecordOutcome={store} onDelete={async () => {}} />)
    fireEvent.change(field('Notes'), { target: { value: 'again' } })
    fireEvent.click(screen.getByRole('button', { name: 'Update outcome' }))
    await waitFor(() => expect(document.querySelector('.jr-conflict')).toBeTruthy())
    expect(document.querySelector('.jr-conflict').textContent).toMatch(/Saved now: 0\.85R \(inferred\)/)
    expect(stored).toBe(old) // nothing overwritten
  })

  it('the fields are locked while a save is in flight (nothing typed then can be reset away)', async () => {
    let release
    const onSave = vi.fn(() => new Promise((res) => { release = res }))
    open(trip({}), onSave)
    fireEvent.change(field('Notes'), { target: { value: 'n' } })
    fireEvent.click(screen.getByRole('button', { name: 'Update outcome' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    for (const l of ['Result (R)', 'P&L ($)', 'Notes', 'Tags (comma separated)']) expect(field(l).disabled).toBe(true)
    release()
    await waitFor(() => expect(field('Notes').disabled).toBe(false))
  })

  it('a busy-journal error (failed-precondition) is not called a lost connection', async () => {
    open(trip({}), vi.fn(async () => { throw Object.assign(new Error('contention'), { code: 'failed-precondition' }) }))
    fireEvent.change(field('Notes'), { target: { value: 'x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Update outcome' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/journal was busy/))
  })
})

describe('combined-review fixes (Repair B)', () => {
  it('the form source is plain text (no NUL byte, so git diffs it line by line)', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const { fileURLToPath } = await import('node:url')
    const src = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui', 'JournalPanel.jsx'))
    expect(src.includes(0)).toBe(false)
  })

  it('no false conflict right after "Apply my changes" while the list still shows the newer outcome it was applied to', async () => {
    let stored = trip({})
    const store = vi.fn(async (id, o) => {
      const plan = planOutcomeWrite({ stored, expected: o.base, outcome: o })
      if (plan.conflict) throw new StaleOutcomeError(plan.latest)
      stored = { ...stored, ...plan.data }
    })
    const r = open(stored, store)
    fireEvent.change(field('Notes'), { target: { value: 'mine' } })
    const newer = { ...stored, outcome: { ...stored.outcome, pnl: 40 } }
    stored = newer
    r.rerender(<JournalPanel entries={[newer]} error="" onRecordOutcome={store} onDelete={async () => {}} />)
    fireEvent.click(within(document.querySelector('.jr-conflict')).getByRole('button', { name: 'Apply my changes to it' }))
    await waitFor(() => expect(screen.getByText('Outcome saved.')).toBeTruthy())
    // the list has not delivered the save yet: it still shows `newer`
    r.rerender(<JournalPanel entries={[newer]} error="" onRecordOutcome={store} onDelete={async () => {}} />)
    expect(document.querySelector('.jr-conflict')).toBeNull()
    r.rerender(<JournalPanel entries={[stored]} error="" onRecordOutcome={store} onDelete={async () => {}} />)
    expect(document.querySelector('.jr-conflict')).toBeNull()
    expect(stored.outcome).toMatchObject({ pnl: 40, notes: 'mine' })
  })

  it('a legacy outcome whose tags are a string opens and saves without crashing', async () => {
    const onSave = vi.fn(async () => {})
    open(trip({ tags: 'orb, vwap' }), onSave)
    expect(field('Tags (comma separated)').value).toBe('orb, vwap')
    fireEvent.click(screen.getByRole('button', { name: 'Update outcome' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(onSave.mock.calls[0][1].tags).toEqual(['orb', 'vwap'])
  })
})
