// Reported trades + Account performance: removing a saved report keeps focus (Remove… -> Keep, Keep -> Remove…, removed ->
// the section heading, or the panel heading when it was the last). Scrollable tables are named keyboard regions; the
// reported badge is not the amber "preview" badge. SYNTHETIC reports only.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import { useState } from 'react'
import ReportedTradesSection from './ReportedTradesSection.jsx'
import AccountPerformanceSection from './AccountPerformanceSection.jsx'
import { readReportedTrades, buildReportedRecord } from '../../review/reportedTrades.js'
import { readSummaryForSave, buildSummaryRecord } from '../../review/platformSummary.js'
import { ntTradesCsv, DAY_A, DAY_B } from '../../test/fixtures/ntTradesSynthetic.js'
import { ntSummaryCsv } from '../../test/fixtures/ntSummarySynthetic.js'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

const reported = (text, fileName) => {
  const read = readReportedTrades(text, { timeZone: 'America/New_York' })
  expect(read.ok).toBe(true)
  return buildReportedRecord(read.draft, { account: 'Eval A', fileName, savedAt: '2026-11-01T00:00:00.000Z' }).record
}
const summary = (d, fileName) => {
  const read = readSummaryForSave(ntSummaryCsv({ sd: `9/${d}/2026`, ed: `9/${d}/2026` }))
  expect(read.ok).toBe(true)
  return buildSummaryRecord(read.draft, { account: 'Eval A', fileName, dateOrder: 'mdy', savedAt: '2026-11-01T00:00:00.000Z' }).record
}
function Panel({ Section, initial }) {
  const [list, setList] = useState(initial)
  return (
    <div role="tabpanel" aria-label="Overview">
      <h2 id="panel-h" tabIndex={-1}>Overview</h2>
      <Section list={list} state={null} onChange={(next) => setList(next)} />
    </div>
  )
}
const active = () => document.activeElement

describe.each([
  ['Reported trades', ReportedTradesSection, () => [reported(ntTradesCsv(DAY_A), 'a.csv'), reported(ntTradesCsv(DAY_B), 'b.csv')], 'rpt', 'rpt-h'],
  ['Account performance', AccountPerformanceSection, () => [summary(22, 'a.csv'), summary(23, 'b.csv')], 'aps', 'aps-h'],
])('%s: removing a saved report keeps focus', (_name, Section, make, p, headingId) => {
  it('Remove… -> Keep; Keep -> Remove…; Remove -> the section heading; the last one -> the panel heading', async () => {
    render(<Panel Section={Section} initial={make()} />)
    const ask = screen.getAllByTestId(`${p}-remove`)[0]
    expect(ask.getAttribute('aria-label')).toMatch(/^Remove a\.csv \(/)
    ask.focus(); fireEvent.click(ask)
    const group = screen.getByRole('group', { name: /Confirm removal/ })
    await waitFor(() => expect(active()).toBe(within(group).getByRole('button', { name: 'Keep' })))
    expect(within(group).getByRole('button', { name: 'Remove' }).className).toMatch(/lab-btn--danger/)
    fireEvent.click(within(group).getByRole('button', { name: 'Keep' }))
    await waitFor(() => expect(active()).toBe(screen.getAllByTestId(`${p}-remove`)[0]))
    fireEvent.click(screen.getAllByTestId(`${p}-remove`)[0])
    fireEvent.click(screen.getByTestId(`${p}-remove-yes`))
    await waitFor(() => expect(screen.getAllByTestId(`${p}-remove`)).toHaveLength(1))
    await waitFor(() => expect(active()).toBe(document.getElementById(headingId)))
    fireEvent.click(screen.getByTestId(`${p}-remove`))
    fireEvent.click(screen.getByTestId(`${p}-remove-yes`))
    await waitFor(() => expect(document.getElementById(headingId)).toBeNull())
    await waitFor(() => expect(active()).toBe(document.getElementById('panel-h')))
  })
})

describe('report tables and badges', () => {
  it('reported trades: the badge is the reported badge; the by-instrument table is a named, focusable region', () => {
    render(<Panel Section={ReportedTradesSection} initial={[reported(ntTradesCsv(DAY_A), 'a.csv')]} />)
    expect(screen.getByTestId('rpt-label').className).toBe('imp-badge imp-badge--reported')
    const region = screen.getByRole('region', { name: /^By instrument — Eval A/ })
    expect(region.getAttribute('tabindex')).toBe('0')
    expect(within(region).getByTestId('rpt-by-instrument')).toBeTruthy()
  })
  it('account performance: each scrollable table is a named, focusable region', () => {
    render(<Panel Section={AccountPerformanceSection} initial={[summary(22, 'a.csv')]} />)
    const region = screen.getByRole('region', { name: 'Every statistic in a.csv, as written' })
    expect(region.getAttribute('tabindex')).toBe('0')
  })
})
