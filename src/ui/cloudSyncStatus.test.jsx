// SC-R2 — what the trader is told about cloud sync, and what a "Check" belongs to (audit SC-013, SC-038). SYNTHETIC only.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react'

const made = vi.hoisted(() => [])
vi.mock('../cloudHistory/syncer.js', async (orig) => ({
  ...(await orig()),
  createCloudSync: (o) => { const s = { o, start: () => { s.running = true }, stop: () => { s.running = false }, subscribe: (fn) => { s.emit = fn; return () => {} }, recheck: vi.fn(), changed: vi.fn(), turnOff: vi.fn() }; made.push(s); return s },
}))
vi.mock('../cloudHistory/firestoreStore.js', () => ({ firestoreStore: () => ({}) }))
const { useCloudSync } = await import('./useCloudSync.js')
const { CloudSyncChip, syncLabel } = await import('./CloudSyncHost.jsx')
const { default: CloudHistoryPanel } = await import('./CloudHistoryPanel.jsx')
const { memoryStore } = await import('../cloudHistory/memoryStore.js')
const { writeLink, linkKey, outboxKey, OUTBOX_CHARS } = await import('../cloudHistory/linkStore.js')
const { prepareArchive } = await import('../review/archive.js')
const { sha256Hex } = await import('../review/sha256.js')
const { rich, ARCHIVE_ID } = await import('../test/fixtures/cloudHistory.js')
const { note, NONE } = await import('../test/fixtures/cloudDevice.js')

const SCOPE = 'u-synthetic', LOCAL = 'h-primary'
const link = writeLink({ historyId: ARCHIVE_ID, base: { revision: 1, importOrder: [], importIds: [], records: {} } })
const mem = () => { const m = new Map(); return { m, get: (k) => m.get(k) ?? null, set: (k, v) => { if (v == null) m.delete(k); else m.set(k, v); return true } } }
beforeEach(() => { made.length = 0; vi.stubGlobal('indexedDB', {}); Object.defineProperty(navigator, 'locks', { value: { request: async (n, o, cb) => cb({ name: n }) }, configurable: true }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete navigator.locks })

describe('the state shown', () => {
  it('"Synced" only with the time of a verified round, and only while nothing waits', () => {
    const at = '2026-11-25T15:04:00.000Z'
    expect(syncLabel({ phase: 'idle', lastSyncAt: at })).toMatch(/^Synced \d{1,2}:\d{2}/)
    expect(syncLabel({ phase: 'idle', lastSyncAt: at, pendingLocal: true })).toBe('Sending soon')
    expect(syncLabel({ phase: 'idle', lastSyncAt: at, pendingCloud: true })).toBe('Receiving')
    for (const st of [null, { phase: 'idle' }, ...['starting', 'syncing', 'conflicts', 'offline', 'paused', 'paused-cap', 'follower', 'stopped', 'error', 'off'].map((phase) => ({ phase, lastSyncAt: at }))]) expect(syncLabel(st)).not.toMatch(/Synced/)
  })
  it('the panel: the last verified time stays visible, the word "Synced" does not', () => {
    const sync = (status) => ({ link: { historyId: ARCHIVE_ID }, status, syncNow() {}, resolve() {}, pause() {}, turnOff() {} })
    const props = { uid: 'u', scope: SCOPE, manager: {}, activeId: LOCAL, boundary: { flat: {}, other: {} }, get: () => null, set: () => true, createStore: () => memoryStore() }
    const { rerender } = render(<CloudHistoryPanel {...props} sync={sync({ phase: 'idle', lastSyncAt: '2026-11-25T15:04:00.000Z' })} />)
    expect(screen.getByTestId('ch-sync-status').textContent).toMatch(/Cloud sync: Synced · /)
    for (const st of [{ phase: 'offline' }, { phase: 'follower' }, { phase: 'error' }, { phase: 'idle', pendingLocal: true }]) {
      rerender(<CloudHistoryPanel {...props} sync={sync({ lastSyncAt: '2026-11-25T15:04:00.000Z', ...st })} />)
      expect(screen.getByTestId('ch-sync-status').textContent).not.toMatch(/Synced/)
      expect(screen.getByTestId('ch-sync-status').textContent).toMatch(/last synced/)
    }
  })
})

describe('a conflict', () => {
  it('says what changed and both values in dollars, with both choices', () => {
    const c = { id: 'external.dayFeesCents~2026-03-03', kind: 'external.dayFeesCents', key: '2026-03-03', mine: '333', theirs: '444' }
    const sync = { link: { historyId: ARCHIVE_ID }, status: { phase: 'conflicts', conflicts: [c] }, syncNow() {}, resolve() {}, pause() {}, turnOff() {} }
    render(<CloudHistoryPanel uid="u" scope={SCOPE} manager={{}} activeId={LOCAL} boundary={{ flat: {}, other: {} }} get={() => null} set={() => true} createStore={() => memoryStore()} sync={sync} />)
    const t = screen.getByTestId('ch-sync-conflicts').textContent
    expect(t).toMatch(/Fees for 2026-03-03/); expect(t).toContain('This device: $3.33'); expect(t).toContain('Other device: $4.44')
    expect(screen.getByTestId('ch-keep-mine')).toBeTruthy(); expect(screen.getByTestId('ch-keep-theirs')).toBeTruthy()
  })
})

describe('the hook', () => {
  let api
  function Tab({ storage, evalId = null, b = B }) {
    api = useCloudSync({ enabled: true, uid: 'u', db: DB, scope: SCOPE, localId: LOCAL, evalId, boundary: b, onBoundaries: () => {}, get: storage.get, set: storage.set })
    return <CloudSyncChip sync={api} onOpen={() => {}} />
  }
  const DB = {}, B = { flat: {}, other: {} }
  const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)) })
  const file = (n) => { const text = 'x'.repeat(n); return { text, meta: { importId: sha256Hex(text), fileName: 'big.csv' } } }
  it('a file the outbox cannot keep is said, and the notice goes when one is kept', async () => {
    const storage = mem(); storage.m.set(linkKey(SCOPE, LOCAL), link)
    render(<Tab storage={storage} />); await settle()
    act(() => api.onFileRead(file(OUTBOX_CHARS + 1)))
    expect(api.outboxProblem).toMatch(/big\.csv.*no room/)
    act(() => api.onFileRead(file(10)))
    expect(api.outboxProblem).toBeNull(); expect(storage.m.has(outboxKey(SCOPE, LOCAL))).toBe(true)
  })
  it('a refused storage write of the outbox is said too', async () => {
    const storage = mem(); storage.m.set(linkKey(SCOPE, LOCAL), link); storage.set = (k) => k !== outboxKey(SCOPE, LOCAL)
    render(<Tab storage={storage} />); await settle()
    act(() => api.onFileRead(file(10)))
    expect(api.outboxProblem).toMatch(/no room/)
  })
  it('sync turned off in another tab stops this one; turned on there starts it', async () => {
    const storage = mem(); storage.m.set(linkKey(SCOPE, LOCAL), link)
    render(<Tab storage={storage} />); await settle()
    expect(made).toHaveLength(1); expect(made[0].running).toBe(true)
    const tell = async () => { act(() => { window.dispatchEvent(new StorageEvent('storage', { key: linkKey(SCOPE, LOCAL) })) }); await settle() }
    storage.m.delete(linkKey(SCOPE, LOCAL)); await tell()
    expect(made[0].running).toBe(false); expect(api.link).toBeNull(); expect(screen.queryByTestId('ch-chip')).toBeNull()
    storage.m.set(linkKey(SCOPE, LOCAL), link); await tell()
    expect(made).toHaveLength(2); expect(made[1].running).toBe(true)
  })
  it('an export-boundary answer given here asks for a send', async () => {
    const storage = mem(); storage.m.set(linkKey(SCOPE, LOCAL), link)
    const { rerender } = render(<Tab storage={storage} />); await settle()
    made[0].changed.mockClear()
    rerender(<Tab storage={storage} b={{ flat: {}, other: { 'flat-v1|k': { coverage: 'no' } } }} />); await settle()
    expect(made[0].changed).toHaveBeenCalledTimes(1)
  })
  it('another evaluation: the same sync looks again, and reads the evaluation chosen now', async () => {
    const storage = mem(); storage.m.set(linkKey(SCOPE, LOCAL), link)
    const { rerender } = render(<Tab storage={storage} />); await settle()
    rerender(<Tab storage={storage} evalId="ev-2" />); await settle()
    expect(made).toHaveLength(1); expect(made[0].recheck).toHaveBeenCalled(); expect(made[0].o.evalId()).toBe('ev-2')
  })
})

