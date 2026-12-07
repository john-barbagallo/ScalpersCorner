// SC-002 — one tab leads per browser and hands over (leadership.js), with a Web Locks stand-in. useCloudSync.prodtest.jsx
// covers the hook; a real browser covers the real locks (tools/cloud-emulator/journey).
import { describe, it, expect } from 'vitest'
import { leadership } from './leadership.js'

function fakeLocks() {
  const held = new Set(), queue = []
  const next = (name) => { held.delete(name); const i = queue.findIndex((q) => q.name === name); if (i >= 0) queue.splice(i, 1)[0].go() }
  const grant = async (name, cb) => { held.add(name); try { return await cb({ name }) } finally { next(name) } }
  return {
    held, queue,
    async request(name, opts, cb) {
      await null
      if (!held.has(name)) return grant(name, cb)
      if (opts.ifAvailable) return cb(null)
      return new Promise((resolve, reject) => {
        const q = { name, go: () => grant(name, cb).then(resolve, reject) }
        queue.push(q)
        opts.signal.addEventListener('abort', () => { const i = queue.indexOf(q); if (i >= 0) { queue.splice(i, 1); reject(new DOMException('aborted', 'AbortError')) } })
      })
    },
  }
}
const tick = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)) }
const tab = (locks, log, id) => leadership({ locks, name: 'n', lead: () => log.push(`${id} leads`), follow: () => log.push(`${id} follows`) })

describe('leadership', () => {
  it('one leads, the next follows and takes over when the first leaves', async () => {
    const locks = fakeLocks(), log = []
    const a = tab(locks, log, 'a'); await tick()
    tab(locks, log, 'b'); await tick()
    expect(log).toEqual(['a leads', 'b follows'])
    a(); await tick()
    expect(log).toEqual(['a leads', 'b follows', 'b leads'])
  })
  it('hands over only after the running round ended', async () => {
    const locks = fakeLocks(), log = []
    const a = tab(locks, log, 'a'); await tick()
    tab(locks, log, 'b'); await tick()
    let end
    a(new Promise((r) => { end = r })); await tick()
    expect(log).not.toContain('b leads')
    end(); await tick()
    expect(log).toContain('b leads')
  })
  it('a round that never ends does not keep the lead for ever', async () => {
    const locks = fakeLocks(), log = []
    const a = leadership({ locks, name: 'n', lead: () => {}, follow: () => {}, waitMs: 20 }); await tick()
    tab(locks, log, 'b'); await tick()
    a(new Promise(() => {})); await new Promise((r) => setTimeout(r, 60)); await tick()
    expect(log).toContain('b leads')
  })
  it('a follower that leaves waits for nothing; one that leaves before its answer holds nothing', async () => {
    const locks = fakeLocks(), log = []
    const a = tab(locks, log, 'a'); await tick()
    const b = tab(locks, log, 'b'); await tick()
    b(); await tick(); expect(locks.queue).toHaveLength(0)
    a(); await tick(); expect(locks.held.size).toBe(0)
    const c = tab(locks, log, 'c'); c(); await tick()
    expect(locks.held.size).toBe(0); expect(log).not.toContain('c leads')
  })
  it('no locks in this browser, or locks that fail: it runs (the device-copy check protects)', async () => {
    const log = []
    tab(null, log, 'a'); tab({ request: async () => { throw new Error('denied') } }, log, 'b'); await tick()
    expect(log).toEqual(['a leads', 'b leads'])
  })
})
