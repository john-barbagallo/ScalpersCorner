// ERASE — the orchestrator. No React, no console. One run, in this order (design: ERASE_ALL_TRADING_DATA_DESIGN.md §5,
// cloud part replaced by the SERVER reset — SERVER_RESET_ARCHITECTURE.md §4):
//   1 inventory       count every targeted store (content-free) — what the trader was shown is re-read here; for 'all'
//                     the cloud counts + the reset generation come from the server preview
//   2 server reset    ('all' only) POST resetTradingData { phrase, requestId, expected: { generation, counts } }. The
//                     SERVER deletes users/{uid}/{fills,journal,shadow} (Admin SDK), tombstones the fills, advances the
//                     generation and verifies every store empty. A refusal (wrong phrase, stale preview, counts grew,
//                     sign-in too old, already running) deletes NOTHING and locks nothing. No answer -> 'unknown': the
//                     tabs lock and Resume retries the SAME requestId (idempotent / resumable on the server)
//   3 tombstone       write { phase: 'erasing' } for this scope and tell every tab (they lock at once). If it cannot be
//                     written, nothing on this device is deleted
//   4 device delete   this device's Lab histories (local.js)
//   5 verify          re-count every device store (and re-read the server counts); only 0 is 'verified-empty'
//   6 receipt         content-free (catalog.buildReceipt, incl. the generation); tombstone -> 'done'; tabs told again;
//                     the device records that it is clear for this generation (reset-ack)
// The browser never deletes a cloud record in bulk. Idempotent and resumable: a run interrupted anywhere leaves the
// tombstone at 'erasing' (every tab stays locked) and a second run with the same eraseId (= server requestId)
// continues on both sides.

import { targetedStores, storeOutcome, buildReceipt, newEraseId, CONFIRM_PHRASE } from './catalog.js'
import { inventoryLocal, eraseLocal, readTombstone, writeTombstone, eraseChannelName, writeResetAck } from './local.js'
import { CLOUD_KEYS } from './resetClient.js'
import { eraseDeviceEntries } from '../session/entryStore.js'

export function openEraseChannel(scope) {
  const n = eraseChannelName(scope)
  try { return n && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(n) : null } catch { return null }
}
const post = (ch, msg) => { try { if (ch) ch.postMessage(msg) } catch { /* no other tabs */ } }
// the cloud stores this build targets, and whether the server's preview targets are exactly those (order-insensitive)
export const cloudTargets = (keys) => keys.filter((k) => CLOUD_KEYS.includes(k))
export function sameTargets(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return false
  const x = [...new Set(a)].sort(), y = [...new Set(b)].sort()
  return x.length === a.length && x.length === y.length && x.every((k, i) => k === y[i])
}

// -> { 'lab-histories': {count, ...}, 'lab-legacy': {...}, journal: {count}, shadow: {count}, fills: {count},
//      reset: { generation, state, requestId } }   (cloud entries + reset only for mode 'all')
export async function inventory({ idb, scope, cloud = null, mode = 'all' }) {
  const loc = await inventoryLocal(idb, scope)
  const out = { 'lab-histories': loc.histories, 'lab-legacy': loc.legacy }
  if (mode === 'all') {
    const c = cloud ? await cloud.inventory() : null
    for (const k of CLOUD_KEYS) out[k] = c && c[k] ? c[k] : { count: null }
    out.reset = c && c.reset ? c.reset : { generation: null, state: null, requestId: null, error: 'unreachable' }
  }
  return out
}

