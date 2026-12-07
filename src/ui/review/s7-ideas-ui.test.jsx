// S7 Trade Ideas — the Lab UI on the SYNTHETIC case studies (src/test/fixtures/review/s7Cases.js): selective
// confirmation, move / take out / merge ideas, add to an idea, undo, the idea summary and the repeated-attempt study.
// Keyboard: focus lands on something that still exists after every action. No network, no browser storage.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import TradeReviewLab from './TradeReviewLab.jsx'
import { s7Csv } from '../../test/fixtures/review/s7Cases.js'
import { UNDO_NOTE } from './copy.js'

let fetchSpy, setItemSpy
beforeEach(() => {
  fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden in the Lab')))
  vi.stubGlobal('fetch', fetchSpy)
  setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled()
  expect(setItemSpy).not.toHaveBeenCalled()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const live = () => document.querySelector('.lab-live')
const view = (name) => fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${name}`) }))
async function open() {
  render(<TradeReviewLab defaultOpen />)
  fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Sim S7' } })
  const before = live().textContent
  fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([s7Csv()], 's7.csv', { type: 'text/csv' })] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
  await waitFor(() => expect(document.activeElement.id).toBe('lab-tab-overview'))
  view('Trade setups')
}
const sugg = (i) => document.querySelectorAll('.lab-sugg')[i]
const card = (id) => document.getElementById(`lab-idea-${id}`)
const ideaIds = () => [...document.querySelectorAll('.lab-idea')].map((c) => c.id.replace('lab-idea-', ''))
const unreviewedCount = () => document.querySelectorAll('#lab-ideas tbody tr .lab-select input').length

describe('suggestions: tick only the attempts that shared the thesis', () => {
  it('confirms the ticked trades; the unticked one stays unreviewed; nothing is confirmed without a click', async () => {
    await open()
    expect(ideaIds()).toEqual([])
    const a = sugg(0)
    const boxes = within(a).getAllByRole('checkbox')
    expect(boxes).toHaveLength(4)
    expect(boxes.every((b) => b.checked)).toBe(true)
    fireEvent.click(boxes[3])
    const btn = within(a).getByRole('button', { name: 'Same setup: 3 of 4' })
    const before = unreviewedCount()
    fireEvent.click(btn)
    expect(ideaIds()).toEqual(['I1'])
    expect(within(card('I1')).getByText('3 attempts')).toBeTruthy()
    expect(live().textContent).toMatch(/Confirmed idea I1: 3 trades, long ESZ6, 2026-10-14\. 1 unticked trade stays unreviewed\./)
    expect(unreviewedCount()).toBe(before - 3)
  })
  it('a suggestion with every trade unticked cannot be confirmed', async () => {
    await open()
    for (const b of within(sugg(1)).getAllByRole('checkbox')) fireEvent.click(b)
    expect(within(sugg(1)).getByRole('button', { name: /Same setup: 0 of 2/ }).disabled).toBe(true)
  })
})

describe('idea card: summary, move, take out, merge, undo', () => {
  it('shows each attempt and the idea summary — net withheld, every attempt one Session Check trade', async () => {
    await open()
    fireEvent.click(within(sugg(0)).getByRole('button', { name: 'Same setup' }))
    const sum = within(card('I1')).getByRole('list', { name: 'Summary of I1' })
    expect(sum.textContent).toMatch(/1 winning attempt, 3 losing attempts/)
    expect(sum.textContent).toMatch(/All losing attempts together -\$175\.00 gross/)
    expect(sum.textContent).toMatch(/First entry to last exit 35\.0 min/)
    expect(sum.textContent).toMatch(/Net withheld: fees are entered per day, not per trade/)
    expect(sum.textContent).toMatch(/Session Check: 4 trades \(each attempt counts\)/)
  })
  it('splits, moves an attempt back, merges, takes out — and undoes each step in order', async () => {
    await open()
    fireEvent.click(within(sugg(0)).getByRole('button', { name: 'Same setup' }))
    fireEvent.click(within(card('I1')).getByRole('button', { name: 'Split I1 before attempt 3' }))
    expect(ideaIds()).toEqual(['I1', 'I2'])
    // move I2's first attempt to I1 (the only compatible idea)
    const mv = within(card('I2')).getByLabelText('Move attempt 1 of I2 to idea')
    expect([...mv.options].map((o) => o.value)).toEqual(['I1'])
    fireEvent.click(mv.closest('.lab-pick').querySelector('button'))
    expect(within(card('I1')).getByText('3 attempts')).toBeTruthy()
    expect(live().textContent).toMatch(/Moved attempt #1 of I2 to I1\./)
    // merge I2 into I1 (I1 started first and keeps its id)
    fireEvent.click(within(card('I2')).getByRole('button', { name: 'Merge I2 with the chosen idea' }))
    expect(ideaIds()).toEqual(['I1'])
    expect(live().textContent).toMatch(/Merged I2 into I1 \(the idea that started first keeps its id\)/)
    // take attempt 2 out
    fireEvent.click(within(card('I1')).getByRole('button', { name: 'Take out attempt 2 of I1' }))
    expect(within(card('I1')).getByText('3 attempts')).toBeTruthy()
    // undo, step by step, back to the split
    // Undo is labelled as lasting only for the current page session, and the label describes the button
    const undoBtn = screen.getByRole('button', { name: 'Undo: took a trade out of I1' })
    expect(screen.getByText(UNDO_NOTE)).toBeTruthy()
    expect(undoBtn.getAttribute('aria-describedby')).toBe('lab-undo-note')
    expect(document.getElementById('lab-undo-note').textContent).toMatch(/only while this page stays open/)
    fireEvent.click(undoBtn)
    expect(within(card('I1')).getByText('4 attempts')).toBeTruthy()
    expect(document.activeElement.id).toBe('lab-ideas-h')
    fireEvent.click(screen.getByRole('button', { name: 'Undo: merged I2 and I1' }))
    expect(ideaIds()).toEqual(['I1', 'I2'])
    fireEvent.click(screen.getByRole('button', { name: 'Undo: moved attempt #1 of I2 to I1' }))
    expect(within(card('I1')).getByText('2 attempts')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Undo: split I1' }))
    expect(ideaIds()).toEqual(['I1'])
    fireEvent.click(screen.getByRole('button', { name: 'Undo: confirmed I1' }))
    expect(ideaIds()).toEqual([])
    expect(screen.queryByRole('button', { name: /^Undo:/ })).toBeNull()
    expect(screen.queryByText(UNDO_NOTE)).toBeNull() // the session-only label goes with the button
    // an idea number once shown is never given to another idea
    fireEvent.click(within(sugg(0)).getByRole('button', { name: 'Same setup' }))
    expect(ideaIds()).toEqual(['I3'])
  })
  it('a note typed after a grouping change retires the undo (it never wipes newer work)', async () => {
    await open()
    fireEvent.click(within(sugg(0)).getByRole('button', { name: 'Same setup' }))
    expect(screen.getByRole('button', { name: /^Undo:/ })).toBeTruthy()
    fireEvent.click(within(card('I1')).getByRole('button', { name: /thesis & notes/ }))
    const el = screen.getByLabelText('Thesis I1')
    fireEvent.change(el, { target: { value: 'long from the overnight low' } })
    fireEvent.blur(el)
    expect(screen.queryByRole('button', { name: /^Undo:/ })).toBeNull()
  })
  it('no move or merge is offered across direction, contract or account', async () => {
    await open()
    fireEvent.click(within(sugg(0)).getByRole('button', { name: 'Same setup' })) // I1 long ES
    fireEvent.click(within(sugg(0)).getByRole('button', { name: 'Same setup' })) // I2 short ES (case B)
    expect(within(card('I1')).queryByRole('button', { name: /^Merge I1/ })).toBeNull()
    expect(within(card('I2')).queryByLabelText(/Move attempt 1 of I2/)).toBeNull()
  })
})

describe('unreviewed trades: add to an existing idea', () => {
  it('offers only compatible ideas and adds the selected trade', async () => {
    await open()
    const a = sugg(0)
    fireEvent.click(within(a).getAllByRole('checkbox')[3])
    fireEvent.click(within(a).getByRole('button', { name: 'Same setup: 3 of 4' }))
    const box = screen.getByLabelText('Select trade 2026-10-14 10:36:00')
    fireEvent.click(box)
    const pick = screen.getByLabelText('Add the selected trades to idea')
    expect([...pick.options].map((o) => o.value)).toEqual(['I1'])
    fireEvent.click(screen.getByRole('button', { name: 'Add to idea: the selected trades' }))
    expect(within(card('I1')).getByText('4 attempts')).toBeTruthy()
    expect(live().textContent).toMatch(/Added 1 trade to I1\./)
    // a short trade selected: no long idea is offered
    fireEvent.click(screen.getByLabelText('Select trade 2026-10-14 14:20:00'))
    expect(screen.queryByLabelText('Add the selected trades to idea')).toBeNull()
  })
})

describe('review findings: the repeated-attempt study', () => {
  it('appears once ideas are confirmed, with idea counts and the small-sample flag', async () => {
    await open()
    fireEvent.click(within(sugg(0)).getByRole('button', { name: 'Same setup' }))
    fireEvent.click(within(sugg(0)).getByRole('button', { name: 'Same setup' }))
    view('Overview')
    const study = document.getElementById('lab-study')
    expect(within(study).getByText(/Repeated attempts — what happened after the first entry \(2 confirmed ideas\)/)).toBeTruthy()
    expect(study.textContent).toMatch(/1 re-entered idea never had a winning attempt \(together -\$137\.50 gross\); it is not in the line above/)
    expect(study.textContent).toMatch(/The first attempt won in 0 of 2 ideas \(0%\)/)
    expect(study.textContent).toMatch(/Re-entered in under 2 min: 1 re-entry in 1 idea, 0 won/)
    expect(study.textContent).toMatch(/do not show that re-entering causes a result/)
    expect(within(study).getAllByText('small sample').length).toBeGreaterThan(0)
  })
})

describe('dissolving an idea with a thesis asks first (UX M4)', () => {
  it('asks in the page, focuses Keep, and only deletes on "Dissolve and delete"', async () => {
    await open()
    fireEvent.click(within(sugg(0)).getByRole('button', { name: 'Same setup' }))
    fireEvent.click(within(card('I1')).getByRole('button', { name: /thesis & notes/ }))
    const el = screen.getByLabelText('Thesis I1')
    fireEvent.change(el, { target: { value: 'long from the overnight low' } })
    fireEvent.blur(el)
    fireEvent.click(within(card('I1')).getByRole('button', { name: 'Dissolve I1' }))
    expect(ideaIds()).toEqual(['I1'])
    await waitFor(() => expect(document.activeElement.textContent).toBe('Keep I1'))
    fireEvent.click(screen.getByRole('button', { name: 'Keep I1' }))
    expect(ideaIds()).toEqual(['I1'])
    fireEvent.click(within(card('I1')).getByRole('button', { name: 'Dissolve I1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Dissolve and delete' }))
    expect(ideaIds()).toEqual([])
  })
  it('pickers show what they do and what each idea is', async () => {
    await open()
    fireEvent.click(within(sugg(0)).getByRole('button', { name: 'Same setup' }))
    fireEvent.click(within(card('I1')).getByRole('button', { name: 'Split I1 before attempt 3' }))
    const pick = within(card('I2')).getByLabelText('Move attempt 1 of I2 to idea').closest('.lab-pick')
    expect(pick.textContent).toMatch(/^Move toI1 · long from 10:05 · 2 tradesMove$/)
  })
})
