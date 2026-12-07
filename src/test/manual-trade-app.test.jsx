// MANUAL TRADE ENTRY in the real App: More → Journal → Add a trade saves through the Journal writer, the live list shows
// the trade, Insights → Performance counts it, and an edit is saved over the version it opened on. Firestore is an
// in-memory double with a live subscription; the account API is import-off. SYNTHETIC data only.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import { goJournal, goInsights } from './nav.js'

const live = { docs: [], sink: null, adds: [], updates: [] }
const push = () => live.sink && live.sink(live.docs.map((d) => ({ ...d })))
vi.mock('../journal/firestore.js', async () => {
  const { manualFingerprint } = await import('../journal/manualTrade.js')
  return {
    subscribeJournal: (uid, onData) => { live.sink = onData; onData([...live.docs]); return () => { live.sink = null } },
    logTrade: async () => {}, recordOutcome: async () => {}, deleteEntry: async (uid, id) => { live.docs = live.docs.filter((d) => d.id !== id); push() },
    importRoundTrip: async () => {}, addCsvTrips: async () => [],
    addManualTrade: async (uid, data) => { live.adds.push({ uid, data }); live.docs = [{ id: `m${live.adds.length}`, ...data }, ...live.docs]; push() },
    updateManualTrade: async (uid, id, data, expected) => {
      live.updates.push({ uid, id, data, expected })
      const cur = live.docs.find((d) => d.id === id)
      if (manualFingerprint(cur) !== expected) throw Object.assign(new Error('stale'), { code: 'stale-manual', latest: cur })
      live.docs = live.docs.map((d) => (d.id === id ? { ...d, ...data } : d)); push()
    },
  }
})
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
  fetchAccountFills: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
}))

const { default: App } = await import('../App.jsx')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }
afterEach(() => { cleanup(); live.docs = []; live.adds = []; live.updates = [] })
vi.setConfig({ testTimeout: 30000 })

const tab = (name) => screen.getAllByRole('tab').find((t) => new RegExp(`^\\W*${name}`).test(t.textContent.trim()))
const journalPanel = () => document.querySelector('.journal-panel')
const form = () => within(journalPanel()).getByRole('form', { name: /Add a trade|Edit this trade/ })
const type = (root, label, value) => fireEvent.change(within(root).getByLabelText(label), { target: { value } })

describe('manual trade entry (App)', () => {
  it('add → listed in the Journal → counted in Performance → edited', async () => {
    Element.prototype.scrollIntoView = vi.fn()
    render(<App auth={auth} />)
    goJournal('entries')
    fireEvent.click(within(journalPanel()).getByRole('button', { name: '+ Add a trade' }))
    const f = form()
    fireEvent.change(within(f).getByLabelText('Instrument'), { target: { value: 'ES' } })
    fireEvent.click(within(f).getByLabelText('Short'))
    fireEvent.click(within(f).getByLabelText('Yes'))
    type(f, 'Contracts', '1')
    type(f, 'Entry date (ET)', '2026-10-15')
    type(f, 'Entry time (ET)', '09:45')
    type(f, 'Exit time (ET)', '10:05')
    type(f, 'Average entry price', '6030')
    type(f, 'Average exit price', '6024')
    type(f, 'Initial stop price', '6034')
    type(f, 'Fees ($, total)', '4.20')
    type(f, 'Setup', 'failed auction')
    fireEvent.click(within(f).getByRole('button', { name: 'Save trade' }))
    await waitFor(() => expect(live.adds).toHaveLength(1))
    expect(live.adds[0]).toMatchObject({ uid: 'u1', data: { source: 'manual-entry', instrument: 'ES', direction: 'short', tradeDate: '2026-10-15', setupTag: 'failed auction', outcome: { resultR: 1.5, pnl: 295.8, pnlBasis: 'net' } } })
    // the live subscription lists it
    const row = await within(journalPanel()).findByRole('button', { name: /Manual trade.*Short 1 × ES/ })
    expect(row.textContent).toMatch(/\+\$295\.80 net · 1\.5R/)
    expect(within(journalPanel()).getByTestId('journal-totals').textContent).toMatch(/\+\$295\.80 over 1/)

    // Insights → Performance counts it (building: 1 of 20)
    fireEvent.click(tab('Insights'))
    const pf = document.querySelector('.pf-panel')
    expect(pf.textContent).toMatch(/1 trade with an outcome/)
    expect(pf.textContent).toMatch(/Building — 1 of 20/)
    expect(pf.textContent).toMatch(/\+\$295\.80/)

    // edit it from its row
    fireEvent.click(tab('Journal'))
    fireEvent.click(within(journalPanel()).getByRole('button', { name: /Manual trade.*Short 1 × ES/ }))
    const ef = within(journalPanel()).getByRole('form', { name: 'Edit this trade' })
    type(ef, 'Average exit price', '6022')
    fireEvent.click(within(ef).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(live.updates).toHaveLength(1))
    expect(live.updates[0]).toMatchObject({ uid: 'u1', id: 'm1', data: { outcome: { resultR: 2, pnl: 395.8 } } })
    await within(journalPanel()).findByText(/\+\$395\.80 net · 2R/)
  })
})
