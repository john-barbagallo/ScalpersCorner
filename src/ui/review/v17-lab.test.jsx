// V1.7 in the Trade Review Lab, SYNTHETIC histories only (v17Synthetic.js):
//   * P0 audit fix: "Latest trading day" never adds two account labels together;
//   * Trade setups are optional context — no backlog badge, no required step, no primary button — and confirming a
//     setup never changes an imported execution record.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import TradeReviewLab from './TradeReviewLab.jsx'
import { getLabExecution, setLabExecution } from './labBridge.js'
import { V17_FILE_1, V17_FILE_2, V17_OTHER_FILE } from '../../test/fixtures/v17Synthetic.js'

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn() })
afterEach(() => { cleanup(); setLabExecution(null) })

const live = () => document.querySelector('.lab-live')
async function importAs(label, text, name) {
  const ib = screen.queryAllByRole('button', { name: /^Import CSV/ })[0]
  if (ib && !screen.queryByLabelText('Account label')) fireEvent.click(ib)
  fireEvent.change(screen.getByLabelText('Account label'), { target: { value: label } })
  const before = live() ? live().textContent : ''
  fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([text], name, { type: 'text/csv' })] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
}
async function twoLabels() {
  render(<TradeReviewLab defaultOpen />)
  await importAs('Sim Eval 1', V17_FILE_1, 'jun-a.csv')
  fireEvent.click(screen.getAllByRole('button', { name: /^Import CSV/ })[0])
  await importAs('Sim Eval 1', V17_FILE_2, 'jun-b.csv')
  fireEvent.click(screen.getAllByRole('button', { name: /^Import CSV/ })[0])
  await importAs('Sim Eval 2', V17_OTHER_FILE, 'other.csv')
}

describe('Latest trading day: one row per account label, never added together (P0 audit)', () => {
  it('Jun 9 traded under both labels: Sim Eval 1 −$500.00 · 5 · and Sim Eval 2 +$25.00 · 2 — no −$475.00 anywhere', async () => {
    await twoLabels()
    const box = document.querySelector('.lab-latest')
    expect(box.textContent).toMatch(/Latest trading day 2026-06-09/)
    expect(box.textContent).toMatch(/each account label on its own/)
    const rows = within(box).getAllByTestId('lab-latest-acct')
    expect(rows.map((r) => r.querySelector('b').textContent)).toEqual(['Sim Eval 1', 'Sim Eval 2'])
    const fig = (r, label) => [...r.querySelectorAll('.lab-latest__figs > div')].find((d) => d.querySelector('dt').textContent.startsWith(label)).querySelector('dd').textContent
    expect([fig(rows[0], 'Gross'), fig(rows[0], 'Round trips')]).toEqual(['-$500.00', '5'])
    expect([fig(rows[1], 'Gross'), fig(rows[1], 'Round trips')]).toEqual(['+$25.00', '2'])
    expect(box.textContent).not.toMatch(/537\.50/)
    expect(fig(rows[0], 'Net')).toBe('unknown') // fees unknown stays unknown, never $0
  })
})

describe('Trade setups: optional, and never a change to the records', () => {
  it('no backlog badge, no required step, no solid button; the terms are explained once', async () => {
    await twoLabels()
    const tab = screen.getByRole('tab', { name: /^Trade setups/ })
    expect(tab.textContent).toBe('Trade setups · optional')
    expect(screen.queryByRole('list', { name: 'Review steps' })).toBeNull() // Review V2: no step list at all; setups were never a step
    const latest = document.querySelector('.lab-latest')
    expect(within(latest).getByRole('button', { name: /possible setup groups?.*\(optional\)/ }).className).toBe('lab-btn')
    fireEvent.click(tab)
    const sec = document.getElementById('lab-ideas')
    expect(sec.textContent).toMatch(/Optional\. Group entries only if you want/)
    expect(sec.textContent).toMatch(/Round trip.*Attempt.*Setup.*Confirmed group/)
    expect(sec.querySelectorAll('button.primary, .lab-btn--go')).toHaveLength(0)
    // with two labels every not-grouped row names its own label
    expect([...sec.querySelectorAll('.lab-row-acct')].map((e) => e.textContent)).toContain('Sim Eval 2')
  })
  it('confirming "Same setup" groups the attempts; every imported round trip keeps its time, size and gross', async () => {
    await twoLabels()
    await waitFor(() => expect(getLabExecution()).not.toBeNull())
    const facts = () => getLabExecution().accounts.flatMap((a) => a.list.map((t) => [t.tripKey, t.entryMs, t.exitMs, t.qty, t.grossCents].join('|'))).sort()
    const before = facts()
    fireEvent.click(screen.getByRole('tab', { name: /^Trade setups/ }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Same setup' })[0])
    await waitFor(() => expect(document.getElementById('lab-confirmed-h')).toBeTruthy())
    expect(document.getElementById('lab-confirmed-h').textContent).toMatch(/Confirmed setups 1/)
    await waitFor(() => expect(facts()).toEqual(before))
  })
})
