// NinjaTrader Executions — CHECKED BEFORE SAVING (owner journey): choose file -> account / evaluation -> platform, time zone
// and interpretation -> PREVIEW of executions and reconstructed round trips (what would be added, already saved, held, left
// out; identity provenance; coverage; gross before -> after) -> SAVE or CANCEL. Nothing is saved before "Save these trades";
// saving dispatches exactly what the direct save dispatched. Tradovate keeps its direct save. SYNTHETIC files only.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import fs from 'node:fs'
import path from 'node:path'
import TradeReviewLab from './TradeReviewLab.jsx'
import { ImportForm } from './ImportSection.jsx'
import { emptyState, addImport } from '../../review/store.js'
import { deriveLab } from '../../review/index.js'
import { sha256Hex } from '../../review/sha256.js'
import { planImport } from '../../import/pipeline.js'
import { ninjatraderExecutions } from '../../import/adapters/ninjatraderExecutions.js'
import { previewExecutionImport } from '../../review/executionPreview.js'
import { SYNTHETIC_CSV } from '../../test/fixtures/review/fixtures.js'

let fetchSpy
beforeEach(() => {
  fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden in the Lab')))
  vi.stubGlobal('fetch', fetchSpy)
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => { expect(fetchSpy).not.toHaveBeenCalled(); cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
vi.setConfig({ testTimeout: 30000 })

const NT_E = fs.readFileSync(path.resolve('src/import/fixtures/ninjatrader-executions.synthetic.csv'), 'utf8')
const HEAD = 'Instrument,Action,Quantity,Price,Time,ID,E/X,Position,Order ID,Name,Commission,Rate,Account,Connection,'
const row = (a, q, p, t, id, pos) => `MES 12-26,${a},${q},${p},11/4/2026 ${t},${id},${pos === '-' ? 'Exit' : 'Entry'},${pos},o${id},Entry,$0.62,1,SimSynthetic1,My NinjaTrader,`
const NL = String.fromCharCode(10)
const csv = (...rows) => [HEAD, ...rows].join(NL) + NL
const T1 = [row('Buy', 1, 6000, '10:00:00 AM', 'q1', '1 L'), row('Sell', 1, 6002, '10:05:00 AM', 'q2', '-')]
const T2 = [row('Sell', 1, 6010, '11:00:00 AM', 'q3', '1 S'), row('Buy', 1, 6008, '11:02:00 AM', 'q4', '-')]
const F1 = csv(...T1)
const F1_PLUS = csv(...T1, ...T2) // the same day exported again later, with one more round trip
const F1_RENUMBERED = csv(T1[0], row('Sell', 1, 6002, '10:05:00 AM', 'r2', '-')) // q2 re-numbered as r2

const live = () => document.querySelector('.lab-live')
const fileInput = () => document.querySelector('#lab-import input[type="file"]')
const fileOf = (text, name) => new File([text], name, { type: 'text/csv' })
async function choose(text, name) {
  const before = live().textContent
  fireEvent.change(fileInput(), { target: { files: [fileOf(text, name)] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
}
const pick = (id) => fireEvent.change(screen.getByLabelText('Platform and export'), { target: { value: id } })
const pv = () => screen.getByTestId('import-exec-preview')
const t = (id) => within(pv()).getByTestId(id).textContent
async function save() {
  const b = await screen.findByTestId('import-exec-save')
  await waitFor(() => expect(b.disabled).toBe(false))
  fireEvent.click(b)
}
function open() {
  render(<TradeReviewLab defaultOpen />)
  fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
  pick('ninjatrader-executions-v1')
}

describe('NinjaTrader Executions: preview first, then save', () => {
  it('preview -> save: everything the save would do is shown first; nothing is saved until "Save these trades"', async () => {
    open()
    await choose(NT_E, 'NinjaTrader Grid_Executions.csv')
    const p = await screen.findByTestId('import-exec-preview')
    await waitFor(() => expect(document.activeElement).toBe(document.getElementById('imp-exec-h')))
    expect(t('import-exec-status')).toMatch(/Preview — nothing has been saved yet\. Saving would add 3 round trips \(4 matched lots\)/)
    expect(p.textContent).toMatch(/NinjaTrader — Executions/)
    expect(t('import-exec-account')).toBe('Eval A')
    expect(t('import-exec-zone')).toMatch(/^America\/New_York/)
    expect(t('import-exec-added')).toMatch(/^3 \(4 matched lots\)/)
    expect(t('import-exec-saved')).toMatch(/^0 fills · 0 lots/)
    expect(t('import-exec-held-count')).toBe('none')
    expect(t('import-exec-gross')).toMatch(/\$0\.00 → \+?\$55\.00/)
    expect(t('import-exec-provenance')).toMatch(/4 source fingerprint, one export so far/)
    expect(t('import-exec-provenance')).toMatch(/not broker-verified/)
    expect(t('import-exec-destination')).toMatch(/Saved as reconstructed trades .* in Eval A\. Not sent to the Journal\./)
    expect(screen.queryByRole('tablist')).toBeNull() // the history is still empty
    expect(within(p).getByTestId('import-exec-save').textContent).toBe('Save these trades')
    expect(within(p).getByTestId('import-exec-cancel').textContent).toBe('Cancel')
    await save()
    await waitFor(() => expect(screen.getByRole('tablist')).toBeTruthy())
    expect(screen.queryByTestId('import-exec-preview')).toBeNull()
    expect(live().textContent).toMatch(/NinjaTrader Grid_Executions\.csv: 7 rows read, 4 new/)
    expect(screen.queryByTestId('held-executions')).toBeNull()
    // acceptance 2026-11-20: executions (single fills) vs matched lots are different units — never a false "conflicting"
    const res = document.getElementById('lab-import-result')
    expect(res).toBeTruthy()
    expect(res.textContent).toMatch(/7 executions read/)
    expect(res.textContent).toMatch(/4 new matched lots/)
    expect(res.querySelector('.lab-import-result__conflict')).toBeNull()
  })

  it('preview -> cancel: nothing saved, the history unchanged, focus back on the form', async () => {
    open()
    await choose(F1, 'day.csv')
    await screen.findByTestId('import-exec-preview')
    fireEvent.click(screen.getByTestId('import-exec-cancel'))
    expect(screen.queryByTestId('import-exec-preview')).toBeNull()
    expect(live().textContent).toMatch(/day\.csv was not saved: preview cancelled\. Your history is unchanged\./)
    expect(screen.queryByRole('tablist')).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(document.getElementById('lab-import-h')))
  })

  it('changing the time zone re-runs the preview against the saved history (held items shown BEFORE saving)', async () => {
    open()
    await choose(F1, 'day.csv')
    await save()
    await waitFor(() => expect(screen.getByRole('tablist')).toBeTruthy())
    fireEvent.click(document.getElementById('lab-importbar-btn'))
    await choose(F1_PLUS, 'day-later.csv')
    await screen.findByTestId('import-exec-preview')
    expect(t('import-exec-added')).toMatch(/^1 \(1 matched lot\)/)
    expect(t('import-exec-saved')).toMatch(/^2 fills · 1 lot/)
    expect(t('import-exec-held-count')).toBe('none')
    expect(t('import-exec-gross')).toMatch(/\+?\$10\.00 → \+?\$20\.00/)
    // the same file read in another zone: q1 / q2 are saved at other times — a conflict, held before anything is saved
    fireEvent.change(screen.getByLabelText('Report time zone'), { target: { value: 'America/Chicago' } })
    await waitFor(() => expect(t('import-exec-zone')).toMatch(/^America\/Chicago/))
    // another zone than this account's earlier NinjaTrader export: the WHOLE file is held until the trader confirms it
    expect(t('import-exec-status')).toMatch(/^Held — day-later\.csv cannot be saved yet: this account's earlier NinjaTrader exports were read as America\/New_York; read this one the same way, or confirm/)
    expect(within(pv()).getByTestId('import-exec-zone-hold').textContent).toMatch(/day\.csv \(America\/New_York\)/)
    expect(within(pv()).getByTestId('import-exec-save').disabled).toBe(true)
    expect(within(pv()).queryByTestId('import-exec-added')).toBeNull()
    fireEvent.click(within(pv()).getByTestId('import-exec-zone-confirm'))
    await waitFor(() => expect(within(pv()).queryByTestId('import-exec-held-count')).toBeTruthy())
    expect(t('import-exec-held-count')).toMatch(/^1 round trip \(2 fills\)/)
    expect(t('import-exec-saved')).toMatch(/^0 fills/)
    expect(within(pv()).getByTestId('import-exec-held').textContent).toMatch(/Conflict: same execution ID, different values.*execution q1 is already saved \(day\.csv, line 2\) with a different time/)
    expect(within(pv()).getByTestId('import-exec-tz').textContent).toMatch(/read as America\/New_York; this one would be read as America\/Chicago/)
    expect(screen.queryByTestId('held-executions')).toBeNull() // nothing held in the history: nothing was saved
    // another account: re-run again — the round trip already saved under Eval A would conflict, never be added twice
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval B' } })
    await waitFor(() => expect(t('import-exec-account')).toBe('Eval B'))
    expect(t('import-exec-added')).toMatch(/^1 \(1 matched lot\)/)
    expect(t('import-exec-held-count')).toBe('none')
    expect(within(pv()).getByTestId('import-exec-conflicts').textContent).toMatch(/already imported under account "Eval A"/)
    expect(within(pv()).queryByTestId('import-exec-tz')).toBeNull()
  })

  it('M1: re-numbered ids read in another zone are held whole; saved only after an explicit, recorded confirmation', async () => {
    open()
    await choose(F1, 'day.csv')
    await save()
    await waitFor(() => expect(screen.getByRole('tablist')).toBeTruthy())
    fireEvent.click(document.getElementById('lab-importbar-btn'))
    fireEvent.change(screen.getByLabelText('Report time zone'), { target: { value: 'America/Chicago' } })
    await choose(F1_RENUMBERED, 'renumbered.csv')
    await screen.findByTestId('import-exec-preview')
    await waitFor(() => expect(t('import-exec-status')).toMatch(/^Held — renumbered\.csv cannot be saved yet/))
    expect(within(pv()).getByTestId('import-exec-save').disabled).toBe(true)
    // back to the earlier zone: no hold (the identity check then deals with the re-numbered fill)
    fireEvent.change(screen.getByLabelText('Report time zone'), { target: { value: 'America/New_York' } })
    await waitFor(() => expect(within(pv()).queryByTestId('import-exec-zone-hold')).toBeNull())
    expect(t('import-exec-held-count')).toMatch(/^1 round trip/)
    // Chicago again: the earlier confirmation (none) is not carried over; confirm, then save
    fireEvent.change(screen.getByLabelText('Report time zone'), { target: { value: 'America/Chicago' } })
    await waitFor(() => expect(within(pv()).getByTestId('import-exec-zone-confirm').checked).toBe(false))
    fireEvent.click(within(pv()).getByTestId('import-exec-zone-confirm'))
    await save()
    await waitFor(() => expect(screen.queryByTestId('import-exec-preview')).toBeNull())
    await waitFor(() => expect(live().textContent).toMatch(/renumbered\.csv: 2 rows read/))
    expect(live().textContent).not.toMatch(/was not imported/)
  })

  it('a duplicate file: "already saved, nothing to add" — no save offered; an overlapping export with nothing new says so too', async () => {
    open()
    await choose(F1, 'day.csv')
    await save()
    await waitFor(() => expect(screen.getByRole('tablist')).toBeTruthy())
    fireEvent.click(document.getElementById('lab-importbar-btn'))
    await choose(F1, 'day (1).csv')
    await screen.findByTestId('import-exec-preview')
    expect(t('import-exec-status')).toMatch(/This file is already saved \(as day\.csv for Eval A\) — nothing to add/)
    expect(screen.queryByTestId('import-exec-save')).toBeNull()
    expect(within(pv()).getByTestId('import-exec-cancel').textContent).toBe('Close')
    fireEvent.click(screen.getByTestId('import-exec-cancel'))
    // the same fills in a differently-written file (a trailing blank line): nothing new
    await choose(F1 + NL, 'day-again.csv')
    await screen.findByTestId('import-exec-preview')
    expect(t('import-exec-status')).toMatch(/Already saved, nothing to add/)
    expect(t('import-exec-added')).toMatch(/^0 \(0 matched lots\)/)
  })

  it('held items are shown before saving, and still in the Held executions panel after saving', async () => {
    open()
    await choose(F1, 'day.csv')
    await save()
    await waitFor(() => expect(screen.getByRole('tablist')).toBeTruthy())
    fireEvent.click(document.getElementById('lab-importbar-btn'))
    await choose(F1_RENUMBERED, 'day-later.csv')
    await screen.findByTestId('import-exec-preview')
    expect(t('import-exec-status')).toMatch(/Saving would add 0 round trips \(0 matched lots\) and hold 1 round trip for your decision/)
    expect(within(pv()).getByTestId('import-exec-held').textContent).toMatch(/Execution ID changed\?.*execution r2 is new, but saved execution q2/)
    expect(screen.queryByTestId('held-executions')).toBeNull()
    await save()
    const held = await screen.findByTestId('held-executions')
    expect(held.textContent).toMatch(/execution r2 is new, but saved execution q2/)
    expect(live().textContent).toMatch(/2 fills held for your decision/)
    await waitFor(() => expect(document.activeElement).toBe(document.getElementById('lab-import-result')))
  })

  it('Tradovate keeps its direct save: no preview', async () => {
    render(<TradeReviewLab defaultOpen />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await choose(SYNTHETIC_CSV, 'Performance.csv')
    await waitFor(() => expect(screen.getByRole('tablist')).toBeTruthy())
    expect(screen.queryByTestId('import-exec-preview')).toBeNull()
  })
})

describe('saving from the preview = the direct save', () => {
  const PROBLEMS = { errors: [], warnings: [], fileName: '', kind: '' }
  async function run(state, text, name) {
    const dispatch = vi.fn()
    render(<ImportForm lab={deriveLab(state)} state={state} notices={[]} problems={PROBLEMS} dispatch={dispatch} />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    pick('ninjatrader-executions-v1')
    fireEvent.change(fileInput(), { target: { files: [fileOf(text, name)] } })
    await screen.findByTestId('import-exec-preview')
    expect(dispatch.mock.calls.some(([a]) => a.type === 'import')).toBe(false) // nothing saved by the preview
    await save()
    await waitFor(() => expect(dispatch.mock.calls.some(([a]) => a.type === 'import')).toBe(true))
    return dispatch.mock.calls.map(([a]) => a).find((a) => a.type === 'import')
  }
  for (const [label, before, text] of [
    ['an empty history', () => emptyState(), NT_E],
    ['a history the file partly repeats and partly contradicts (held)', () => {
      const meta = { importId: sha256Hex(F1), fileName: 'day.csv', accountLabel: 'Eval A', timeZone: 'America/New_York' }
      return addImport(emptyState(), ninjatraderExecutions.parse(F1, meta), meta).state
    }, F1_RENUMBERED],
  ]) {
    it(`${label}: the action and the resulting history equal the direct save's, and the preview's dry run`, async () => {
      const state = before()
      const snapshot = JSON.stringify(state)
      const meta = { importId: sha256Hex(text), fileName: 'f.csv', accountLabel: 'Eval A', timeZone: 'America/New_York' }
      const direct = planImport(state, ninjatraderExecutions, text, meta)
      expect(direct.kind).toBe('ready')
      const action = await run(state, text, 'f.csv')
      expect(action).toEqual({ type: 'import', parsed: direct.parsed, meta })
      const viaPreview = addImport(state, action.parsed, action.meta)
      const viaDirect = addImport(state, direct.parsed, meta)
      expect(viaPreview).toEqual(viaDirect)
      expect(previewExecutionImport(state, direct.parsed, meta).next).toEqual(viaDirect.state)
      expect(JSON.stringify(state)).toBe(snapshot) // the preview never mutated the history
    })
  }
})
