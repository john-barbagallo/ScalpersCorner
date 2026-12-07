// V1.6 owner finding (2026-11-02, live app): the owner could not find how to upload another CSV. "Import CSV" is a primary
// action: one persistent button at the top of the Review screen, with or without a history, that opens and focuses the
// existing importer. Adding never replaces or clears; dedup, reconciliation and provenance are unchanged. SYNTHETIC data.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import TradeReviewLab from './TradeReviewLab.jsx'
import { registerShellOpener, openShellDay, openReviewLab } from './labBridge.js'
import { act } from '@testing-library/react'
import { V16_FILE_1, V16_FILE_2, V16_OTHER_FILE } from '../../test/fixtures/v16Synthetic.js'

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn() })
afterEach(() => { cleanup() })

const live = () => document.querySelector('.lab-live')
async function importAs(label, text, name) {
  fireEvent.change(screen.getByLabelText('Account label'), { target: { value: label } })
  const before = live().textContent
  fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([text], name, { type: 'text/csv' })] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
}
const bar = () => screen.getByTestId('lab-importbar')
const importBtn = () => screen.getByRole('button', { name: /^Import CSV/ })
const facts = () => screen.getByTestId('lab-ctx-facts').textContent
const tick = () => new Promise((r) => setTimeout(r, 0))

describe('Import CSV: always at the top of the Review screen', () => {
  it('with no history: the button is the first control of the Lab body, and focuses the importer', async () => {
    render(<TradeReviewLab defaultOpen />)
    const body = document.getElementById('lab-body')
    const first = body.querySelector('button, input, select, textarea, summary')
    expect(first).toBe(importBtn())
    expect(bar().textContent).toMatch(/nothing uploaded/)
    fireEvent.click(importBtn())
    await waitFor(() => expect(document.activeElement.id).toBe('lab-import-h'))
  })
  it('with a history: still first, says it ADDS (nothing replaced), opens the importer under it and focuses it', async () => {
    render(<TradeReviewLab defaultOpen />)
    await importAs('Sim Eval 1', V16_FILE_1, 'may-a.csv')
    // the first import lands focus on the Overview tab in an effect after the import renders; let it settle before the
    // next click (under full-suite load that late focus landed after the click below and took focus from the importer)
    await waitFor(() => expect(document.activeElement.id).toBe('lab-tab-overview'))
    expect(document.getElementById('lab-body').querySelector('button, input, select, textarea, summary')).toBe(importBtn())
    expect(bar().textContent).toMatch(/Adds to this history · rows already imported count once · nothing is replaced/)
    // Review V2.1: one way in — no second "Add a CSV" disclosure; the importer opens under the button (closed: hidden)
    expect(screen.queryByText('Add a CSV', { selector: 'summary *, summary' })).toBe(null)
    expect(document.querySelector('.lab-add').hidden).toBe(true)
    expect(importBtn().getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(importBtn())
    await waitFor(() => expect(document.querySelector('.lab-add').hidden).toBe(false))
    await waitFor(() => expect(document.activeElement.id).toBe('lab-import-h'))
    expect(importBtn().getAttribute('aria-expanded')).toBe('true')
    // the trader closes it; focus returns to the button, which reopens it (one source of truth: code review 2026-11-02)
    fireEvent.click(screen.getByTestId('lab-add-close')); await tick()
    expect(document.querySelector('.lab-add').hidden).toBe(true)
    await waitFor(() => expect(document.activeElement).toBe(importBtn()))
    fireEvent.click(importBtn())
    await waitFor(() => expect(document.querySelector('.lab-add').hidden).toBe(false))
  })
  it('a second, overlapping CSV adds only its new rows; the same file again adds nothing; another label stays apart', async () => {
    render(<TradeReviewLab defaultOpen />)
    await importAs('Sim Eval 1', V16_FILE_1, 'may-a.csv')
    expect(facts()).toMatch(/Saved history 2026-05-04 – 2026-05-07/)
    expect(facts()).toMatch(/1 CSV file/)
    // second import, through the top button
    fireEvent.click(importBtn()); await tick()
    await importAs('Sim Eval 1', V16_FILE_2, 'may-b.csv')
    // the shared day (May 7: 5 platform rows) is in both files: counted once
    expect(document.getElementById('lab-body').textContent).toMatch(/5 already imported/)
    expect(facts()).toMatch(/Saved history 2026-05-04 – 2026-05-11/)
    expect(facts()).toMatch(/2 CSV files/)
    // the same file again: nothing new (rows already imported are counted once)
    fireEvent.click(importBtn()); await tick()
    const before = live().textContent
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Sim Eval 1' } })
    fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([V16_FILE_2], 'may-b-again.csv', { type: 'text/csv' })] } })
    await waitFor(() => expect(live().textContent).not.toBe(before))
    expect(live().textContent).toMatch(/may-b-again\.csv was already imported \(identical file\) — nothing changed\./)
    expect(facts()).toMatch(/Saved history 2026-05-04 – 2026-05-11/)
    // a different account label: kept apart, each with its own dates
    fireEvent.click(importBtn()); await tick()
    await importAs('Sim Eval 2', V16_OTHER_FILE, 'other.csv')
    await waitFor(() => expect(screen.getByTestId('lab-ctx-ranges')).toBeTruthy())
    const r = screen.getByTestId('lab-ctx-ranges').textContent
    expect(r).toMatch(/Sim Eval 1 2026-05-04 – 2026-05-11/)
    expect(r).toMatch(/Sim Eval 2 2026-05-08 – 2026-05-08|Sim Eval 2 2026-05-08/)
    // reconciliation still runs: totals are shown, not withheld
    expect(facts()).not.toMatch(/Totals withheld/)
    // the button stays at the top after every import
    expect(document.getElementById('lab-body').querySelector('button, input, select, textarea, summary')).toBe(importBtn())
  })
})