// options: mode 'all'|'device', includeLegacy, expected ({ storeKey: count | {count, fingerprint}, reset: {generation} }
//          the trader was shown), idb, scope, cloud (resetClient | null), now, commit, eraseId (resume),
//          ackGeneration (device mode: the cloud generation this device is clearing for),
//          confirmFlat (the owner stated no position is open — sent to the server, F-M2),
//          attestSeal (the SEPARATE seal-time statement, broker unavailable — fin M2b),
//          channel (BroadcastChannel-like | null; default the scope's), timeoutMs, onProgress(stage, detail),
//          onLocked(eraseId) (awaited right after the tombstone is written, before any device delete),
//          _interruptAfter (test hook: 'tombstone'|'local' throws there, simulating a closed tab / crash)
// -> { ok: true, receipt } | { ok: false, stage, reason, inventory?, eraseId? }
export async function runErase(opts) {
  const { mode = 'all', includeLegacy = false, idb, scope, cloud = null, now = () => new Date(), commit = 'unknown', timeoutMs, onProgress, _interruptAfter } = opts
  const progress = (stage, detail) => { try { if (onProgress) onProgress(stage, detail) } catch { /* UI only */ } }
  const interrupt = (at) => { if (_interruptAfter === at) throw Object.assign(new Error('interrupted (test)'), { interrupted: true }) }
  if (!idb || !scope) return { ok: false, stage: 'start', reason: 'storage-unavailable' }
  if (mode === 'all' && !cloud) return { ok: false, stage: 'start', reason: 'not-signed-in' }
  const keys = targetedStores(mode, { includeLegacy })
  const prior = await readTombstone(idb, scope)
  if (prior.failed) return { ok: false, stage: 'start', reason: 'storage-unavailable' }
  const ownChannel = opts.channel === undefined
  const ch = ownChannel ? openEraseChannel(scope) : opts.channel
  let deleting = false // whether any delete may have started (an early failure deleted nothing)
  let eraseId = opts.eraseId || (prior.phase === 'erasing' ? prior.eraseId : null)
  try {
    // 1 inventory
    progress('inventory')
    const before = await inventory({ idb, scope, cloud, mode })
    const shown = (k) => { const e = opts.expected && opts.expected[k]; return e != null && typeof e === 'object' ? e : { count: e ?? null } }
    if (opts.expected) {
      // the trader confirmed what they were SHOWN: if a targeted store now holds more than that (another tab or device
      // added records), a device store changed at all, or the reset generation moved, nothing is deleted and the new
      // inventory is shown again. Fewer is fine (already gone).
      const counted = (k) => before[k] && before[k].count != null
      const grew = keys.filter((k) => counted(k) && shown(k).count != null &&
        (before[k].count > shown(k).count || (shown(k).fingerprint && before[k].fingerprint !== shown(k).fingerprint)))
      const uncounted = keys.filter((k) => counted(k) && shown(k).count == null && before[k].count > 0) // shown as "could not count"
      const exp = opts.expected.reset
      const genMoved = mode === 'all' && exp && exp.generation != null && before.reset.generation !== exp.generation
      // a moved generation = a reset made elsewhere since the preview ('stale-preview'), distinct from grown counts
      if (grew.length || uncounted.length || genMoved) return { ok: false, stage: 'inventory', reason: genMoved ? 'stale-preview' : grew.length ? 'changed' : 'uncounted', inventory: before }
    }

    // 2 the SERVER reset ('all'). Nothing on this device is touched before the server has answered.
    let server = null
    if (mode === 'all') {
      if (before.reset.generation == null) return { ok: false, stage: 'server', reason: before.reset.error === 'reauth-required' ? 'reauth-required' : 'server-unreachable', inventory: before }
      // the Shadow Ledger switch cross-check (security N1): the server's targets must be exactly what this build shows
      if (!sameTargets(before.reset.targets, cloudTargets(keys))) return { ok: false, stage: 'inventory', reason: 'targets-mismatch', inventory: before }
      // an unfinished server reset is resumed with ITS request id (the server allows that; a live one answers 409)
      // H1: a SEALING reset is resumed the same way (its request id answers 202, then the seal is attempted)
      if (!eraseId && ['running', 'failed', 'sealing'].includes(before.reset.state) && before.reset.requestId) eraseId = before.reset.requestId
      if (!eraseId) eraseId = newEraseId()
      const counts = Object.fromEntries(CLOUD_KEYS.map((k) => [k, shown(k).count != null ? shown(k).count : (before[k].count ?? 0)]))
      const exp = opts.expected && opts.expected.reset
      const generation = exp && exp.generation != null ? exp.generation : before.reset.generation
      progress('server')
      // §25 backup-first, no bypass: the owner's verified backup (saved, read back, hashed) goes with the request; the
      // server refuses without one and compares its counts with what exists now
      // (finishing a SEALING reset deletes nothing — the server answers it idempotently and needs no backup)
      const backup = opts.backup
      const okBackup = Boolean(backup && backup.verified === true && typeof backup.sha256 === 'string' && typeof backup.fingerprint === 'string' && backup.counts)
      if (!okBackup && before.reset.state !== 'sealing') return { ok: false, stage: 'server', reason: 'backup-required', inventory: before }
      // ruling I: a fresh position read by the already-credentialed accountSnapshot (the reset relies on it) — never
      // while broker import is off (§25: the reset then needs no broker evidence)
      if (!before.reset.importOff && typeof cloud.refreshBroker === 'function') await cloud.refreshBroker()
      server = await cloud.reset({ phrase: CONFIRM_PHRASE, requestId: eraseId, expected: { generation, counts, targets: cloudTargets(keys) }, confirmFlat: opts.confirmFlat === true, backup: okBackup ? { sha256: backup.sha256, fingerprint: backup.fingerprint, counts: backup.counts, verified: true } : null })
      if (server.outcome === 'refused') {
        const again = server.code === 'changed' || server.code === 'stale-preview'
        return { ok: false, stage: again ? 'inventory' : 'server', reason: server.code, inventory: again ? await inventory({ idb, scope, cloud, mode }) : undefined, serverTargets: server.targets || null }
      }
      deleting = true // the server may have deleted (done / sealing / failed / unknown)
      // item 7: deleted + verified -> the identity SEAL ends the reset (the account poll; or, broker unavailable, the
      // owner's attestation — ruling H). Until it is sealed the reset is NOT complete.
      if (server.outcome === 'sealing' || server.outcome === 'done') {
        progress('seal')
        // fin M2b: the seal attestation is its OWN statement (opts.attestSeal), never the reset-time one
        const m = server.outcome === 'sealing' && typeof cloud.seal === 'function' ? await cloud.seal({ requestId: eraseId, attest: opts.attestSeal === true }) : await cloud.readMeta()
        // ruling 3: whether the flat boundary is broker-verified (false = it rests on the owner's statement alone)
        if (m && m.state === 'done') server = { ...server, outcome: 'done', sealMode: m.sealMode || null, positionBasis: m.positionBasis || null, boundaryBasis: m.boundaryBasis || null, boundaryVerified: m.boundaryVerified === true, sealTradeDate: m.sealTradeDate || null, importFromAt: m.importFromAt || server.importFromAt || null, firstBackup: m.firstBackup || null }
        else if (server.outcome === 'sealing') server = { ...server, outcome: 'sealing' }
      }
    }
    if (!eraseId) eraseId = newEraseId()
    const startedAt = prior.phase === 'erasing' && prior.eraseId === eraseId && prior.startedAt ? prior.startedAt : now().toISOString()

    // 3 tombstone: every tab of this device locks before anything here is deleted
    progress('tombstone')
    const t = await writeTombstone(idb, scope, { eraseId, phase: 'erasing', mode, startedAt })
    if (!t) return { ok: false, stage: deleting ? 'interrupted' : 'tombstone', reason: 'storage-unavailable', eraseId }
    post(ch, { type: 'erase', phase: 'erasing', eraseId })
    // the caller's tab locks only now (a run refused above never locks anything) and is given time to unmount
    if (opts.onLocked) { try { await opts.onLocked(eraseId) } catch { /* UI only */ } }
    // no answer from the server: it may have started. Stay locked ('erasing'); Resume retries the same requestId.
    if (server && server.outcome === 'unknown') return { ok: false, stage: 'interrupted', reason: 'server-unreachable', eraseId }
    interrupt('tombstone')
    deleting = true

    // 4 this device
    progress('device')
    const loc = await eraseLocal(idb, scope, { includeLegacy, timeoutMs })
    // V1.3: this device's Session Check entries and remembered values go with the Lab histories
    try { eraseDeviceEntries(typeof window !== 'undefined' ? window.localStorage : null, scope) } catch { /* storage blocked */ }
    interrupt('local')

    // 5 verify every targeted store (device re-counted; cloud re-read through the server preview, and the server's
    //   own read-back must agree)
    progress('verify')
    const after = await inventory({ idb, scope, cloud, mode })
    const srv = (k) => (server && Array.isArray(server.stores) ? server.stores.find((x) => x && x.key === k) : null)
    const stores = ['lab-histories', 'lab-legacy', 'journal', 'shadow', 'fills'].map((key) => {
      const targeted = keys.includes(key)
      const b = before[key] || { count: null }
      const a = after[key] || { count: null }
      let reason = null
      let deleted = b.count != null && a.count != null ? Math.max(0, b.count - a.count) : 0
      let afterCount = a.count
      let beforeCount = b.count
      let newSinceReset = 0
      if (key === 'lab-histories') reason = loc.histories.blocked ? 'blocked-by-open-tab' : loc.histories.failed ? 'delete-failed' : null
      else if (key === 'lab-legacy' && loc.legacy) reason = loc.legacy.blocked ? 'blocked-by-open-tab' : loc.legacy.failed ? 'delete-failed' : null
      else if (CLOUD_KEYS.includes(key) && mode === 'all' && targeted) {
        const r = srv(key)
        if (r && Number.isSafeInteger(r.before)) beforeCount = r.before
        if (r && Number.isSafeInteger(r.deleted)) deleted = r.deleted
        // only a store the SERVER read back at 0 can be "erased" (per store: a failed run may still have emptied some);
        // a store it did not report (an interrupted run) is never claimed
        if (r && r.after === 0 && server.outcome === 'sealing') {
          reason = 'awaiting-seal' // emptied and verified, but the reset is not sealed: never "erased"
        } else if (!r || r.after !== 0) {
          reason = 'server-incomplete'
          if (r && Number.isSafeInteger(r.after) && (afterCount == null || r.after > afterCount)) afterCount = r.after
        } else if (server.outcome === 'done' && afterCount != null && afterCount > 0) {
          // F-L4: the SERVER verified it empty at the reset; what the client re-read later is NEW since the reset (a
          // trade placed after it) — reported as such, never as "not erased", and never a reason to start a new reset
          newSinceReset = afterCount
          afterCount = 0
        }
      }
      if (afterCount == null && !reason) reason = 'read-failed'
      const o = storeOutcome({ key, targeted, before: beforeCount, deleted, after: afterCount, readOk: afterCount != null, reason, newSinceReset })
      return (reason === 'server-incomplete' || reason === 'awaiting-seal') && o.status === 'verified-empty' ? { ...o, status: 'unverified', reason } : o
    })
    const generation = server && Number.isSafeInteger(server.generation) ? server.generation : null
    const receipt = buildReceipt({ eraseId, mode, startedAt, finishedAt: now().toISOString(), stores, commit, generation, crossDevice: generation != null ? 'recorded' : 'unavailable',
      // fin L1: the position basis and seal mode are on the receipt only for a SEALED reset
      positionBasis: server && server.outcome === 'done' ? server.positionBasis : null, sealMode: server && server.outcome === 'done' ? server.sealMode : null,
      boundaryBasis: server && server.outcome === 'done' ? server.boundaryBasis : null, boundaryVerified: server && server.outcome === 'done' ? server.boundaryVerified === true : null,
      sealTradeDate: server && server.outcome === 'done' ? server.sealTradeDate : null,
      backup: mode === 'all' && server && server.outcome === 'done' ? opts.backup : null, importFromAt: server && server.outcome === 'done' ? server.importFromAt : null,
      firstBackup: mode === 'all' && server && server.outcome === 'done' ? server.firstBackup : null })

    // 6 the tombstone keeps only the receipt (content-free). 'done' even when partial: the erase epoch stands — a retry
    //   starts a new run (resuming the server's, if unfinished); the receipt says what is left.
    progress('receipt')
    const saved = await writeTombstone(idb, scope, { eraseId, phase: 'done', mode, startedAt, finishedAt: receipt.finishedAt, receipt })
    // this device is clear for the generation — only when its Lab histories were read back empty
    const ackGen = mode === 'all' ? generation : (Number.isSafeInteger(opts.ackGeneration) ? opts.ackGeneration : null)
    const labOk = stores.find((x) => x.key === 'lab-histories').status === 'verified-empty'
    if (ackGen != null && labOk) await writeResetAck(idb, scope, ackGen)
    post(ch, { type: 'erase', phase: 'done', eraseId })
    // a receipt that could not be recorded leaves the tombstone at 'erasing': tabs stay locked until a resume (L1)
    return saved ? { ok: true, receipt } : { ok: true, receipt, warning: 'tombstone-not-updated' }
  } catch {
    return { ok: false, stage: deleting ? 'interrupted' : 'before-delete', reason: 'interrupted', eraseId }
  } finally {
    if (ownChannel && ch) { try { ch.close() } catch { /* closed */ } }
  }
}
