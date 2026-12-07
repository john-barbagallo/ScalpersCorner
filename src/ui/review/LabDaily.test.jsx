// The daily journey on the Lab's top area: once a history exists, "Add a trading day" is the main action and shows
// the last import's own counts (new vs already imported); "Latest trading day" repeats the Daily review's figures for
// the newest day (nothing recomputed); the backup lives under "Backup & restore". jsdom has no IndexedDB (no device
// copy here): device-copy behaviour is covered in TradeReviewLab.persist.test.jsx.

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import TradeReviewLab from './TradeReviewLab.jsx'
import { SYNTHETIC_CSV, BODY, toCsv } from '../../test/fixtures/review/fixtures.js'
import { deriveLab } from '../../review/index.js'
import { syntheticState } from '../../test/fixtures/review/fixtures.js'
import { usd } from './format.js'

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn() })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

const live = () => document.querySelector('.lab-live')
async function importCsv(text, name) {
  const before = live().textContent
  fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([text], name, { type: 'text/csv' })] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
}

describe('Trade Review Lab — the daily import and the latest day', () => {
  it('one import form, at the top; an overlapping export shows how many rows were new and already imported', async () => {
    render(<TradeReviewLab defaultOpen />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(SYNTHETIC_CSV, 'day1.csv')
    // Review V2.1: the importer opens under the Import CSV button beside the history
    fireEvent.click(screen.getByRole('button', { name: /^Import CSV/ }))
    expect(screen.getByRole('heading', { name: 'Add a trading day' })).toBeTruthy()
    expect(screen.getAllByLabelText('Performance CSV file')).toHaveLength(1) // no second form in the backup tab
    const result = () => screen.getByLabelText('Last import').textContent.replace(/\s+/g, ' ')
    expect(result()).toMatch(/Last import: day1\.csv · Eval A/)
    expect(result()).toMatch(new RegExp(`${BODY.length} rows read`))
    expect(result()).toMatch(new RegExp(`${BODY.length} new`))
    // an overlapping export (the last six rows again): nothing new, all already imported
    await importCsv(toCsv(BODY.slice(-6)), 'overlap.csv')
    expect(result()).toMatch(/Last import: overlap\.csv · Eval A/)
    expect(result()).toMatch(/6 rows read.*0 new.*6 already imported/)
    // the backup tab keeps the backup and the list of imported files, not an import form
    fireEvent.click(screen.getByRole('tab', { name: /^Backup & restore/ }))
    expect(screen.getByRole('tabpanel', { name: /Backup & restore/ })).toBeTruthy()
    expect(within(document.getElementById('lab-panel-save')).queryByLabelText('Performance CSV file')).toBeNull()
  })

  it('"Latest trading day" shows the Daily review figures of the newest day exactly (no recalculation)', async () => {
    render(<TradeReviewLab defaultOpen />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(SYNTHETIC_CSV, 'day1.csv')
    // the first import lands on Overview in an effect; a click before it runs is overridden (test-only race)
    await waitFor(() => expect(document.activeElement.id).toBe('lab-tab-overview'))
    const days = deriveLab(syntheticState()).analytics.daily
    const newest = days.reduce((a, b) => (b.day > a.day ? b : a))
    const box = document.querySelector('.lab-latest')
    expect(box.textContent).toMatch(new RegExp(`Latest trading day ${newest.day}`))
    const fig = (label) => [...box.querySelectorAll('.lab-latest__figs > div')].find((d) => d.querySelector('dt').textContent.startsWith(label)).querySelector('dd').textContent
    expect(fig('Gross')).toBe(usd(newest.grossCents))
    expect(fig('Round trips')).toBe(String(newest.roundTrips))
    expect(fig('Wins / losses')).toMatch(new RegExp(`^${newest.wins} / ${newest.losses}`))
    expect(fig('Fees')).toBe('unknown')
    expect(fig('Net')).toBe('unknown')
    if (newest.provisionalTrips) expect(box.textContent).toMatch(/provisional/)
    // grouping setups is offered as an optional, secondary action (V1.7)
    const opt = within(box).getByRole('button', { name: /possible setup group.*\(optional\)/ })
    expect(opt.classList.contains('lab-btn--go')).toBe(false)
    fireEvent.click(opt)
    expect(screen.getByRole('tab', { name: /^Trade setups/ }).getAttribute('aria-selected')).toBe('true')
  })

  it('a conflicting row is counted on the last-import line (never hidden) and points to Reconciliation', async () => {
    render(<TradeReviewLab defaultOpen />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(SYNTHETIC_CSV, 'day1.csv')
    // the same fill pair as row 1 with a different sell price + one row already imported unchanged
    const f = BODY[0].split(','); f[8] = String(Number(f[8]) + 1).concat('.00').replace(/\.00\.00$/, '.00')
    await importCsv(toCsv([f.join(','), BODY[1]]), 'conflict.csv')
    const line = screen.getByLabelText('Last import').textContent.replace(/\s+/g, ' ')
    expect(line).toMatch(/2 rows read.*0 new.*1 already imported.*1 conflicting \(see Reconciliation\)/)
  })

  it('"Go to Daily review" opens the tab and moves focus to its heading', async () => {
    render(<TradeReviewLab defaultOpen />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(SYNTHETIC_CSV, 'day1.csv')
    await waitFor(() => expect(document.activeElement.id).toBe('lab-tab-overview')) // the first import's own focus move
    fireEvent.click(within(document.querySelector('.lab-latest')).getByRole('button', { name: 'Go to Daily review' }))
    expect(screen.getByRole('tab', { name: /^Daily review/ }).getAttribute('aria-selected')).toBe('true')
    await waitFor(() => expect(document.activeElement.id).toBe('lab-daily-h'))
  })

  it('an identical file again is said once, on the import card', async () => {
    render(<TradeReviewLab defaultOpen />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(SYNTHETIC_CSV, 'day1.csv')
    await importCsv(SYNTHETIC_CSV, 'day1-again.csv')
    expect(document.querySelector('.lab-import-daily').textContent).toMatch(/already imported \(identical file\) — nothing changed/)
    // Daily Trading Workflow V1: said once, first, and the counts are said to be the first import's
    expect(screen.getByLabelText('Last import').textContent).toMatch(/^The file you just chose was already imported — nothing changed\. The figures below are from when it was first imported\.Last import: day1\.csv · Eval A/)
  })

  it('the storage details are a disclosure (keyboard and touch, no hover) and stay in the page', () => {
    render(<TradeReviewLab defaultOpen />)
    const more = document.querySelector('.lab-privacy__more')
    expect(more.tagName).toBe('DETAILS')
    expect(within(more).getByText('How your history is stored').tagName).toBe('SUMMARY')
    expect(more.textContent).toMatch(/not encrypted/)
  })
})
