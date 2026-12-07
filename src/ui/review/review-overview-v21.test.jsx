// Review Overview V2.1 (2026-11-15): results first, scope said beside the figures. SYNTHETIC data only (v16 fixtures:
// two overlapping exports of one label, a third file under another label).
//   - the figures start on ALL SAVED HISTORY of the open history (every saved row once — overlapping files count once)
//   - the latest import's own figures are one line under the scope, and one tap away; a subset says so and has a way back
//   - a scope the trader chose is kept across a new import (never switched silently); several labels never add up
//   - reading order on Overview: what the figures cover -> the figures -> the latest trading day -> reconciliation -> Fees &
//     evidence; Import CSV beside the history (one way in); no optional "Next:" suggestions
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within, act } from '@testing-library/react'
import { openReviewLab } from './labBridge.js'
import TradeReviewLab from './TradeReviewLab.jsx'
import { V16_FILE_1, V16_FILE_2, V16_OTHER_FILE } from '../../test/fixtures/v16Synthetic.js'
import { deriveLab } from '../../review/index.js'
import { emptyState, addImport } from '../../review/store.js'
import { parsePerformanceCsv } from '../../review/performance.js'
import { sha256Hex } from '../../review/sha256.js'
import { usd } from './format.js'

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn() })
afterEach(() => { cleanup() })

const live = () => document.querySelector('.lab-live')
const tick = () => new Promise((r) => setTimeout(r, 0))
const openImporter = () => { const a = document.querySelector('.lab-add'); if (a && a.hidden) fireEvent.click(document.getElementById('lab-importbar-btn')) }
async function importAs(label, text, name) {
  openImporter()
  fireEvent.change(screen.getByLabelText('Account label'), { target: { value: label } })
  const before = live().textContent
  fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([text], name, { type: 'text/csv' })] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
  await tick()
}
const what = () => screen.getByTestId('lab-showing-what').textContent
const facts = () => screen.getByTestId('lab-showing-facts').textContent
const grossTile = () => document.querySelector('#lab-overview .sl-dash .sl-tile .sl-tile__v').textContent
// the engine's own figures for the same files (no figure is computed by the view)
function engine(files) {
  let s = emptyState()
  for (const [t, n, a] of files) { const meta = { importId: sha256Hex(t), fileName: n, accountLabel: a, timeZone: 'America/New_York' }; s = addImport(s, parsePerformanceCsv(t, meta), meta).state }
  return deriveLab(s)
}

