// ERASE — stale-tab protection. No React, no console.
//
// Each tab records the erase epoch it started under (the tombstone, local.js). The tab LOCKS — the cockpit shows only
// the lock screen, so nothing it still holds in memory can be saved, synced or logged — when:
//   • another tab announces an erase (BroadcastChannel tcrl-<scope>-erase), or
//   • a re-check of the tombstone (on focus / becoming visible / before every cloud write) finds an epoch other than
//     the one this tab started under, or an erase still 'erasing' — this covers a tab that was asleep or discarded
//     and missed the broadcast.
// A tab that STARTS while an erase is unfinished ('erasing') is locked too, and offered "resume".
// Cross-device (SERVER reset, docs/cockpit2/SERVER_RESET_ARCHITECTURE.md §7): users/{uid}/meta/reset holds the reset
// GENERATION. The tab reads it when it starts and before every cloud write:
//   • it writes under that generation (writeGen.js; firestore.rules refuse any other)
//   • a generation ABOVE the one this tab started under, or a reset still running / failed, LOCKS the tab
//     ('reset-elsewhere' / 'reset-running') — it holds pre-reset data in memory
//   • a generation above this DEVICE's acknowledgement (local.js reset-ack) means this browser's Lab copies predate
//     the reset: if it holds none, the ack is recorded silently; otherwise the tab locks ('device-predates-reset') and
//     offers to clear this device — and the Journal sync (device data -> cloud) is refused until it is cleared.
// An unreadable meta/reset (offline) leaves the generation unknown: writes carry none, which the rules accept only
// while no reset ever happened.
//
// state: { phase: 'starting'|'clear'|'locked', reason: null|'erased-elsewhere'|'erased-here'|'unfinished'|'unreadable'|
//          'reset-elsewhere'|'reset-running'|'device-predates-reset', eraseId, deviceStale: boolean,
//          receipt: the latest finished erase's content-free receipt | null, resetGeneration: the cloud generation | null }

import { readTombstone, readResetAck, writeResetAck, inventoryLocal } from './local.js'
import { openEraseChannel } from './run.js'
import { setWriteGen } from './writeGen.js'

export class ErasedError extends Error {
  constructor(reason) {
    super(reason === 'unreadable' ? 'this browser’s storage could not be checked for an erase — reload this tab before sending Lab trades to the Journal' : reason === 'device-predates-reset' ? 'this device’s Lab copies predate a reset of your trading data — clear them first' : 'trading data was erased — reload this tab')
    this.code = 'erased'; this.reason = reason
  }
}

