import { describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react'
import PaperTrades from './PaperTrades.jsx'
import ResearchLibrary from './shell/ResearchLibrary.jsx'
import { ROOTS } from '../instruments/registry.js'
import { makePaperCall, makePaperExit, PAPER_CALL } from '../shadow/paper.js'

const call = (id, o, createdAt) => ({ id, ...makePaperCall({ target: '', setupTag: '', reason: 'synthetic', size: '1', ...o }), createdAt })
const EVENTS = [
  call('gc', { instrument: 'GC', direction: 'long', entry: '2400', stop: '2395' }, 1000),
  { id: 'gcx', ...makePaperExit('gc', { exitPrice: '2401.7' }), createdAt: 1100 },
  call('es', { instrument: 'ES', direction: 'long', entry: '5000', stop: '4995' }, 2000),
  { id: 'esx', ...makePaperExit('es', { exitPrice: '5003.25' }), createdAt: 2100 },
  call('ng', { instrument: 'NG', direction: 'short', entry: '3.456', stop: '3.5', size: '2' }, 3000),
  // exam events in the same stream must not appear here
  { id: 'c1', kind: 'call', instrument: 'MES', direction: 'long', entry: 5000, stop: 4990, reason: 'EXAM-ONLY-CALL', createdAt: 500 },
]

describe('PaperTrades view (Shadow Ledger V2)', () => {
  it('the contract selector offers all 16 registry roots, labelled', () => {
    render(<PaperTrades events={[]} onSubmit={vi.fn()} onLogExit={vi.fn()} />)
    const sel = screen.getByLabelText('Contract')
    const opts = within(sel).getAllByRole('option')
    expect(opts.map((o) => o.value)).toEqual([...ROOTS])
    expect(opts.find((o) => o.value === 'GC').textContent).toMatch(/GC — Gold/)
  })

  it('labels the paper-trade outcome apart from the ES/MES scored evaluation, and says these are not exam calls', () => {
    render(<PaperTrades events={[]} onSubmit={vi.fn()} onLogExit={vi.fn()} />)
    const note = screen.getByRole('note', { name: 'About paper trades' })
    expect(note.textContent).toMatch(/Paper-trade outcome/)
    expect(note.textContent).toMatch(/ES\/MES scored evaluation/)
    expect(note.textContent).toMatch(/not exam calls/)
  })

  it('shows the chosen contract\'s own economics', () => {
    render(<PaperTrades events={[]} onSubmit={vi.fn()} onLogExit={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('Contract'), { target: { value: 'SI' } })
    expect(screen.getByTestId('pt-econ').textContent).toMatch(/SI: tick 0\.005 = \$25\.00 per contract · 1 point = \$5,000/)
  })

  it('invalid input is refused with accessible, per-field errors (contract tick grid)', () => {
    const onSubmit = vi.fn()
    render(<PaperTrades events={[]} onSubmit={onSubmit} onLogExit={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('Contract'), { target: { value: 'GC' } })
    fireEvent.change(screen.getByLabelText('Entry'), { target: { value: '2400.05' } })
    fireEvent.click(screen.getByRole('button', { name: /Save paper trade/ }))
    const entry = screen.getByLabelText('Entry')
    expect(entry.getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(entry.getAttribute('aria-describedby')).textContent).toMatch(/GC prices move in steps of 0\.1/)
    expect(screen.getByLabelText('Stop (= 1R)').getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByLabelText('One-line reason').getAttribute('aria-invalid')).toBe('true')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('a valid crude-oil paper trade is submitted as entered', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    render(<PaperTrades events={[]} onSubmit={onSubmit} onLogExit={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('Contract'), { target: { value: 'CL' } })
    fireEvent.change(screen.getByLabelText('Direction'), { target: { value: 'short' } })
    fireEvent.change(screen.getByLabelText('Size (contracts)'), { target: { value: '2' } })
    fireEvent.change(screen.getByLabelText('Entry'), { target: { value: '75.00' } })
    fireEvent.change(screen.getByLabelText('Stop (= 1R)'), { target: { value: '75.20' } })
    fireEvent.change(screen.getByLabelText('One-line reason'), { target: { value: 'inventory fade' } })
    fireEvent.click(screen.getByRole('button', { name: /Save paper trade/ }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ instrument: 'CL', direction: 'short', size: '2', entry: '75.00', stop: '75.20' })
    expect(await screen.findByText('Paper trade on CL saved.')).toBeTruthy()
  })

  it('closed gold trade: dollars from GC economics; every ES-specific score UNAVAILABLE with its evidence for GC', () => {
    render(<PaperTrades events={EVENTS} onSubmit={vi.fn()} onLogExit={vi.fn()} />)
    const gc = screen.getByText(/^GC ×1 2400→2401\.7/).closest('li')
    expect(gc.textContent).toMatch(/\+\$170\.00 · \+17 ticks · \+1\.70 pts/)
    const comps = within(gc).getByRole('list', { name: 'Scored evaluations for GC' })
    const items = within(comps).getAllByRole('listitem')
    expect(items).toHaveLength(3)
    for (const li of items) expect(li.textContent).toMatch(/Unavailable — needs .* for GC$/)
    expect(gc.textContent).not.toMatch(/R net/)
  })

  it('ES trade: the ES/MES scored evaluation is a value, marked reference only', () => {
    render(<PaperTrades events={EVENTS} onSubmit={vi.fn()} onLogExit={vi.fn()} />)
    const es = screen.getByText(/^ES ×1 5000→5003\.25/).closest('li')
    expect(es.textContent).toMatch(/\+\$162\.50/)
    expect(es.textContent).toMatch(/ES\/MES scored evaluation \(frozen MES cost model\) \+0\.45R net — reference only — not an exam call/)
  })

  it('open NG trade can be closed; exam calls never appear; totals by contract', async () => {
    const onLogExit = vi.fn().mockResolvedValue(undefined)
    render(<PaperTrades events={EVENTS} onSubmit={vi.fn()} onLogExit={onLogExit} />)
    expect(screen.getByText('Open paper trades · 1')).toBeTruthy()
    expect(screen.getByText('Closed paper trades · 2')).toBeTruthy()
    expect(screen.queryByText(/EXAM-ONLY-CALL/)).toBeNull()
    const ng = screen.getByText(/^NG ×2 3\.456/).closest('li')
    expect(ng.textContent).toMatch(/Open · risk 44 ticks = \$880\.00/)
    const box = within(ng).getByLabelText('Exit price')
    fireEvent.change(box, { target: { value: '3.4555' } })
    fireEvent.click(within(ng).getByRole('button', { name: 'Log exit' }))
    expect(box.getAttribute('aria-invalid')).toBe('true')
    fireEvent.change(box, { target: { value: '3.441' } })
    fireEvent.click(within(ng).getByRole('button', { name: 'Log exit' }))
    await waitFor(() => expect(onLogExit).toHaveBeenCalledWith('ng', { exitPrice: '3.441', note: '' }))
    const totals = screen.getByLabelText('Closed paper trades by contract')
    expect(totals.textContent).toMatch(/ES · n1 · \+13 ticks · \+\$162\.50/)
    expect(totals.textContent).toMatch(/GC · n1 · \+17 ticks · \+\$170\.00/)
  })

  it('a record with an unknown contract or newer schema is shown as stored, never scored, never crashes', () => {
    const odd = [
      { id: 'z', kind: PAPER_CALL, schema: 2, instrument: 'ZB', direction: 'long', entry: 110, stop: 109, size: 1, reason: 'bonds', createdAt: 1 },
      { id: 'n', kind: PAPER_CALL, schema: 9, instrument: 'ES', direction: 'long', entry: 5000, stop: 4995, size: 1, reason: 'future', createdAt: 2 },
    ]
    render(<PaperTrades events={odd} onSubmit={vi.fn()} onLogExit={vi.fn()} />)
    expect(screen.getByText(/Unknown contract — shown as stored/)).toBeTruthy()
    expect(screen.getByText(/Saved by a newer version — shown as stored/)).toBeTruthy()
  })

  it('Research Library: a separate "Paper trades (all contracts)" tab; the exam tab is unchanged', () => {
    render(<ResearchLibrary playbook={<p>pb</p>} paper={<p>exam ledger</p>} paperTrades={<p>v2 trades</p>} />)
    const tabs = within(screen.getByRole('tablist', { name: 'Research Library' })).getAllByRole('tab').map((t) => t.textContent)
    expect(tabs).toEqual(['Historical Playbook', 'Paper exam (Shadow Ledger)', 'Paper trades (all contracts)'])
    fireEvent.click(screen.getByRole('tab', { name: 'Paper trades (all contracts)' }))
    expect(screen.getByText('v2 trades')).toBeTruthy()
  })

  it('mobile 320px: the paper-trade styles wrap, use tokens only and set no fixed widths', () => {
    const css = fs.readFileSync(path.join(process.cwd(), 'src', 'index.css'), 'utf8')
    const pt = css.split('\n').filter((l) => /^\.pt-/.test(l)).join('\n')
    expect(pt).toMatch(/\.pt-f select, \.pt-f input \{ width: 100%; min-width: 0;/)
    expect(pt).not.toMatch(/(?:^|[\s;{])(?:min-)?width:\s*(?:[4-9]\d\d|\d{4,})px/)
    expect(pt).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(pt).toMatch(/overflow-wrap: anywhere/)
  })
})
