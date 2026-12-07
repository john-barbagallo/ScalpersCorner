// Paper trades: names, heading level and focus targets (refused submit -> first invalid field; refused exit -> the exit
// price; logged exit -> the trade's row under Closed paper trades). SYNTHETIC events.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, within, fireEvent, waitFor, cleanup } from '@testing-library/react'
import PaperTrades from './PaperTrades.jsx'
import { makePaperCall, makePaperExit } from '../shadow/paper.js'

afterEach(() => cleanup())
const call = (id, o, createdAt) => ({ id, ...makePaperCall({ target: '', setupTag: '', reason: 'synthetic', size: '1', ...o }), createdAt })
const NG = call('ng', { instrument: 'NG', direction: 'short', entry: '3.456', stop: '3.5', size: '2' }, 3000)

describe('PaperTrades: accessible names, heading level, focus', () => {
  it('is an h3 under the Library h2; the setup tag field has its label as accessible name', () => {
    render(<PaperTrades events={[]} onSubmit={vi.fn()} onLogExit={vi.fn()} />)
    expect(screen.getByRole('heading', { level: 3, name: /^Paper trades — all 16 contracts/ })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 4, name: 'New paper trade' })).toBeTruthy()
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()
    const tag = screen.getByRole('combobox', { name: 'Setup tag (optional)' })
    expect(tag.tagName).toBe('INPUT')
  })

  it('a refused submit focuses the first invalid field', async () => {
    const onSubmit = vi.fn()
    render(<PaperTrades events={[]} onSubmit={onSubmit} onLogExit={vi.fn()} />)
    const form = screen.getByRole('form', { name: 'New paper trade' })
    fireEvent.click(within(form).getByRole('button', { name: /^Save paper trade/ }))
    await waitFor(() => expect(document.activeElement.getAttribute('aria-invalid')).toBe('true'))
    const first = form.querySelector('[aria-invalid="true"]')
    expect(document.activeElement).toBe(first)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('a refused exit focuses the exit price; a logged exit focuses the trade’s row under Closed paper trades', async () => {
    const onLogExit = vi.fn().mockResolvedValue(undefined)
    const { rerender } = render(<PaperTrades events={[NG]} onSubmit={vi.fn()} onLogExit={onLogExit} />)
    const row = screen.getByText(/^NG ×2 3\.456/).closest('li')
    const box = within(row).getByLabelText('Exit price')
    const btn = within(row).getByRole('button', { name: 'Log exit' })
    fireEvent.change(box, { target: { value: '3.4555' } })
    btn.focus(); fireEvent.click(btn)
    await waitFor(() => expect(document.activeElement).toBe(box))
    fireEvent.change(box, { target: { value: '3.441' } })
    btn.focus(); fireEvent.click(btn)
    await waitFor(() => expect(onLogExit).toHaveBeenCalledWith('ng', { exitPrice: '3.441', note: '' }))
    // the saved exit arrives: the open row (and the focused button) unmount
    rerender(<PaperTrades events={[NG, { id: 'ngx', ...makePaperExit('ng', { exitPrice: '3.441' }), createdAt: 3100 }]} onSubmit={vi.fn()} onLogExit={onLogExit} />)
    const closed = await waitFor(() => document.querySelector('[data-closed-id="ng"]'))
    await waitFor(() => expect(document.activeElement).toBe(closed))
    expect(closed.getAttribute('tabindex')).toBe('-1')
    expect(screen.getByText('Open paper trades · 0')).toBeTruthy()
  })
})
