// NinjaTrader Executions identity panels: focus never falls to <body> when the pressed control unmounts (held answers,
// replace preview / apply / cancel, put back); preview heading focused, errors announced; archived reasons. SYNTHETIC CSVs.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { HeldExecutions, ReplaceReport } from './ExecutionIdentity.jsx'
import { emptyState, addImport } from '../../review/store.js'
import { sha256Hex } from '../../review/sha256.js'
import { ninjatraderExecutions } from '../../import/adapters/ninjatraderExecutions.js'
import { resolveHeld, replaceImport, putBackReplaced } from '../../review/identityOps.js'

let fetchSpy
beforeEach(() => { fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden'))); vi.stubGlobal('fetch', fetchSpy) })
afterEach(() => { expect(fetchSpy).not.toHaveBeenCalled(); cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const HEAD = 'Instrument,Action,Quantity,Price,Time,ID,E/X,Position,Order ID,Name,Commission,Rate,Account,Connection,'
const row = (a, q, p, t, id, pos) => `MES 12-26,${a},${q},${p},11/4/2026 ${t},${id},${pos === '-' ? 'Exit' : 'Entry'},${pos},o${id},Entry,$0.62,1,SimSynthetic1,My NinjaTrader,`
const NL = String.fromCharCode(10)
const csv = (...rows) => [HEAD, ...rows].join(NL) + NL
const T1 = [row('Buy', 1, 6000, '10:00:00 AM', 'q1', '1 L'), row('Sell', 1, 6002, '10:05:00 AM', 'q2', '-')]
const T2 = [row('Sell', 1, 6010, '11:00:00 AM', 'q3', '1 S'), row('Buy', 1, 6008, '11:02:00 AM', 'q4', '-')]
const BOTH = csv(...T1, ...T2)
const BOTH_RENUMBERED = csv(T1[0], row('Sell', 1, 6002, '10:05:00 AM', 'r2', '-'), T2[0], row('Buy', 1, 6008, '11:02:00 AM', 'r4', '-'))
const BOTH_LATER = csv(...T1, ...T2, row('Buy', 1, 6020, '12:00:00 PM', 'q5', '1 L'), row('Sell', 1, 6021, '12:03:00 PM', 'q6', '-'))

function load(state, text, fileName) {
  const meta = { importId: sha256Hex(text), fileName, accountLabel: 'Eval A', timeZone: 'America/New_York' }
  const r = addImport(state, ninjatraderExecutions.parse(text, meta), meta)
  return r.state
}
const readText = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsText(f) })
function Harness({ initial, readOnly = false }) {
  const [state, setState] = useState(initial)
  const dispatch = (a) => setState((s) => {
    const r = a.type === 'identityResolve' ? resolveHeld(s, a.importId, a.segmentKey, a.choice, a.at)
      : a.type === 'replaceImport' ? replaceImport(s, a.oldImportId, a.parsed, a.meta, a.at)
        : a.type === 'putBack' ? putBackReplaced(s, a.keptImportId, a.at) : { error: 'n/a' }
    return r.error ? s : r.state
  })
  return (
    <div>
      <h3 id="lab-import-h" tabIndex={-1}>Import</h3>
      <HeldExecutions state={state} dispatch={dispatch} readOnly={readOnly} />
      <ReplaceReport state={state} dispatch={dispatch} readOnly={readOnly} readFile={readText} />
    </div>
  )
}
const active = () => document.activeElement
const spans = () => screen.queryAllByTestId('held-span')

describe('held executions: focus after an answer', () => {
  it('answer one -> the next held span; answer the last -> the Import heading (never <body>)', async () => {
    const s = load(load(emptyState(), BOTH, 'day.csv'), BOTH_RENUMBERED, 'day-later.csv')
    render(<Harness initial={s} />)
    expect(spans().length).toBe(2)
    const first = within(spans()[0]).getByRole('button', { name: /^Same execution/ })
    first.focus(); fireEvent.click(first)
    await waitFor(() => expect(spans().length).toBe(1))
    await waitFor(() => expect(active()).toBe(spans()[0]))
    expect(active().getAttribute('tabindex')).toBe('-1')
    fireEvent.click(within(spans()[0]).getByRole('button', { name: /^Same execution/ }))
    await waitFor(() => expect(screen.queryByTestId('held-executions')).toBeNull())
    await waitFor(() => expect(active()).toBe(document.getElementById('lab-import-h')))
  })

  it('archived: the disabled answers carry their reason', () => {
    const s = load(load(emptyState(), BOTH, 'day.csv'), BOTH_RENUMBERED, 'day-later.csv')
    render(<Harness initial={s} readOnly />)
    const b = within(spans()[0]).getByRole('button', { name: /^Same execution/ })
    expect(b.disabled).toBe(true)
    expect(document.getElementById(b.getAttribute('aria-describedby')).textContent).toMatch(/archived: held executions can be read here, not answered/)
  })
})

describe('replace an imported report: focus and announcements', () => {
  const pickTarget = () => {
    const sel = screen.getByLabelText('Report to replace')
    fireEvent.change(sel, { target: { value: sel.querySelectorAll('option')[1].value } })
  }
  const choose = (text, name) => fireEvent.change(screen.getByLabelText('Replacement Executions CSV'), { target: { files: [new File([text], name, { type: 'text/csv' })] } })

  it('preview -> its heading is focused; Cancel -> the file input; Replace -> the summary; Put it back -> the summary', async () => {
    render(<Harness initial={load(emptyState(), BOTH, 'day.csv')} />)
    pickTarget()
    choose(BOTH_LATER, 'day-later.csv')
    await waitFor(() => expect(screen.getByTestId('replace-report').textContent).toMatch(/Preview/))
    const h = screen.getByRole('heading', { name: 'Preview — nothing changed yet.' })
    await waitFor(() => expect(active()).toBe(h))
    fireEvent.click(within(screen.getByTestId('replace-preview')).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(active()).toBe(screen.getByLabelText('Replacement Executions CSV')))
    choose(BOTH_LATER, 'day-later.csv')
    const apply = await screen.findByRole('button', { name: 'Replace the report' })
    apply.focus(); fireEvent.click(apply)
    await waitFor(() => expect(screen.queryByTestId('replace-preview')).toBeNull())
    const summary = screen.getByTestId('replace-report').querySelector('summary')
    await waitFor(() => expect(active()).toBe(summary))
    const back = within(screen.getByTestId('replaced-kept')).getByRole('button', { name: 'Put it back' })
    back.focus(); fireEvent.click(back)
    await waitFor(() => expect(screen.queryByTestId('replaced-kept')?.textContent || '').toMatch(/day-later\.csv/))
    await waitFor(() => expect(active()).toBe(screen.getByTestId('replace-report').querySelector('summary')))
  })

  it('a refused file is announced as an alert; focus stays on the file input', async () => {
    render(<Harness initial={load(emptyState(), BOTH, 'day.csv')} />)
    pickTarget()
    const input = screen.getByLabelText('Replacement Executions CSV')
    input.focus()
    choose('not,a,ninjatrader,file\n1,2,3,4\n', 'x.csv')
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/^Not replaced:/)
    expect(active()).toBe(input)
  })

  it('archived: the file control is shown off, with its reason', () => {
    render(<Harness initial={load(emptyState(), BOTH, 'day.csv')} readOnly />)
    pickTarget()
    const input = screen.getByLabelText('Replacement Executions CSV')
    expect(input.disabled).toBe(true)
    expect(input.closest('label').className).toMatch(/lab-file--off/)
    expect(document.getElementById(input.getAttribute('aria-describedby')).textContent).toMatch(/archived: its reports can be downloaded, not replaced/)
  })
})