describe('Review Overview V2.1: all saved history first, the latest import named under it', () => {
  it('two overlapping exports: All saved history, every row once; the latest file one line below, one tap away', async () => {
    render(<TradeReviewLab defaultOpen />)
    await importAs('Sim Eval 1', V16_FILE_1, 'may-a.csv')
    // one import: the latest file IS all saved history — no second line
    expect(what()).toBe('All saved history')
    expect(screen.queryByTestId('lab-showing-latest')).toBe(null)
    await importAs('Sim Eval 1', V16_FILE_2, 'may-b.csv')
    expect(what()).toBe('All saved history') // never switched to the new file silently
    const lab = engine([[V16_FILE_1, 'may-a.csv', 'Sim Eval 1'], [V16_FILE_2, 'may-b.csv', 'Sim Eval 1']])
    expect(facts()).toMatch(new RegExp(`^· ${lab.trips.length} round trips \\(${lab.lots.length} platform rows in your CSV files\\) · 6 trading days \\(2026-05-04 – 2026-05-11\\)$`))
    expect(grossTile()).toBe(usd(lab.analytics.overview.totalCents)) // the engine's whole-history gross, overlap counted once
    const latest = screen.getByTestId('lab-showing-latest').textContent
    expect(latest).toMatch(/^Latest import may-b\.csv · \d+ round trips · gross [+-]\$[\d,]+\.\d\d Show only this import$/)
    fireEvent.click(screen.getByTestId('lab-showing-latest-btn')); await tick()
    expect(what()).toBe('Latest import: may-b.csv')
    expect(screen.getByTestId('lab-showing-subset').textContent).toBe(' — not all saved history')
    expect(screen.getByTestId('lab-showing').className).toMatch(/lab-showing--subset/)
    // a subset opens its options and notes by itself
    expect(screen.getByTestId('lab-scope')).toBeTruthy()
    expect(screen.getByTestId('lab-showing-change').getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(screen.getByTestId('lab-showing-all')); await tick()
    expect(what()).toBe('All saved history')
    expect(screen.queryByTestId('lab-scope')).toBe(null)
  })

  it('a scope the trader chose is kept when another file is imported (the latest import then means the new file)', async () => {
    render(<TradeReviewLab defaultOpen />)
    await importAs('Sim Eval 1', V16_FILE_1, 'may-a.csv')
    fireEvent.click(screen.getByTestId('lab-showing-change')); await tick()
    fireEvent.click(screen.getByRole('radio', { name: 'Date range' })); await tick()
    fireEvent.change(screen.getByLabelText('From trading day'), { target: { value: '2026-05-05' } }); await tick()
    expect(what()).toMatch(/^Trading days 2026-05-05 to /)
    await importAs('Sim Eval 1', V16_FILE_2, 'may-b.csv')
    expect(what()).toMatch(/^Trading days 2026-05-05 to /) // kept
    fireEvent.click(screen.getByTestId('lab-showing-latest-btn')); await tick()
    expect(what()).toBe('Latest import: may-b.csv')
  })

  it('another account label: shown on its own, said so, never added to the first', async () => {
    render(<TradeReviewLab defaultOpen />)
    await importAs('Sim Eval 1', V16_FILE_1, 'may-a.csv')
    await importAs('Sim Eval 2', V16_OTHER_FILE, 'other.csv')
    expect(what()).toBe('All saved history')
    const line = screen.getByTestId('lab-showing').textContent
    expect(line).toMatch(/Sim Eval 2 \(other account labels are never added in\)/)
    const other = engine([[V16_OTHER_FILE, 'other.csv', 'Sim Eval 2']])
    expect(grossTile()).toBe(usd(other.analytics.overview.totalCents))
  })

  it('the label just imported is the one shown, in the same render, even when another label has later trades', async () => {
    render(<TradeReviewLab defaultOpen />)
    await importAs('Sim Eval 2', V16_OTHER_FILE, 'other.csv') // 2026-05-08: the most recent activity
    await importAs('Sim Eval 1', V16_FILE_1, 'may-a.csv') // 2026-05-04 – 05-07, imported last
    expect(screen.getByTestId('lab-showing-account').textContent).toBe('Sim Eval 1')
    const one = engine([[V16_FILE_1, 'may-a.csv', 'Sim Eval 1']])
    expect(grossTile()).toBe(usd(one.analytics.overview.totalCents))
  })
})

describe('Review Overview V2.1: the latest-import line never hides a round trip the file cuts (financial review M1)', () => {
  it('a round trip with one exit in each file: the line says it is not in its gross, with the whole round trip gross', async () => {
    const { buildCsv } = await import('../../test/fixtures/v12Synthetic.js')
    // trip A (+2 pts, 1 ES) and trip B (2 ES, exits +2 and +2) in the first file; B's second exit and trip C (-1 pt) in the second
    const all = buildCsv([
      { day: '2026-05-04', atMin: 600, dir: 'long', qty: 1, entry: 5000, exits: [[1, 2]] },
      { day: '2026-05-04', atMin: 620, dir: 'long', qty: 2, entry: 5000, exits: [[1, 2], [1, 2]] },
      { day: '2026-05-04', atMin: 640, dir: 'long', qty: 1, entry: 5000, exits: [[1, -1]] },
    ], { firstId: 930000000000 })
    const [head, ...rows] = all.trim().split('\n')
    const a = [head, rows[0], rows[1]].join('\n') + '\n', b = [head, rows[2], rows[3]].join('\n') + '\n'
    render(<TradeReviewLab defaultOpen />)
    await importAs('Sim Eval 1', a, 'a.csv')
    await importAs('Sim Eval 1', b, 'b.csv')
    expect(screen.getByTestId('lab-showing-latest').textContent).toMatch(/^Latest import b\.csv · 1 round trip · gross -\$50\.00 · not counted here: 1 round trip this file holds only part of \(\+\$200\.00 gross for the whole round trip\)/)
    expect(screen.getByTestId('lab-showing-account').textContent).toBe('Sim Eval 1')
  })
})

describe('Review Overview V2.1: reading order and one way in', () => {
  it('Overview: what the figures cover, the figures, the latest trading day, reconciliation, then Fees & evidence', async () => {
    render(<TradeReviewLab defaultOpen />)
    await importAs('Sim Eval 1', V16_FILE_1, 'may-a.csv')
    const panel = document.getElementById('lab-panel-overview')
    const order = ['[data-testid=lab-showing]', '#lab-overview', '#lab-latest-h', '.lab-recon-line, [data-testid=lab-recon], #lab-recon', '#lab-evidence']
      .map((sel) => panel.querySelector(sel))
    expect(order.every(Boolean)).toBe(true)
    for (let i = 1; i < order.length; i++) expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // the history context above the tabs no longer repeats what the figures cover
    expect(screen.getByTestId('lab-ctx-facts').textContent).not.toMatch(/Figures show/)
  })

  it('one way to import: the Import CSV button beside the history opens the importer under it; no "Add a CSV" fold, no "Next:" suggestions', async () => {
    render(<TradeReviewLab defaultOpen />)
    await importAs('Sim Eval 1', V16_FILE_1, 'may-a.csv')
    expect(document.querySelector('details.lab-add')).toBe(null)
    expect(screen.queryByText(/^Add a CSV$/)).toBe(null)
    // optional suggestions are gone; only a must-fix line remains (jsdom has no device copy: the history is not saved yet)
    expect(document.querySelector('.lab-next').textContent).toMatch(/^Next: Your trading history is not saved on this device\. Save trading history$/)
    expect(screen.queryByRole('button', { name: /^Import the next CSV|^Go to Trade setups|^Review the imported day/ })).toBe(null)
    const ctx = document.querySelector('.lab-ctx')
    expect(within(ctx).getByRole('button', { name: /^Import CSV/ })).toBeTruthy()
  })

  it('back to the Import review from elsewhere: Overview opens and its heading takes focus (never a hidden panel)', async () => {
    render(<TradeReviewLab defaultOpen status={<section data-testid="import-review"><h3 id="ir-h" tabIndex={-1}>Import review</h3></section>} />)
    await importAs('Sim Eval 1', V16_FILE_1, 'may-a.csv')
    // on Overview it sits under the figures
    const panel = document.getElementById('lab-panel-overview')
    expect(panel.querySelector('#lab-overview').compareDocumentPosition(panel.querySelector('#ir-h')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: /^Performance/ })); await tick()
    act(() => { openReviewLab('status') })
    await waitFor(() => expect(document.activeElement.id).toBe('ir-h'))
    expect(screen.getByRole('tab', { name: /^Overview/ }).getAttribute('aria-selected')).toBe('true')
  })
})

