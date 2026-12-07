// SC-R2 acceptance, bounded check assigned to the P3 integration (the reviewer, 2026-12-03): one device CLEARS an export-boundary answer
// while another device CHANGES it. Both sides changed it, so it is a conflict, and the cleared answer must stay cleared on the
// device that cleared it until the owner chooses. Leaving the conflict out of what is taken must not let the "add where this
// device has no answer" rule put the other device's answer back. SYNTHETIC only.
import { describe, it, expect } from 'vitest'
import { memoryStore } from './memoryStore.js'
import { pull } from './sync.js'
import { enableSync } from './session.js'
import { checkKeysOf } from './syncer.js'
import { clean, ARCHIVE_ID } from '../test/fixtures/cloudHistory.js'
import { UID, SCOPE, LOCAL, NONE, now, device, phoneOn } from '../test/fixtures/cloudDevice.js'

const KEY = checkKeysOf(clean())[0]
const answer = (c) => ({ flat: {}, other: c ? { [KEY]: { coverage: c } } : {} })
const answered = (d) => (d.b.other[KEY] || {}).coverage || null
const cloudAnswer = async (s) => { const x = (await pull(s, UID, ARCHIVE_ID)).extras.find((y) => y.value && y.value.checkKey === KEY); return x && x.value.other ? x.value.other.coverage : null }
async function pair() {
  const s = memoryStore(), pc = device('pc', s); pc.b = answer('no')
  const r = await enableSync({ store: s, uid: UID, historyId: ARCHIVE_ID, state: clean(), baseline: {}, boundary: { ...pc.b, keys: checkKeysOf(clean()) }, resetMeta: NONE, device: 'pc', now, sleep: async () => {}, scope: SCOPE, localId: LOCAL, get: pc.get, set: pc.set, localSha: await pc.save(clean()) })
  expect(r.ok).toBe(true)
  const ph = await phoneOn(s); expect(answered(ph)).toBe('no')
  return { s, pc, ph }
}

describe('an export-boundary answer cleared on one device and changed on another', () => {
  it('cleared here, changed on the phone: a conflict; the cleared answer stays cleared here, round after round, until the owner chooses', async () => {
    const { s, pc, ph } = await pair()
    ph.b = answer('unsure'); await ph.sync().syncNow()
    expect(await cloudAnswer(s)).toBe('unsure')
    pc.b = answer(null)
    const sy = pc.sync(); await sy.syncNow()
    expect(sy.state.phase).toBe('conflicts')
    expect(answered(pc)).toBeNull() // not put back by the add-where-absent rule
    await sy.syncNow(); await sy.syncNow()
    expect(sy.state.phase).toBe('conflicts'); expect(answered(pc)).toBeNull(); expect(await cloudAnswer(s)).toBe('unsure')
  })
  it('the owner keeps this device’s (cleared): the cloud is cleared too, and the phone takes the clearing', async () => {
    const { s, pc, ph } = await pair()
    ph.b = answer('unsure'); await ph.sync().syncNow()
    pc.b = answer(null)
    const sy = pc.sync(); await sy.syncNow()
    await sy.resolve(sy.state.conflicts[0].id, 'mine'); await sy.syncNow()
    expect(sy.state).toMatchObject({ phase: 'idle', conflicts: [] }); expect(answered(pc)).toBeNull(); expect(await cloudAnswer(s)).toBeNull()
    await ph.sync().syncNow(); expect(answered(ph)).toBeNull()
  })
  it('the owner keeps the other device’s: the phone’s answer is taken here', async () => {
    const { s, pc, ph } = await pair()
    ph.b = answer('unsure'); await ph.sync().syncNow()
    pc.b = answer(null)
    const sy = pc.sync(); await sy.syncNow()
    await sy.resolve(sy.state.conflicts[0].id, 'theirs'); await sy.syncNow()
    expect(sy.state).toMatchObject({ phase: 'idle', conflicts: [] }); expect(answered(pc)).toBe('unsure'); expect(await cloudAnswer(s)).toBe('unsure')
  })
  it('cleared on the phone first, changed here: a conflict; the phone stays cleared and this device keeps its answer', async () => {
    const { s, pc, ph } = await pair()
    ph.b = answer(null); const sp = ph.sync(); await sp.syncNow()
    expect(await cloudAnswer(s)).toBeNull()
    pc.b = answer('unsure')
    const sy = pc.sync(); await sy.syncNow()
    expect(sy.state.phase).toBe('conflicts'); expect(answered(pc)).toBe('unsure'); expect(await cloudAnswer(s)).toBeNull()
    await sp.syncNow(); expect(answered(ph)).toBeNull()
  })
})
