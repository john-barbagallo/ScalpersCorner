// V2.3 — the SAVE journey a NinjaTrader Executions export WILL take once a real export validates it, proven now with the
// save gate opened IN THIS FILE ONLY (vi.mock of the registry's canSave). Real Lab, real store, real device copy
// (fake-indexeddb), reload, identical re-import. Production keeps the gate closed (v23-import-ui.test.jsx). SYNTHETIC.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { StrictMode } from 'react'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import fs from 'node:fs'
import path from 'node:path'
import TradeReviewLab from './TradeReviewLab.jsx'
import { createAutosave } from '../../review/autosave.js'

vi.mock('../../import/registry.js', async (orig) => {
  const m = await orig()
  return { ...m, canSave: (a) => Boolean(a) && (a.status === 'validated' || a.id === 'ninjatrader-executions-v1') }
})

const NT_E = fs.readFileSync(path.resolve('src/import/fixtures/ninjatrader-executions.synthetic.csv'), 'utf8')
let fetchSpy
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = false
  fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden in the Lab')))
  vi.stubGlobal('fetch', fetchSpy)
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => { cleanup(); expect(fetchSpy).not.toHaveBeenCalled(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
vi.setConfig({ testTimeout: 30000 })

const live = () => document.querySelector('.lab-live')
const chip = () => document.querySelector('.lab-save').textContent
const fileInput = () => document.querySelector('#lab-import input[type="file"]')
let chanN = 0
const profile = () => { const idb = new IDBFactory(); const name = 'v23-save-' + (++chanN); return () => createAutosave({ idb, dbName: 'tcrl-preview', channel: new BroadcastChannel(name), commit: 'test' }) }
async function mount(mk) {
  const r = render(<StrictMode><TradeReviewLab defaultOpen createPersistence={mk} /></StrictMode>)
  await waitFor(() => expect(document.querySelector('.lab-booting')).toBeNull(), { timeout: 10000 })
  return r
}
async function choose(text, name) {
  const before = live().textContent
  fireEvent.change(fileInput(), { target: { files: [new File([text], name, { type: 'text/csv' })] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
}
// NinjaTrader Executions are previewed first: "Save these trades" saves them
async function save() {
  const b = await screen.findByTestId('import-exec-save')
  await waitFor(() => expect(b.disabled).toBe(false))
  fireEvent.click(b)
}

describe('NinjaTrader Executions saved (gate opened in this test): Review, device copy, reload, re-import', () => {
  it('imports, reconciles, shows its gross and provenance, survives a reload, and an identical re-import changes nothing', async () => {
    const mk = profile()
    const first = await mount(mk)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Synthetic 50K' } })
    fireEvent.change(screen.getByLabelText('Platform and export'), { target: { value: 'ninjatrader-executions-v1' } })
    expect(screen.getByText('Select NinjaTrader — Executions CSV')).toBeTruthy()
    await choose(NT_E, 'NinjaTrader Grid_Executions.csv')
    await save()
    await waitFor(() => expect(screen.getByRole('tablist')).toBeTruthy())
    expect(screen.queryByTestId('import-preview')).toBeNull()
    await waitFor(() => expect(document.body.textContent).toMatch(/\+?\$55\.00/))
    expect(document.body.textContent).toMatch(/executions report that states no P&L/) // reconciliation names it
    expect(document.body.textContent).not.toMatch(/not reconciled/)
    await waitFor(() => expect(chip()).toMatch(/^Saved on this device/), { timeout: 10000 })
    first.unmount()

    // reload: the history comes back from the device copy (archive v2, re-read from the verbatim file)
    await mount(mk)
    await waitFor(() => expect(screen.getByRole('tablist')).toBeTruthy(), { timeout: 10000 })
    await waitFor(() => expect(document.body.textContent).toMatch(/\+?\$55\.00/))
    const files = document.body.textContent
    expect(files).toMatch(/NinjaTrader Grid_Executions\.csv \(NinjaTrader\)/)
    expect(files).toMatch(/not stated by this report/)

    // the same file again: nothing new (the importer is behind "Import CSV" once a history exists)
    fireEvent.click(document.getElementById('lab-importbar-btn'))
    await choose(NT_E, 'NinjaTrader Grid_Executions.csv')
    // previewed: already saved, nothing to add — and nothing to save
    await waitFor(() => expect(screen.getByTestId('import-exec-status').textContent).toMatch(/already saved .* nothing to add/))
    expect(screen.queryByTestId('import-exec-save')).toBeNull()
  })
})