describe('a Check belongs to the history it was made for (SC-013)', () => {
  const text = (state, archiveId = ARCHIVE_ID) => JSON.stringify(prepareArchive(state, { archiveId, revision: 4, savedAt: '2026-11-24T12:00:00.000Z', commit: 'test' }, {}).archive)
  function setup() {
    const store = memoryStore(), storage = mem()
    const hist = { 'h-primary': text(rich()), 'h-other': text(rich(), 'th-' + 'e'.repeat(32)) }
    const manager = { exportBackup: async (id) => ({ ok: true, text: hist[id], name: 'x.json' }) }
    const el = (activeId) => <CloudHistoryPanel uid="u" scope={SCOPE} manager={manager} activeId={activeId} boundary={{ flat: {}, other: {} }} onBoundaries={() => {}} onOpen={() => {}} get={storage.get} set={storage.set} device="computer" createStore={() => store} readMeta={async () => NONE} sync={{ link: null, status: null, linked: () => {} }} />
    const r = render(el('h-primary'))
    return { store, storage, hist, show: (id) => r.rerender(el(id)) }
  }
  const check = async () => { fireEvent.click(screen.getByTestId('ch-prepare')); await screen.findByTestId('ch-plan'); fireEvent.click(screen.getByTestId('ch-consent')) }
  it('another history chosen after the check: the plan and the consent are gone', async () => {
    const x = setup(); await check()
    x.show('h-other')
    await waitFor(() => expect(screen.queryByTestId('ch-plan')).toBeNull())
    expect(x.storage.m.has(linkKey(SCOPE, 'h-other'))).toBe(false)
  })
  it('an import after the check: refused, nothing sent, no link', async () => {
    const x = setup(); await check()
    x.hist['h-primary'] = text(note(rich(), 'changed after the check'))
    fireEvent.click(screen.getByTestId('ch-run'))
    await waitFor(() => expect(screen.getByTestId('ch-out').textContent).toMatch(/changed since it was checked/))
    expect(await x.store.getHead('u', ARCHIVE_ID)).toBeNull(); expect(x.storage.m.has(linkKey(SCOPE, 'h-primary'))).toBe(false)
  })
  it('unchanged: linked', async () => {
    const x = setup(); await check()
    fireEvent.click(screen.getByTestId('ch-run'))
    await waitFor(() => expect(screen.getByTestId('ch-out').textContent).toMatch(/Cloud sync is on/))
    expect(x.storage.m.has(linkKey(SCOPE, 'h-primary'))).toBe(true)
  })
})