// V1.6.1 journey B: import → the imported day itself. Review V2.1: the Lab no longer repeats it as a "Next:" line — the
// day is the Import review's Reflect step (App, guided-journey.test.jsx) and the Latest trading day card's Daily review;
// the bridge to the shell stays (date and label only).
describe('after an import: Review the imported day', () => {
  it('is not repeated by the Lab (one way to the day, from the Import review and the latest-day card)', async () => {
    const opener = vi.fn()
    const stop = registerShellOpener(opener)
    try {
      render(<TradeReviewLab defaultOpen />)
      await importAs('Sim Eval 1', V16_FILE_1, 'may-a.csv')
      await tick()
      expect(screen.queryByRole('button', { name: /^Review the imported day/ })).toBe(null)
      expect(screen.getByRole('button', { name: 'Go to Daily review' })).toBeTruthy()
      expect(opener).not.toHaveBeenCalled()
    } finally { stop() }
  })
  it('with no shell to open it in, nothing extra is offered', async () => {
    render(<TradeReviewLab defaultOpen />)
    await importAs('Sim Eval 1', V16_FILE_1, 'may-a.csv')
    expect(screen.queryByRole('button', { name: /^Review the imported day/ })).toBe(null)
  })
  it('the bridge passes a well-formed date and a label only', () => {
    const opener = vi.fn()
    const stop = registerShellOpener(opener)
    try {
      expect(openShellDay('2026-05-07', 'Sim Eval 1')).toBe(true)
      for (const [d, a] of [['May 7', 'x'], ['2026-05-07', ''], [null, 'x'], ['2026-05-07', { evil: 1 }]]) expect(openShellDay(d, a)).toBe(false)
      expect(opener).toHaveBeenCalledTimes(1)
    } finally { stop() }
  })
})

// 2026-11-14 (Session Check V3 gate): Session Check's "After trading · Import your CSV" opens the importer itself (as the
// Import CSV button does: nothing is read until a file is chosen), and offers the way back once
describe('opened from Session Check', () => {
  // Review V2: the way back is the cockpit's own back link above the Review (App.jsx, session-check-v3-app.test.jsx) —
  // the Lab itself only opens and focuses the importer
  it('no history: the importer is focused and no file is taken; the Lab adds no back link of its own', async () => {
    render(<TradeReviewLab defaultOpen />)
    act(() => { openReviewLab('import', { backLabel: 'Back to Session Check', onBack: vi.fn() }) })
    await waitFor(() => expect(document.activeElement.id).toBe('lab-import-h'))
    expect(screen.getByLabelText('Performance CSV file').value).toBe('')
    expect(screen.queryByTestId('lab-import-back')).toBe(null)
  })
  it('with a history: opens the importer and focuses it; a clean import closes it again, focus on what the results cover', async () => {
    render(<TradeReviewLab defaultOpen />)
    await importAs('Sim Eval 1', V16_FILE_1, 'may-a.csv')
    await waitFor(() => expect(document.activeElement.id).toBe('lab-tab-overview'))
    expect(document.querySelector('.lab-add').hidden).toBe(true)
    act(() => { openReviewLab('import') })
    await waitFor(() => expect(document.activeElement.id).toBe('lab-import-h'))
    expect(document.querySelector('.lab-add').hidden).toBe(false)
    await importAs('Sim Eval 1', V16_FILE_2, 'may-b.csv')
    await waitFor(() => expect(document.activeElement.id).toBe('lab-ov-h'))
    expect(document.querySelector('.lab-add').hidden).toBe(true)
    // Review V2.1: the figures still cover ALL saved history after the import (never switched silently); the new file's
    // own figures are the line under it
    expect(screen.getByTestId('lab-showing-what').textContent).toBe('All saved history')
    expect(screen.getByTestId('lab-showing-latest').textContent).toMatch(/^Latest import may-b\.csv · /)
  })
})
