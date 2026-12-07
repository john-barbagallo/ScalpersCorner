// V2.2 EVALUATION WORKSPACES in the App: the cloud evaluation list decides which records every view shows; an archived
// evaluation and the unassigned records are read-only; a device not linked yet keeps the Lab closed; setup from legacy
// mode writes the list and links this device without touching a record. The cloud store is an in-memory double with
// the same contract (workspace/cloudStore.js); IndexedDB is fake-indexeddb. SYNTHETIC data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { goTool, go as goNav } from './nav.js'
import { validateManualTrade, computeManualTrade, manualTradeDoc, emptyManualForm } from '../journal/manualTrade.js'

const E1 = 'e-1111111111111111', E2 = 'e-2222222222222222'
const cloud = vi.hoisted(() => ({ reg: null, regL: new Set(), assigns: [], aL: new Set(), journal: [], writes: [], assigned: [] }))
vi.mock('../workspace/cloudStore.js', async () => {
  const ev = await import('../workspace/evaluations.js')
  const emitReg = () => { for (const f of cloud.regL) f(cloud.reg ? { kind: 'ok', registry: ev.validateCloudRegistry(cloud.reg).registry } : { kind: 'none' }) }
  return {
    subscribeCloudRegistry: (uid, onData) => { cloud.regL.add(onData); onData(cloud.reg ? { kind: 'ok', registry: ev.validateCloudRegistry(cloud.reg).registry } : { kind: 'none' }); return () => cloud.regL.delete(onData) },
    subscribeAssignments: (uid, onData) => { cloud.aL.add(onData); onData(cloud.assigns); return () => cloud.aL.delete(onData) },
    writeCloudRegistry: async (uid, next, expected) => {
      const cur = cloud.reg ? cloud.reg.revision : 0
      if (cur !== expected) throw Object.assign(new Error('conflict'), { code: 'workspace-conflict' })
      cloud.reg = ev.registryDoc(next)
      cloud.writes.push(next.revision)
      setTimeout(emitReg, 0)
      return { revision: next.revision }
    },
    assignRecord: async (uid, a) => {
      cloud.assigned.push(a)
      cloud.assigns = [...cloud.assigns.filter((x) => x.id !== `${a.collection}~${a.docId}`), { id: `${a.collection}~${a.docId}`, ...a }]
      setTimeout(() => { for (const f of cloud.aL) f(cloud.assigns) }, 0)
      return { status: 'created' }
    },
  }
})
vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData(cloud.journal); return () => {} },
  logTrade: async () => {}, recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {}, addManualTrade: async () => {}, updateManualTrade: async () => {},
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: false, reason: 'http-500' }),
  fetchAccountFills: async () => ({ connected: false, reason: 'http-500' }),
}))
const { default: App } = await import('../App.jsx')

vi.setConfig({ testTimeout: 60000 })
const auth = (owner = true) => ({ user: { uid: 'synthetic-owner', email: 'o@test', getIdToken: async () => 't' }, projectId: 'test', signOut: () => {}, owner })
// a manual Journal trade the JournalPanel shows with its notes
// each fixture trade has its own gross (+$10, +$20, ...) so the Journal list shows which ones are there
const GROSS = { 'note-one': 2, 'note-two': 4, 'in-eval-one': 6, 'in-eval-two': 8, 'legacy-unassigned': 10, 'legacy-a': 12, 'legacy-b': 14 }
function manual(id, notes, extra = {}) {
  const v = validateManualTrade(emptyManualForm({ instrument: 'MES', direction: 'long', qty: '1', entryDate: '2026-10-05', entryTime: '10:00', exitDate: '2026-10-05', exitTime: '10:05', entryAvg: '5000', exitAvg: String(5000 + GROSS[notes]), ruleAdherence: true, notes }), { now: Date.parse('2026-11-07T00:00:00Z') })
  if (!v.value) throw new Error('fixture invalid: ' + JSON.stringify(v.errors))
  return { id, ...JSON.parse(JSON.stringify(manualTradeDoc(computeManualTrade(v.value)))), ...extra }
}
const REG = {
  schema: 1, revision: 2, activeId: E2,
  evaluations: {
    [E1]: { label: 'Eval One', type: 'tpt-eval', status: 'archived', createdAt: '2026-10-01T00:00:00.000Z', archivedAt: '2026-11-01T00:00:00.000Z', origin: 'setup' },
    [E2]: { label: 'Eval Two', type: 'tpt-eval', status: 'active', createdAt: '2026-11-01T00:00:00.000Z', archivedAt: null, origin: 'fresh' },
  },
}