describe('Review Overview V2.1: review fixes (UX H1 / L4, blind returning test H1 / M4)', () => {
  it('the scope line buttons keep focus on the line; a full date range is not called a subset; the latest-day card says it is the whole day', async () => {
    render(<TradeReviewLab defaultOpen />)
    await importAs('Sim Eval 1', V16_FILE_1, 'may-a.csv')
    await importAs('Sim Eval 1', V16_FILE_2, 'may-b.csv')
    fireEvent.click(screen.getByTestId('lab-showing-latest-btn'))
    await waitFor(() => expect(document.activeElement.id).toBe('lab-ov-h'))
    expect(screen.getByTestId('lab-latest-whole').textContent).toMatch(/^The whole day from all saved history — the figures above show latest import: may-b\.csv only/)
    fireEvent.click(screen.getByTestId('lab-showing-all'))
    await waitFor(() => expect(document.activeElement.id).toBe('lab-ov-h'))
    expect(screen.queryByTestId('lab-latest-whole')).toBe(null)
    // a date range over every saved day: the whole history, no "not all saved history" flag
    fireEvent.click(screen.getByTestId('lab-showing-change')); await tick()
    fireEvent.click(screen.getByRole('radio', { name: 'Date range' })); await tick()
    expect(what()).toMatch(/^Trading days 2026-05-04 to 2026-05-11$/)
    expect(screen.queryByTestId('lab-showing-subset')).toBe(null)
    expect(screen.getByTestId('lab-showing-all')).toBeTruthy() // the way back to the plain scope stays
  })

  it('Daily review marks a day the view holds only part of', async () => {
    render(<TradeReviewLab defaultOpen />)
    await importAs('Sim Eval 1', V16_FILE_1, 'may-a.csv')
    await importAs('Sim Eval 1', V16_FILE_2, 'may-b.csv')
    fireEvent.click(screen.getByTestId('lab-showing-latest-btn')); await tick()
    fireEvent.click(screen.getByRole('tab', { name: /^Daily review/ })); await tick()
    const cut = [...document.querySelectorAll('[data-testid^=daily-part-]')]
    const notes = screen.getByTestId('lab-scope').textContent
    if (/This view holds only part of/.test(notes)) expect(cut.length).toBeGreaterThan(0)
    for (const el of cut) expect(el.textContent).toBe(' · part of this day only (this view)')
  })

  it('Escape closes the importer and returns focus to Import CSV', async () => {
    render(<TradeReviewLab defaultOpen />)
    await importAs('Sim Eval 1', V16_FILE_1, 'may-a.csv')
    await waitFor(() => expect(document.activeElement.id).toBe('lab-tab-overview')) // the first import's own focus settles first
    fireEvent.click(document.getElementById('lab-importbar-btn'))
    await waitFor(() => expect(document.activeElement.id).toBe('lab-import-h'))
    fireEvent.keyDown(document.activeElement, { key: 'Escape' })
    await waitFor(() => expect(document.activeElement.id).toBe('lab-importbar-btn'))
    expect(document.querySelector('.lab-add').hidden).toBe(true)
  })
})
