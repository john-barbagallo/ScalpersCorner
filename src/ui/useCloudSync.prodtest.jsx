// SC-R1.7 — REQUIRED acceptance for audit SC-002: which tab syncs. A Web Locks stand-in with the browser's order (a lock is
// free only after its holder's promise settles, a step later; a grant arrives a step after the request). Tests marked
// "SC-R2" FAIL until SC-R2 and are kept failing, not skipped (tools/release/suites.mjs).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'

const made = vi.hoisted(() => [])
vi.mock('../cloudHistory/syncer.js', () => ({
  createCloudSync: (o) => {
    const s = { o, running: false, start: () => { s.running = true }, stop: () => { s.running = false }, subscribe: (fn) => { s.emit = fn; return () => {} }, syncNow: vi.fn(), pause: vi.fn(), turnOff: vi.fn() }
    made.push(s)
    return s
  },
}))
vi.mock('../cloudHistory/firestoreStore.js', () => ({ firestoreStore: () => ({}) }))
vi.mock('../cloudHistory/cache.js', () => ({ idbKV: () => ({}) }))
const { useCloudSync } = await import('./useCloudSync.js')
const { writeLink, linkKey } = await import('../cloudHistory/linkStore.js')
const { CloudSyncChip } = await import('./CloudSyncHost.jsx')

function fakeLocks() {
  const held = new Map(), queue = []
  const tick = () => new Promise((r) => setTimeout(r, 0))
  const grant = async (name, cb) => { held.set(name, true); try { return await cb({ name }) } finally { await tick(); held.delete(name); const i = queue.findIndex((q) => q.name === name); if (i >= 0) { const q = queue.splice(i, 1)[0]; q.go() } } }
  return {
    held,
    async request(name, opts, cb) {
      await tick()
      if (opts && opts.signal && opts.signal.aborted) throw new DOMException('aborted', 'AbortError')
      if (!held.has(name)) return grant(name, cb)
      if (opts && opts.ifAvailable) return cb(null)
      return new Promise((resolve, reject) => {
        const q = { name, go: () => grant(name, cb).then(resolve, reject) }
        queue.push(q)
        if (opts && opts.signal) opts.signal.addEventListener('abort', () => { const i = queue.indexOf(q); if (i >= 0) { queue.splice(i, 1); reject(new DOMException('aborted', 'AbortError')) } })
      })
    },
  }
}
const SCOPE = 'u-synthetic', LOCAL = 'hist-1'
const link = writeLink({ historyId: 'th-' + 'a'.repeat(32), base: { revision: 1, importOrder: [], importIds: [], records: {} } })
const get = (k) => (k === linkKey(SCOPE, LOCAL) ? link : null)
const set = () => true
const onB = () => {}
const boundary = { flat: {}, other: {} }
let locks
function Tab({ name, evalId = null, seen }) {
  const s = useCloudSync({ enabled: true, uid: 'u', db: TAB_DB, scope: SCOPE, localId: LOCAL, evalId, boundary, onBoundaries: onB, get, set })
  seen[name] = s.status
  return <CloudSyncChip sync={s} onOpen={() => {}} />
}
const TAB_DB = {}
const settle = async () => { await act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 2)) }) }
const leaders = () => made.filter((s) => s.running)
beforeEach(() => { made.length = 0; locks = fakeLocks(); Object.defineProperty(navigator, 'locks', { value: locks, configurable: true }); vi.stubGlobal('indexedDB', {}) })
afterEach(() => { cleanup(); delete navigator.locks; vi.unstubAllGlobals() })

describe('which tab syncs', () => {
  it('one tab leads', async () => {
    render(<Tab name="a" seen={{}} />)
    await settle()
    expect(leaders()).toHaveLength(1)
    expect(locks.held.size).toBe(1)
  })
  it('a second tab follows and only one runs', async () => {
    const seen = {}
    render(<><Tab name="a" seen={seen} /><Tab name="b" seen={seen} /></>)
    await settle()
    expect(leaders()).toHaveLength(1)
    expect(seen.b).toMatchObject({ phase: 'follower' })
  })
  it('SC-R2: the evaluation arriving after load leaves the only tab leading', async () => {
    const seen = {}
    const { rerender } = render(<Tab name="a" seen={seen} />)
    await settle()
    rerender(<Tab name="a" evalId="ev-1" seen={seen} />)
    await settle()
    expect(seen.a && seen.a.phase).not.toBe('follower')
    expect(leaders()).toHaveLength(1)
  })
  it('SC-R2: closing the leading tab hands over to the other one', async () => {
    const seen = {}
    const a = render(<Tab name="a" seen={seen} />)
    await settle()
    render(<Tab name="b" seen={seen} />)
    await settle()
    a.unmount()
    await settle()
    expect(leaders()).toHaveLength(1)
  })
  it('SC-R2: a tab closed before its lock is granted holds no lock', async () => {
    const a = render(<Tab name="a" seen={{}} />)
    a.unmount()
    await settle()
    expect(locks.held.size).toBe(0)
  })
  it('SC-R2: a follower never reads "Synced" (it has not synced anything)', async () => {
    const seen = {}
    render(<Tab name="a" seen={seen} />)
    await settle()
    const b = render(<Tab name="b" seen={seen} />)
    await settle()
    expect(b.container.querySelector("[data-testid=ch-chip]").textContent).not.toMatch(/Synced$/)
  })
})
