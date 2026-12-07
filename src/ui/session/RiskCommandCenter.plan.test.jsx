// Session plan instrument selector (pcplan 2026-11-20): all 16 registry roots with their registry names, grouped by
// market; ES / MES plans read unchanged; an unknown stored value is shown as stored (never crashes, never silently
// replaced); a refusal by older server rules is explained. docs/cockpit2/SESSION_PLAN_INSTRUMENTS.md.
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, within, act } from '@testing-library/react'
import RiskCommandCenter from './RiskCommandCenter.jsx'
import { ROOTS, INSTRUMENTS } from '../../instruments/registry.js'

const limits = { maxTrades: 4, maxLosses: 2 }
const view = (over = {}) => render(<RiskCommandCenter tradeDate="2026-11-20" d={null} limits={limits} riskPct={0.01} sizing={null} onSavePlan={vi.fn(async () => {})} {...over} />)
const sessionWith = (instrument) => ({ plan: { note: 'synthetic plan', instrument, balanceCents: null } })
const select = () => screen.getByLabelText('Instrument')
async function settle() { await act(async () => { await Promise.resolve(); await Promise.resolve() }) }

describe('plan instrument selector', () => {
  it('offers not-set plus all 16 roots, labelled with the registry names, grouped by market', () => {
    view()
    fireEvent.click(screen.getByRole('button', { name: 'Prepare the session' }))
    const opts = [...select().querySelectorAll('option')]
    expect(opts.map((o) => o.value)).toEqual(['', ...ROOTS])
    for (const r of ROOTS) expect(within(select()).getByRole('option', { name: `${r} — ${INSTRUMENTS[r].name}` })).toBeTruthy()
    expect([...select().querySelectorAll('optgroup')].map((g) => g.label)).toEqual(['S&P 500', 'Nasdaq-100', 'Dow Jones', 'Russell 2000', 'Gold', 'Silver', 'WTI crude oil', 'Natural gas'])
    // accessible: a real <label>, a described-by help text, no stale MES/ES-only wording
    expect(select().getAttribute('aria-describedby')).toContain('inst-help')
    expect(screen.getByTestId('plan-instrument-scope').textContent).toMatch(/label for this plan only/)
    expect(screen.getByTestId('plan-instrument-scope').textContent).not.toMatch(/MES or ES only/)
  })

  it('saves any of the new roots (NQ, MNG) as the plain root', async () => {
    for (const root of ['NQ', 'MNG']) {
      const onSavePlan = vi.fn(async () => {})
      const { unmount } = view({ onSavePlan })
      fireEvent.click(screen.getByRole('button', { name: 'Prepare the session' }))
      fireEvent.change(select(), { target: { value: root } })
      fireEvent.click(screen.getByRole('button', { name: 'Save plan' }))
      await settle()
      expect(onSavePlan).toHaveBeenCalledWith({ note: '', instrument: root, balanceCents: null })
      unmount()
    }
  })

  it('existing ES and MES plans read and re-open exactly as before (with the registry name)', () => {
    for (const r of ['ES', 'MES']) {
      const { unmount } = view({ session: sessionWith(r) })
      expect(screen.getByText(new RegExp(`Instrument ${r} — ${INSTRUMENTS[r].name}`))).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Edit plan' }))
      expect(select().value).toBe(r)
      unmount()
    }
  })

  it('an unknown stored value is shown as stored, kept selected, and must be changed before saving', async () => {
    const onSavePlan = vi.fn(async () => {})
    view({ session: sessionWith('ZB'), onSavePlan })
    expect(screen.getByText(/Instrument ZB · saved to your account/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Edit plan' }))
    expect(select().value).toBe('ZB')
    expect(within(select()).getByRole('option', { name: 'ZB (saved earlier, not in this list)' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }))
    await settle()
    expect(onSavePlan).not.toHaveBeenCalled()
    expect(select().getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText(/Choose a contract from the list/)).toBeTruthy()
    fireEvent.change(select(), { target: { value: 'CL' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }))
    await settle()
    expect(onSavePlan).toHaveBeenCalledWith({ note: 'synthetic plan', instrument: 'CL', balanceCents: null })
  })

  it('older server rules refusing a new root: a plain message, the form stays open; ES still saves', async () => {
    const onSavePlan = vi.fn(async (p) => { if (!['ES', 'MES'].includes(p.instrument)) throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }) })
    view({ onSavePlan })
    fireEvent.click(screen.getByRole('button', { name: 'Prepare the session' }))
    fireEvent.change(select(), { target: { value: 'GC' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }))
    await settle()
    expect(screen.getAllByText(/does not accept GC for a session plan yet/).length).toBeGreaterThan(0)
    expect(select()).toBeTruthy() // still open
    fireEvent.change(select(), { target: { value: 'ES' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }))
    await settle()
    expect(screen.getAllByText(/Session plan saved/).length).toBeGreaterThan(0)
  })

  it('a permission error on an ES plan keeps the generic message (not blamed on the instrument)', async () => {
    const onSavePlan = vi.fn(async () => { throw Object.assign(new Error('Missing or insufficient permissions'), { code: 'permission-denied' }) })
    view({ onSavePlan })
    fireEvent.click(screen.getByRole('button', { name: 'Prepare the session' }))
    fireEvent.change(select(), { target: { value: 'ES' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }))
    await settle()
    expect(screen.getAllByText(/Not saved: Missing or insufficient permissions\./).length).toBeGreaterThan(0)
    expect(screen.queryByText(/does not accept/)).toBeNull()
  })
})