export function createEraseWatch({ idb, scope, channel, cloud = null } = {}) {
  let base = undefined // the eraseId this tab started under (null = none)
  let closed = false
  let ownErase = null // an erase THIS tab is running (it locks itself, but as 'erased-here')
  const noDeviceStorage = !idb || typeof idb.open !== 'function'
  let lastReadFailed = false
  let state = { phase: 'starting', reason: null, eraseId: null, deviceStale: false, receipt: null, resetGeneration: null, resetCutoffAt: null, resetSealAt: null, resetState: null, resetRequestId: null, resetUnknown: false }
  const listeners = new Set()
  const set = (p) => { state = { ...state, ...p }; for (const fn of listeners) fn(state) }
  const lock = (reason, eraseId = state.eraseId) => { if (state.phase !== 'locked' || state.reason !== reason) set({ phase: 'locked', reason, eraseId }) }
  let ch = null

  async function check() {
    if (closed) return state
    if (noDeviceStorage) { if (state.phase === 'starting') set({ phase: 'clear' }); lastReadFailed = false; return state } // no IndexedDB at all: nothing on this device to protect
    const t = await readTombstone(idb, scope)
    if (closed) return state
    lastReadFailed = Boolean(t.failed)
    if (t.failed) {
      // FAIL CLOSED (security review M2): an unreadable tombstone never becomes this tab's baseline — the first epoch
      // read later counts as an erase made elsewhere — and assertWritable() refuses while it cannot be read
      if (base === undefined) { base = null; if (state.phase === 'starting') set({ phase: 'clear' }) }
      return state
    }
    const id = t.none ? null : t.eraseId
    // the content-free receipt of the latest erase (null while it is still running) — what the lock screen reports
    const receipt = !t.none && t.phase === 'done' ? t.receipt || null : null
    if (receipt !== state.receipt) set({ receipt })
    if (base === undefined) {
      base = id
      if (!t.none && t.phase === 'erasing') lock('unfinished', id)
      else set({ phase: 'clear', eraseId: id })
      return state
    }
    if (ownErase && id === ownErase) { lock('erased-here', id); return state }
    if (id !== base || (!t.none && t.phase === 'erasing')) lock(id === base && t.phase === 'erasing' ? 'unfinished' : 'erased-elsewhere', id)
    return state
  }

  let baseGen = undefined // the reset generation this tab started under
  const startedAtMs = Date.now()
  async function checkCloud() {
    if (!cloud || closed) return state
    const m = await cloud.readMeta()
    if (closed || !m || m.unavailable) { if (baseGen === undefined) setWriteGen(null); if (!state.resetUnknown) set({ resetUnknown: true }); return state }
    if (state.resetUnknown) set({ resetUnknown: false })
    // H1: what a lock screen needs to FINISH a sealing reset from any tab (state + the server's own request id)
    const rState = m.none ? 'none' : m.state, rId = m.none ? null : m.requestId || null
    if (rState !== state.resetState || rId !== state.resetRequestId) set({ resetState: rState, resetRequestId: rId })
    const g = m.none ? 0 : m.generation
    const settled = m.none || m.state === 'done'
    // the latest reset's start (F-M1: that trade date's counts must be self-reported) — content-free, a time only
    const cutAt = m.none ? null : m.cutoffAt || null
    if (cutAt !== state.resetCutoffAt) set({ resetCutoffAt: cutAt })
    const sealAt = m.none ? null : m.sealAt || null // the reset's fill boundary (item 7)
    if (sealAt !== state.resetSealAt) set({ resetSealAt: sealAt })
    if (baseGen === undefined) {
      // first readable answer. If it reports a reset that STARTED after this tab did (the first read failed — offline —
      // and the reset ran meanwhile), this tab's memory predates it: never adopt it as the baseline
      const cut = m.cutoffAt ? Date.parse(m.cutoffAt) : NaN
      if (g > 0 && cut > startedAtMs && !ownErase) { baseGen = -1; setWriteGen(null); lock(settled ? 'reset-elsewhere' : 'reset-running', state.eraseId); return state }
      baseGen = g
      setWriteGen(settled ? g : null)
      if (!settled && !ownErase) { lock('reset-running', state.eraseId); return state }
    } else if (!ownErase && (g !== baseGen || !settled)) {
      // this tab predates a reset (or one is running): it holds old data in memory
      setWriteGen(null)
      lock(settled ? 'reset-elsewhere' : 'reset-running', state.eraseId)
      return state
    }
    if (g > 0 && settled && !ownErase && !noDeviceStorage) {
      const ack = await readResetAck(idb, scope)
      if (closed) return state
      const ackGen = ack.generation ?? 0
      if (!ack.failed && ackGen < g) {
        // nothing of this sign-in on this device: nothing can come back from here — record it silently
        const inv = await inventoryLocal(idb, scope)
        if (closed) return state
        const empty = inv.histories && inv.histories.count === 0
        if (empty && (await writeResetAck(idb, scope, g))) { set({ deviceStale: false, resetGeneration: g }); return state }
        set({ deviceStale: true, resetGeneration: g })
        lock('device-predates-reset', state.eraseId)
      } else if (!ack.failed) set({ deviceStale: false, resetGeneration: g })
    }
    return state
  }

  function start() {
    ch = channel === undefined ? openEraseChannel(scope) : channel
    if (ch) ch.onmessage = (ev) => {
      const m = ev && ev.data
      if (closed || !m || m.type !== 'erase' || typeof m.eraseId !== 'string') return
      if (m.phase === 'erasing') set({ receipt: null }) // a NEW erase is running: never show the previous one's receipt
      lock(ownErase === m.eraseId ? 'erased-here' : 'erased-elsewhere', m.eraseId)
      if (m.phase === 'done') check() // picks up the receipt for the lock screen
    }
    return check().then(() => checkCloud())
  }

  // Before any cloud write from this tab. Throws ErasedError when the tab is (or now becomes) locked.
  async function assertWritable({ fromDevice = false } = {}) {
    await check()
    if (state.phase !== 'locked') await checkCloud()
    if (state.phase === 'locked') throw new ErasedError(state.reason)
    // cannot tell whether an erase happened: no DEVICE data goes to the cloud (the Journal sync). New input typed now
    // (log trade, outcomes, shadow calls) is not a restoration and stays allowed — a browser whose storage is blocked
    // must not lose those (security re-review M2b)
    if (lastReadFailed && fromDevice) throw new ErasedError('unreadable')
    if (fromDevice && state.deviceStale) throw new ErasedError('device-predates-reset') // S-L5: the same reason the lock uses
  }

  return {
    start, check, checkCloud, assertWritable,
    // this tab is about to run an erase with this id: lock as 'erased-here' (the result stays on screen)
    beginOwn(eraseId) { ownErase = eraseId; lock('erased-here', eraseId) },
    // a device-only erase made here (for the cloud generation) clears the "device predates" refusal
    clearDeviceStale() { set({ deviceStale: false }) },
    get state() { return state },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    // the generation is MODULE state: forget it when this watch ends (sign-out / account switch), or the next account's App
    // would stamp the previous account's generation until its own meta/reset read lands (final review LOW-1). Unknown is
    // the documented fail-safe: nothing stamped, accepted only while no reset ever happened for that account.
    close() { closed = true; setWriteGen(null); listeners.clear(); try { if (ch && channel === undefined) { ch.onmessage = null; ch.close() } } catch { /* closed */ } },
  }
}