let logs
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = false
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('no network in tests'))))
  vi.stubGlobal('indexedDB', new IDBFactory())
  window.localStorage.clear()
  Object.assign(cloud, { reg: null, regL: new Set(), assigns: [], aL: new Set(), journal: [], writes: [], assigned: [] })
  logs = ['log', 'info', 'warn', 'error', 'debug'].map((k) => vi.spyOn(console, k))
})
afterEach(() => {
  cleanup()
  for (const l of logs) expect(l).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const journalText = () => document.getElementById('view-panel-journal').textContent
const wsPanel = () => screen.getByRole('region', { name: 'Evaluation workspaces' }) || document.querySelector('.ws-panel')

describe('V2.2: the cloud evaluation list decides what every view shows', () => {
  it('legacy mode (no list): every Journal entry, no chip, no bar — exactly V2.1', async () => {
    cloud.journal = [manual('m1', 'note-one'), manual('m2', 'note-two')]
    render(<App auth={auth()} />)
    goNav('Journal')
    await waitFor(() => expect(journalText()).toMatch(/\+\$10\.00 gross/))
    expect(journalText()).toMatch(/\+\$20\.00 gross/)
    expect(screen.queryByTestId('ws-chip')).toBeNull()
    expect(screen.queryByTestId('ws-bar')).toBeNull()
  })

  it('workspace mode: an unlinked device keeps the Lab closed; once linked, the current evaluation shows only its records; the unassigned ones are read-only and separate', async () => {
    cloud.reg = REG
    cloud.journal = [manual('a', 'in-eval-one', { evalId: E1 }), manual('b', 'in-eval-two', { evalId: E2 }), manual('c', 'legacy-unassigned')]
    render(<App auth={auth()} />)
    await waitFor(() => expect(screen.getByTestId('ws-bar').textContent).toMatch(/not linked to an evaluation/))
    goNav('Trade Review Lab')
    await waitFor(() => expect(screen.getByTestId('ws-lab-guard')).toBeTruthy())
    // nothing from the cloud is shown with an unlinked history
    goNav('Journal')
    await waitFor(() => expect(journalText()).not.toMatch(/\+\$30\.00 gross|\+\$40\.00 gross|\+\$50\.00 gross/))
    // link this device's current history to the current evaluation (the only choice offered for a current history)
    goTool('Accounts & backup')
    const link = await waitFor(() => screen.getByTestId('ws-link'))
    const sel = within(link).getByLabelText(/current on this device/)
    expect([...sel.options].map((o) => o.textContent)).toEqual(['Not linked', 'Eval Two (current)'])
    fireEvent.change(sel, { target: { value: E2 } })
    fireEvent.click(within(link).getByRole('button', { name: 'Link' }))
    await waitFor(() => expect(screen.getByTestId('ws-chip').textContent).toMatch(/Eval Two.*Current/))
    expect(screen.queryByTestId('ws-bar')).toBeNull()
    goNav('Journal')
    await waitFor(() => expect(journalText()).toMatch(/\+\$40\.00 gross/))
    expect(journalText()).not.toMatch(/\+\$30\.00 gross|\+\$50\.00 gross/)
    // the unassigned records: their own read-only view, with the way back
    goTool('Accounts & backup')
    const un = await waitFor(() => screen.getByTestId('ws-unassigned'))
    expect(un.textContent).toMatch(/1 Journal entry/)
    fireEvent.click(within(un).getByRole('button', { name: 'Look at them' }))
    await waitFor(() => expect(screen.getByTestId('ws-bar').textContent).toMatch(/Unassigned historical records/))
    expect(screen.getByTestId('ws-chip').textContent).toMatch(/Unassigned/)
    goNav('Journal')
    await waitFor(() => expect(journalText()).toMatch(/\+\$50\.00 gross/))
    expect(journalText()).not.toMatch(/\+\$40\.00 gross|\+\$30\.00 gross/)
    fireEvent.click(within(screen.getByTestId('ws-bar')).getByRole('button', { name: 'Back to current evaluation' }))
    await waitFor(() => expect(journalText()).toMatch(/\+\$40\.00 gross/))
    // assign it explicitly to the archived evaluation: it leaves the unassigned records and joins nothing current
    goTool('Accounts & backup')
    const un2 = await waitFor(() => screen.getByTestId('ws-unassigned'))
    fireEvent.click(within(un2).getByText('Assign records to an evaluation…'))
    fireEvent.click(within(un2).getByRole('checkbox'))
    fireEvent.change(within(un2).getByLabelText('Assign to'), { target: { value: E1 } })
    fireEvent.click(within(un2).getByRole('button', { name: 'Assign 1 record' }))
    await waitFor(() => expect(cloud.assigned).toEqual([{ collection: 'journal', docId: 'c', evalId: E1, basis: 'owner', evidence: 'owner-assigned' }]))
    await waitFor(() => expect(screen.getByTestId('ws-unassigned').textContent).toMatch(/0 Journal entries/))
    goNav('Journal')
    expect(journalText()).not.toMatch(/\+\$50\.00 gross/)
  })

  it('setup from legacy mode: names the unnamed history, shows balanced totals, writes the list once and links this device', async () => {
    cloud.journal = [manual('m1', 'legacy-a'), manual('m2', 'legacy-b')]
    render(<App auth={auth()} />)
    goTool('Accounts & backup')
    const p = await waitFor(() => screen.getByTestId('ws-legacy'))
    await waitFor(() => expect(within(p).getByRole('button', { name: 'Set up evaluation workspaces…' }).disabled).toBe(false))
    fireEvent.click(within(p).getByRole('button', { name: 'Set up evaluation workspaces…' }))
    const setup = await waitFor(() => screen.getByTestId('ws-setup'))
    fireEvent.change(within(setup).getByLabelText('Name for this evaluation'), { target: { value: 'My first eval' } })
    fireEvent.change(within(setup).getByLabelText('Type'), { target: { value: 'tpt-eval' } })
    await waitFor(() => expect(screen.getByTestId('ws-preview').textContent).toMatch(/0 Journal entries matched.*2 records will be unassigned/))
    expect(screen.getByTestId('ws-totals').textContent).toMatch(/Every entry is counted once/)
    fireEvent.click(within(setup).getByRole('button', { name: 'Set up — nothing is deleted' }))
    await waitFor(() => expect(screen.getByTestId('ws-chip').textContent).toMatch(/My first eval.*Current/))
    expect(cloud.writes).toEqual([1])
    expect(Object.values(cloud.reg.evaluations).map((e) => e.label)).toEqual(['My first eval'])
    // the legacy manual entries are unassigned (no evidence): the new workspace starts clean
    goNav('Journal')
    await waitFor(() => expect(journalText()).not.toMatch(/\+\$60\.00 gross|\+\$70\.00 gross/))
  })

  it('an archived evaluation\'s bar says read-only and offers the way back; the Journal shows only its records', async () => {
    cloud.reg = REG
    cloud.journal = [manual('a', 'in-eval-one', { evalId: E1 }), manual('b', 'in-eval-two', { evalId: E2 })]
    // this device: link h-primary to the CURRENT evaluation, then restore nothing — archived view via the unassigned path is
    // covered above; here the link points the device's only history at the archived evaluation (device behind)
    render(<App auth={auth()} />)
    goTool('Accounts & backup')
    const link = await waitFor(() => screen.getByTestId('ws-link'))
    fireEvent.change(within(link).getByLabelText(/current on this device/), { target: { value: E2 } })
    fireEvent.click(within(link).getByRole('button', { name: 'Link' }))
    await waitFor(() => expect(screen.getByTestId('ws-chip').textContent).toMatch(/Eval Two/))
    // another device starts fresh: the list moves on; this device is now behind and its Lab stays closed
    const ev = await import('../workspace/evaluations.js')
    const next = ev.planStartFresh(ev.validateCloudRegistry(cloud.reg).registry, { label: 'Eval Three', type: 'tpt-eval' })
    cloud.reg = ev.registryDoc(next.registry)
    for (const f of cloud.regL) f({ kind: 'ok', registry: next.registry })
    await waitFor(() => expect(screen.getByTestId('ws-bar').textContent).toMatch(/“Eval Three” was started on another device/))
    goNav('Journal')
    await waitFor(() => expect(journalText()).toMatch(/\+\$40\.00 gross/))
    goNav('Trade Review Lab')
    await waitFor(() => expect(screen.getByTestId('ws-lab-guard').textContent).toMatch(/started on another device/))
    // bring the device up to date: the previous history is archived here, a new one is linked to Eval Three
    fireEvent.click(within(screen.getByTestId('ws-bar')).getByRole('button', { name: 'Bring this device up to date' }))
    await waitFor(() => expect(screen.getByTestId('ws-chip').textContent).toMatch(/Eval Three.*Current/))
    goNav('Journal')
    await waitFor(() => expect(journalText()).not.toMatch(/\+\$40\.00 gross|\+\$30\.00 gross/))
    // look back at Eval Two (its history on this device is now archived, linked to the archived evaluation)
    goTool('Accounts & backup')
    const row = await waitFor(() => screen.getAllByTestId('ws-eval').find((li) => /Eval Two/.test(li.textContent)))
    fireEvent.click(within(row).getByRole('button', { name: 'Look back' }))
    await waitFor(() => expect(screen.getByTestId('ws-bar').textContent).toMatch(/Looking back at an archived evaluation: “Eval Two”/))
    expect(screen.getByTestId('ws-chip').textContent).toMatch(/Eval Two.*Archived/)
    goNav('Journal')
    await waitFor(() => expect(journalText()).toMatch(/\+\$40\.00 gross/))
    expect(journalText()).not.toMatch(/\+\$30\.00 gross/)
    fireEvent.click(within(screen.getByTestId('ws-bar')).getByRole('button', { name: 'Back to current evaluation' }))
    await waitFor(() => expect(screen.getByTestId('ws-chip').textContent).toMatch(/Eval Three.*Current/))
  })

  it('a member (not the owner) with an empty account starts with one evaluation automatically; the owner never does', async () => {
    render(<App auth={auth(false)} />)
    await waitFor(() => expect(cloud.writes).toEqual([1]))
    await waitFor(() => expect(screen.getByTestId('ws-chip').textContent).toMatch(/My evaluation.*Current/))
    cleanup()
    Object.assign(cloud, { reg: null, writes: [] })
    vi.stubGlobal('indexedDB', new IDBFactory())
    render(<App auth={auth(true)} />)
    await new Promise((r) => setTimeout(r, 1500))
    expect(cloud.writes).toEqual([])
  })
})
