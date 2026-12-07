// V2.3 import workflow in the Trade Review Lab, AS SHIPPED (NinjaTrader Executions saves with per-fill identity
// provenance since 2026-11-20 — previewed first, saved on "Save these trades"; NinjaTrader Trades and TopstepX stay
// preview-only):
//   - Tradovate stays the default and imports exactly as before (same labels, same flow)
//   - the platform is chosen explicitly; NinjaTrader / TopstepX exports are PREVIEWED and NEVER saved
//   - a file from another platform than the one chosen is named, never read as the chosen one
//   - nothing touches the network. SYNTHETIC files only.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import fs from 'node:fs'
import path from 'node:path'
import TradeReviewLab from './TradeReviewLab.jsx'
import { SYNTHETIC_CSV } from '../../test/fixtures/review/fixtures.js'
import { PLATFORMS } from '../../import/directory.js'
import { adapters, canSave } from '../../import/registry.js'

const fx = (n) => fs.readFileSync(path.resolve('src/import/fixtures', n), 'utf8')
let fetchSpy
beforeEach(() => {
  fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden in the Lab')))
  vi.stubGlobal('fetch', fetchSpy)
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => { expect(fetchSpy).not.toHaveBeenCalled(); cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const live = () => document.querySelector('.lab-live')
const file = (text, name) => new File([text], name, { type: 'text/csv' })
const fileInput = () => document.querySelector('#lab-import input[type="file"]')
async function choose(text, name) {
  const before = live().textContent
  fireEvent.change(fileInput(), { target: { files: [file(text, name)] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
}
const pick = (id) => fireEvent.change(screen.getByLabelText('Platform and export'), { target: { value: id } })
// NinjaTrader Executions: previewed first; "Save these trades" saves exactly what the direct save did
async function save() {
  const b = await screen.findByTestId('import-exec-save')
  await waitFor(() => expect(b.disabled).toBe(false))
  fireEvent.click(b)
}
function open() {
  render(<TradeReviewLab defaultOpen />)
  fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
}

describe('V2.3 import workflow (as shipped)', () => {
  it('Tradovate is the default and the form reads exactly as before; the formats that cannot save are labelled preview only', () => {
    open()
    const sel = screen.getByLabelText('Platform and export')
    expect(sel.value).toBe('tradovate-performance-v1')
    expect([...sel.options].map((o) => o.textContent)).toEqual([
      'Tradovate — Performance',
      'NinjaTrader — Trades (saved as reported trades)', // reportedTrades.js: kept apart, never as lots
      'NinjaTrader — Executions',
      'TopstepX — Trades (preview only)',
    ])
    expect(screen.getByText('Select Performance CSV')).toBeTruthy()
    expect(screen.getByLabelText('Performance CSV file').getAttribute('accept')).toBe('.csv,text/csv,application/vnd.ms-excel')
    expect(screen.getByLabelText('Report time zone')).toBeTruthy()
    expect(document.getElementById('lab-preview-only')).toBeNull()
  })

  it('a Tradovate Performance CSV imports as before: the Lab opens, no preview', async () => {
    open()
    await choose(SYNTHETIC_CSV, 'Performance.csv')
    await waitFor(() => expect(screen.getByRole('tablist')).toBeTruthy())
    expect(screen.queryByTestId('import-preview')).toBeNull()
  })

  it('NinjaTrader Executions chosen: SAVED, with the identity of its fills shown (never broker-verified); a repeat changes nothing', async () => {
    open()
    pick('ninjatrader-executions-v1')
    expect(document.getElementById('lab-preview-only')).toBeNull()
    expect(screen.getByText('Select NinjaTrader — Executions CSV')).toBeTruthy()
    const text = fx('ninjatrader-executions.synthetic.csv')
    await choose(text, 'NinjaTrader Grid_Executions.csv')
    expect(screen.queryByRole('tablist')).toBeNull() // nothing saved before the preview is confirmed
    await save()
    await waitFor(() => expect(screen.getByRole('tablist')).toBeTruthy())
    expect(screen.queryByTestId('import-preview')).toBeNull()
    const idl = await screen.findByTestId('import-identity')
    expect(idl.textContent).toMatch(/4 source fingerprint, one export so far/)
    expect(idl.textContent).toMatch(/not broker-verified/)
    expect(screen.queryByTestId('held-executions')).toBeNull()
    await choose(text, 'again.csv')
    expect(screen.getByTestId('import-exec-status').textContent).toMatch(/already saved .* nothing to add/)
    expect(screen.queryByTestId('import-exec-save')).toBeNull()
  })

  it('a re-numbered execution is HELD with its reason; "Same execution" links it and the hold clears', async () => {
    const head = 'Instrument,Action,Quantity,Price,Time,ID,E/X,Position,Order ID,Name,Commission,Rate,Account,Connection,'
    const row = (a, q, p, t, id, pos) => `MES 12-26,${a},${q},${p},11/4/2026 ${t},${id},${pos === '-' ? 'Exit' : 'Entry'},${pos},o${id},Entry,$0.62,1,SimSynthetic1,My NinjaTrader,`
    const NL = String.fromCharCode(10)
    const f1 = [head, row('Buy', 1, 6000, '10:00:00 AM', 'q1', '1 L'), row('Sell', 1, 6002, '10:05:00 AM', 'q2', '-')].join(NL) + NL
    const f2 = [head, row('Buy', 1, 6000, '10:00:00 AM', 'q1', '1 L'), row('Sell', 1, 6002, '10:05:00 AM', 'r2', '-')].join(NL) + NL
    open()
    pick('ninjatrader-executions-v1')
    await choose(f1, 'day.csv')
    await save()
    await waitFor(() => expect(screen.getByRole('tablist')).toBeTruthy())
    await choose(f2, 'day-later.csv')
    await save()
    const held = await screen.findByTestId('held-executions')
    expect(held.textContent).toMatch(/execution r2 is new, but saved execution q2/)
    expect(live().textContent).toMatch(/2 fills held for your decision/) // the whole round trip (q1 + r2) waits
    fireEvent.click(within(held).getByRole('button', { name: /Same execution/ }))
    await waitFor(() => expect(screen.queryByTestId('held-executions')).toBeNull())
    expect(live().textContent).toMatch(/linked to the saved fill \(reconciled by you\)/)
  })

  it('replace an imported NinjaTrader report: previewed first, then applied; the replaced file is kept (put back offered)', async () => {
    const head = 'Instrument,Action,Quantity,Price,Time,ID,E/X,Position,Order ID,Name,Commission,Rate,Account,Connection,'
    const row = (a, q, p, t, id, pos) => `MES 12-26,${a},${q},${p},11/4/2026 ${t},${id},${pos === '-' ? 'Exit' : 'Entry'},${pos},o${id},Entry,$0.62,1,SimSynthetic1,My NinjaTrader,`
    const NL = String.fromCharCode(10)
    const f1 = [head, row('Buy', 1, 6000, '10:00:00 AM', 'q1', '1 L'), row('Sell', 1, 6002, '10:05:00 AM', 'q2', '-')].join(NL) + NL
    const f2 = [head, row('Buy', 1, 6000, '10:00:00 AM', 'q1', '1 L'), row('Sell', 1, 6003, '10:05:00 AM', 'q2', '-')].join(NL) + NL
    open()
    pick('ninjatrader-executions-v1')
    await choose(f1, 'day.csv')
    await save()
    await waitFor(() => expect(screen.getByRole('tablist')).toBeTruthy())
    const box = screen.getByTestId('replace-report')
    box.open = true // the trader opens the fold
    fireEvent.change(within(box).getByLabelText('Report to replace'), { target: { value: within(box).getByLabelText('Report to replace').options[1].value } })
    fireEvent.change(within(box).getByLabelText('Replacement Executions CSV'), { target: { files: [file(f2, 'day-fixed.csv')] } })
    const pv = await screen.findByTestId('replace-preview')
    expect(pv.textContent).toMatch(/Preview — nothing changed yet/)
    expect(pv.textContent).toMatch(/\$10\.00 → \+?\$15\.00/)
    fireEvent.click(within(pv).getByText('Replace the report'))
    await waitFor(() => expect(screen.getByTestId('replaced-kept').textContent).toMatch(/Replaced: day\.csv/))
    expect(live().textContent).toMatch(/day\.csv replaced by day-fixed\.csv/)
    expect(within(screen.getByTestId('replaced-kept')).getByText('Put it back').tagName).toBe('BUTTON')
  })

  it('TopstepX chosen: no time zone to choose (each time carries its offset); preview only', async () => {
    open()
    pick('topstepx-trades-v1')
    expect(screen.queryByLabelText('Report time zone')).toBeNull()
    expect(screen.getByText(/each time in this export carries its own offset/)).toBeTruthy()
    await choose(fx('topstepx-trades.synthetic.csv'), 'trades_export.csv')
    const p = await screen.findByTestId('import-preview')
    expect(p.textContent).toMatch(/Gross from prices\+?\$55\.00/)
    expect(p.textContent).toMatch(/whether Id stays the same/)
    expect(screen.queryByRole('tablist')).toBeNull()
  })

  it('a NinjaTrader file while Tradovate is chosen is named, not read; one tap previews it as NinjaTrader', async () => {
    open()
    await choose(fx('ninjatrader-executions.synthetic.csv'), 'grid.csv')
    expect(live().textContent).toMatch(/grid\.csv is a NinjaTrader — Executions export, not Tradovate — Performance\. Nothing was read\./)
    const m = screen.getByTestId('import-mismatch')
    const go = within(m).getByRole('button', { name: 'Preview as NinjaTrader — Executions' })
    await waitFor(() => expect(document.activeElement).toBe(go))
    expect(document.querySelectorAll('#lab-import .lab-notice').length).toBe(1) // the panel is the message: not repeated
    fireEvent.click(go)
    await screen.findByTestId('import-exec-preview')
    await save()
    await waitFor(() => expect(screen.getByRole('tablist')).toBeTruthy())
    expect(screen.getByLabelText('Platform and export').value).toBe('ninjatrader-executions-v1')
  })

  it('an unknown file with NinjaTrader chosen: refused with the missing columns, the platform list opens', async () => {
    open()
    pick('ninjatrader-executions-v1')
    await choose('a,b,c\n1,2,3\n', 'random.csv')
    expect(live().textContent).toMatch(/random\.csv is not a NinjaTrader — Executions export\. Nothing was read\./)
    expect(document.querySelector('.lab-problems--error').textContent).toMatch(/missing Instrument/)
    expect(screen.getByTestId('platform-directory').open).toBe(true)
  })

  it('the directory marks only validated formats Supported, and agrees with the registry', () => {
    const listed = PLATFORMS.flatMap((p) => p.reports).filter((r) => r.adapterId)
    for (const a of adapters()) {
      const r = listed.find((x) => x.adapterId === a.id)
      expect(r, a.id).toBeTruthy()
      expect(r.status === 'supported').toBe(canSave(a))
    }
  })
})

describe('the destination stays confirmed for what is read (financial review M1)', () => {
  it('after a mismatch, editing the account label withdraws the panel: nothing is read under an unconfirmed label', async () => {
    open()
    await choose(fx('ninjatrader-executions.synthetic.csv'), 'grid.csv')
    expect(screen.getByTestId('import-mismatch')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Another label' } })
    expect(screen.queryByTestId('import-mismatch')).toBeNull()
  })
})
