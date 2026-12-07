// V1.5 release ruling (the reviewer, 2026-11-02): the Lab context bar's saved-history dates, with SYNTHETIC data. One account
// label -> one range; several labels -> each label named with its own dates, never one range that reads as one account.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import TradeReviewLab from './TradeReviewLab.jsx'
import { KNOWN_CASE_CSV } from '../../test/fixtures/v14Synthetic.js'
import { buildCsv, periodATrips } from '../../test/fixtures/v12Synthetic.js'

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn() })
afterEach(() => { cleanup() })

const B_CSV = buildCsv([...periodATrips('2026-04-22').slice(0, 5), ...periodATrips('2026-04-23').slice(0, 2)], { firstId: 900000700000 })
const live = () => document.querySelector('.lab-live')
async function importAs(label, text, name) {
  fireEvent.change(screen.getByLabelText('Account label'), { target: { value: label } })
  const before = live().textContent
  fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([text], name, { type: 'text/csv' })] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
}
const facts = () => screen.getByTestId('lab-ctx-facts').textContent

describe('Lab context bar: saved-history dates per account label', () => {
  it('one label: one range, as before', async () => {
    render(<TradeReviewLab defaultOpen />)
    await importAs('Sim Eval 1', KNOWN_CASE_CSV, 'known.csv')
    await waitFor(() => expect(facts()).toMatch(/Saved history 2026-04-15 – 2026-04-22/))
    expect(screen.queryByTestId('lab-ctx-ranges')).toBeNull()
  })
  it('two labels: each label with its own dates; no single range spanning both', async () => {
    render(<TradeReviewLab defaultOpen />)
    await importAs('Sim Eval 1', KNOWN_CASE_CSV, 'known.csv')
    await importAs('Sim Eval 2', B_CSV, 'second.csv')
    await waitFor(() => expect(screen.getByTestId('lab-ctx-ranges')).toBeTruthy())
    const t = screen.getByTestId('lab-ctx-ranges').textContent
    expect(t).toMatch(/2 account labels, kept apart/)
    expect(t).toMatch(/Sim Eval 1 2026-04-15 – 2026-04-22/)
    expect(t).toMatch(/Sim Eval 2 2026-04-22 – 2026-04-23/)
    expect(facts()).not.toMatch(/2026-04-15 – 2026-04-23/) // the combined span, which belongs to neither label
    expect(facts()).toMatch(/2 CSV files/)
  })
})
