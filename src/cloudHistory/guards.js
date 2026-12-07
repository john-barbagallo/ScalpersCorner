// CLOUD HISTORY P1 — the guards around every cloud write. PURE (storage, clock and sleep injected).
//
// 1 RESET GUARD (security review M3, owner ruling 2026-11-24): a server reset erases the cloud copies (functions/reset.js).
//   * no reset state readable           -> nothing is written (fails closed)
//   * a reset running / sealing / failed -> nothing is written (the rules refuse it too)
//   * after a completed reset, a history holding trades from BEFORE the reset's cutoff is pre-reset data: it is copied
//     only after the owner explicitly confirms re-importing it ({ reimport: generation }). The head then records
//     resetAck = that generation (the rules require it on every head created after a reset). resetAck is a DECLARATION,
//     not a proof (review LOW): any client of the account can read the generation; it stops an older or careless build,
//     not a deliberately modified one (the same boundary as P0 §11).
//   A stale tab or a queued retry carries the generation it read: after a reset its writes are refused by the rules
//   (currentGen), and nothing is queued across page loads (no automatic sync).
// 2 USAGE METER: reads / writes per UTC day on this device, with hard caps far below the free tier (config.js). A copy
//   that would pass the cap is refused before it starts; one op over the cap stops the run (resumable later).
// 3 RETRY: transient errors only (unavailable, deadline, aborted, network), bounded tries with back-off. A refusal by
//   the rules (permission-denied), a conflict or a verification failure is NEVER retried.
import { CLOUD } from './config.js'

// ---- 1 reset guard ----
// meta: readResetMeta(...) result; state: the history to copy; ack: { reimport: generation } | null
export function resetGuard(meta, state, ack = null) {
  if (!meta || meta.unavailable) return { ok: false, blocked: 'unavailable', message: 'the reset state of your account could not be read, so nothing was copied — try again when online' }
  if (meta.none) return { ok: true, generation: 0, resetAck: null }
  if (meta.state !== 'done') return { ok: false, blocked: meta.state, message: 'a server reset of your account is not finished, so nothing can be copied now' }
  const cutoffMs = Date.parse(meta.cutoffAt || '')
  if (!Number.isFinite(cutoffMs)) return { ok: false, blocked: 'unavailable', message: 'the time of your last server reset could not be read, so nothing was copied' }
  const before = Object.values(state.lots || {}).filter((l) => Number.isFinite(l.entryMs) && l.entryMs < cutoffMs).length
  if (before > 0 && !(ack && ack.reimport === meta.generation)) {
    return { ok: false, needsReimport: { generation: meta.generation, cutoffAt: meta.cutoffAt, preResetRows: before }, message: `this history holds ${before} trade row${before === 1 ? '' : 's'} from before your server reset of ${meta.cutoffAt.slice(0, 10)} — copy it only if you mean to bring those trades back` }
  }
  return { ok: true, generation: meta.generation, resetAck: meta.generation, preResetRows: before }
}

// ---- 2 usage meter ----
export class CapError extends Error { constructor(kind) { super(`today's cloud ${kind} limit on this device was reached — nothing more is done until tomorrow (UTC)`); this.code = 'daily-cap'; this.kind = kind } }
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10)
// storage: { get(key) -> string|null, set(key, string) } (localStorage-like; failures ignored -> the meter runs in memory)
export function usageMeter({ storage = null, key = 'tc-cloud-usage', now = () => Date.now(), caps = { reads: CLOUD.DAILY_READS, writes: CLOUD.DAILY_WRITES } } = {}) {
  let mem = null
  const load = () => {
    const d = dayOf(now())
    // the stored count first, every time: several meters (the panel, the sync engine, other tabs) share one key, and a
    // count kept only in memory would overwrite theirs (an under-counted cap). Memory only when storage is unavailable.
    let u = null
    if (storage) { try { u = JSON.parse(storage.get(key) || 'null') } catch { u = null } }
    if (!u) u = mem
    if (!u || u.day !== d || !Number.isSafeInteger(u.reads) || !Number.isSafeInteger(u.writes)) u = { day: d, reads: 0, writes: 0 }
    return u
  }
  const save = (u) => { mem = u; if (storage) { try { storage.set(key, JSON.stringify(u)) } catch { /* in memory only */ } } }
  return {
    caps,
    used() { return load() },
    left() { const u = load(); return { reads: Math.max(0, caps.reads - u.reads), writes: Math.max(0, caps.writes - u.writes) } },
    check(kind) { const u = load(); if (u[kind] >= caps[kind]) throw new CapError(kind) },
    add(kind, n) { const u = load(); u[kind] += n; save(u) },
  }
}
// a store whose every call is counted (and refused once today's cap is reached)
export function metered(store, meter) {
  const r = (n) => meter.add('reads', n), w = (n) => meter.add('writes', n)
  const gate = (kind) => meter.check(kind)
  return {
    ...store,
    async getHead(...a) { gate('reads'); const x = await store.getHead(...a); r(1); return x },
    async listHeads(...a) { gate('reads'); const x = await store.listHeads(...a); r(Math.max(1, x.length)); return x },
    async getEvidence(...a) { gate('reads'); const x = await store.getEvidence(...a); r(1); return x },
    async getChunk(...a) { gate('reads'); const x = await store.getChunk(...a); r(1); return x },
    async listRecords(...a) { gate('reads'); const x = await store.listRecords(...a); r(Math.max(1, x.length)); return x },
    async readAll(...a) { gate('reads'); const x = await store.readAll(...a); r(1 + x.evidence.reduce((n, e) => n + 1 + e.chunks.length, 0) + x.records.length); return x },
    async listRecordsSince(...a) { gate('reads'); const x = await store.listRecordsSince(...a); r(Math.max(1, x.length)); return x },
    async getEvidenceFull(...a) { gate('reads'); const x = await store.getEvidenceFull(...a); r(x ? 1 + x.chunks.length : 1); return x },
    watchHead(...a) { return store.watchHead(...a) },
    async createHead(...a) { gate('writes'); await store.createHead(...a); w(1) },
    async createEvidence(...a) { gate('writes'); await store.createEvidence(...a); w(1) },
    async createChunk(...a) { gate('writes'); await store.createChunk(...a); w(1) },
    async createRecord(...a) { gate('writes'); await store.createRecord(...a); w(1) },
    async commit(uid, th, c) { gate('writes'); const x = await store.commit(uid, th, c); r(1 + c.records.length); if (x && x.ok) w(1 + c.records.length); return x },
  }
}

// ---- 3 bounded retry ----
const TRANSIENT = new Set(['unavailable', 'deadline-exceeded', 'aborted', 'cancelled', 'internal'])
export const isTransient = (e) => Boolean(e) && (TRANSIENT.has(e.code) || (e.name === 'TypeError' && /fetch|network/i.test(e.message || '')) || /network|offline|interrupted/i.test(e.message || '')) && e.code !== 'permission-denied' && e.code !== 'daily-cap'
// fn: () => Promise<result>; a thrown transient error is retried (delays ms between tries); anything else returns / throws
export async function withRetry(fn, { delays = CLOUD.RETRY_DELAYS_MS, sleep = (ms) => new Promise((res) => setTimeout(res, ms)), onRetry = null } = {}) {
  for (let i = 0; ; i++) {
    try { return await fn() } catch (e) {
      if (!isTransient(e) || i >= delays.length) throw e
      if (onRetry) onRetry({ attempt: i + 1, error: e })
      await sleep(delays[i])
    }
  }
}
