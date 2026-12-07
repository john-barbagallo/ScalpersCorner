// V2.2.1 NAVIGATION: owner-only Members and an Evaluation workspaces shortcut in the account menu, and an "On this page"
// row in Accounts & backup. Both reach the EXISTING panels by heading id: the tab opens, the heading is scrolled under the
// sticky header and takes focus. Same in-memory cloud doubles as v22-workspace-app.test.jsx. SYNTHETIC data only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'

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

const openMenu = () => { const b = document.getElementById('app-menu-btn'); if (b.getAttribute('aria-expanded') !== 'true') fireEvent.click(b); return within(document.getElementById('app-menu')) }
const menuNames = () => openMenu().getAllByRole('button').map((b) => b.textContent.trim())
const focused = () => document.activeElement && document.activeElement.id
const tools = (names) => names.slice(0, 4).map((n) => n.replace(/\d+.*$/, '').trim())

describe('V2.2.1: Members and Evaluation workspaces shortcuts', () => {
  it('owner: the menu keeps every tool and adds Members and Evaluation workspaces right under Accounts & backup', async () => {
    render(<App auth={auth(true)} />)
    await waitFor(() => expect(openMenu().queryByRole('button', { name: /^Evaluation workspaces/ })).not.toBeNull())
    const names = menuNames()
    const i = names.findIndex((n) => n.startsWith('Accounts & backup'))
    expect(tools(names)).toEqual(['My Playbook', 'Research Library', 'Market reads', 'Accounts & backup'])
    expect(names[i + 1]).toBe('Members (in Accounts & backup)')
    expect(names[i + 2]).toBe('Evaluation workspaces (in Accounts & backup)')
    expect(names).toContain('Sign out')
    // keyboard + screen reader: real buttons whose names say where they lead
    const m = openMenu().getByRole('button', { name: 'Members (in Accounts & backup)' })
    expect(m.tagName).toBe('BUTTON')
    expect(m.getAttribute('type')).toBe('button')
  })

  it('owner: Members opens Accounts & backup, brings the Members heading into view and focuses it; the menu closes', async () => {
    render(<App auth={auth(true)} />)
    await waitFor(() => expect(openMenu().queryByRole('button', { name: /^Members/ })).not.toBeNull())
    fireEvent.click(openMenu().getByRole('button', { name: /^Members/ }))
    await waitFor(() => expect(focused()).toBe('mm-title'))
    expect(document.getElementById('app-menu')).toBeNull()
    expect(document.getElementById('app-menu-btn').getAttribute('aria-expanded')).toBe('false')
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: 'start' }))
    expect(screen.getByTestId('member-management')).toBeTruthy()
    expect(document.getElementById('mm-title').getAttribute('tabindex')).toBe('-1')
  })

  it('owner: Evaluation workspaces opens the same tab and focuses the existing workspace heading (no second panel)', async () => {
    render(<App auth={auth(true)} />)
    await waitFor(() => expect(openMenu().queryByRole('button', { name: /^Evaluation workspaces/ })).not.toBeNull())
    fireEvent.click(openMenu().getByRole('button', { name: /^Evaluation workspaces/ }))
    await waitFor(() => expect(focused()).toBe('ws-h'))
    expect(document.querySelectorAll('#ws-h')).toHaveLength(1)
    expect(document.querySelectorAll('[data-testid="member-management"]')).toHaveLength(1)
  })

  it('owner: the page says where things live, and "On this page" jumps to each panel heading', async () => {
    render(<App auth={auth(true)} />)
    await waitFor(() => expect(openMenu().queryByRole('button', { name: /^Accounts & backup/ })).not.toBeNull())
    fireEvent.click(openMenu().getByRole('button', { name: /^Accounts & backup/ }))
    expect(document.body.textContent).toMatch(/under Accounts & backup, your backups, members, evaluation workspaces and account histories/)
    const nav = await screen.findByRole('navigation', { name: 'On this page' })
    expect(within(nav).getAllByRole('button').map((b) => b.textContent)).toEqual(['Backups', 'Members', 'Evaluation workspaces', 'Account histories'])
    for (const [label, id] of [['Members', 'mm-title'], ['Evaluation workspaces', 'ws-h'], ['Account histories', 'acct-h'], ['Backups', 'bk-where-h']]) {
      fireEvent.click(within(nav).getByRole('button', { name: label }))
      await waitFor(() => expect(focused()).toBe(id))
    }
  })

  it('not the owner: no Members shortcut, no Members link, no Members panel; workspaces still reachable', async () => {
    render(<App auth={auth(false)} />)
    await waitFor(() => expect(openMenu().queryByRole('button', { name: /^Evaluation workspaces/ })).not.toBeNull())
    expect(openMenu().queryByRole('button', { name: /^Members/ })).toBeNull()
    fireEvent.click(openMenu().getByRole('button', { name: /^Accounts & backup/ }))
    const nav = await screen.findByRole('navigation', { name: 'On this page' })
    expect(within(nav).getAllByRole('button').map((b) => b.textContent)).toEqual(['Backups', 'Evaluation workspaces', 'Account histories'])
    expect(screen.queryByTestId('member-management')).toBeNull()
    expect(document.getElementById('mm-title')).toBeNull()
    expect(document.body.textContent).not.toMatch(/your backups, members,/)
  })

  it('no signed-in account: neither shortcut; the tools are unchanged', async () => {
    render(<App />)
    const names = menuNames()
    expect(names.some((n) => /^Members/.test(n))).toBe(false)
    expect(names.some((n) => /^Evaluation workspaces/.test(n))).toBe(false)
    expect(tools(names)).toEqual(['My Playbook', 'Research Library', 'Market reads', 'Accounts & backup'])
  })

  it('Escape closes the menu and returns focus to the menu button (unchanged)', async () => {
    render(<App auth={auth(true)} />)
    await waitFor(() => expect(openMenu().queryByRole('button', { name: /^Members/ })).not.toBeNull())
    fireEvent.keyDown(openMenu().getByRole('button', { name: /^Members/ }), { key: 'Escape' })
    expect(document.getElementById('app-menu')).toBeNull()
    expect(focused()).toBe('app-menu-btn')
  })
})
