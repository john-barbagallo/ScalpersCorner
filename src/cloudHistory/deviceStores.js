// CLOUD HISTORY P3 — the sync's access to the device stores that are written "disk first" (trade plans, Discipline Guard,
// adopted findings, readiness observations, limit history). PURE apart from the injected storage.
//
// Exactly what the app's own update functions do (App.jsx updatePlans / updateGuard / updateAdopt, the observation logger,
// appendAudit): re-read the stored record, refuse to write over one that cannot be read (fail closed), validate the whole
// result with the store's own checker, write it sealed and read it back. Then it is ANNOUNCED the way another tab's
// write is (a `storage` event for that key), so the open app reloads it in place through the listeners it already has.
// A store that cannot be read, or any store while an erase holds the tab (locked()), reads as null: the sync then sends
// nothing from it and removes nothing for it.
import { plansKey, readPlans, plansRecord } from '../execution/planStore.js'
import { plansError } from '../execution/tradePlan.js'
import { guardKey, readGuard, guardRecord, guardError } from '../guard/guardStore.js'
import { adoptKey, readAdopt, adoptRecord, adoptError } from '../intel/findingStore.js'
import { obsLogKey, readLog, logRecord, okObservation } from '../intel/observationLog.js'
import { INTEL_RULES } from '../intel/intelConfig.js'
import { auditKey, readAudit, auditRecordOf, okEvent, AUDIT_MAX_EVENTS } from '../session/limitAudit.js'

const DISK = {
  plans: { key: plansKey, read: (raw) => { const r = readPlans(raw); return r.invalid ? null : { plans: r.plans } }, error: (d) => plansError(d.plans), record: (d) => plansRecord(d.plans) },
  guard: { key: guardKey, read: (raw) => { const r = readGuard(raw); return r.invalid ? null : { versions: r.versions, pauses: r.pauses } }, error: guardError, record: guardRecord },
  adopt: { key: adoptKey, read: (raw) => { const r = readAdopt(raw); return r.invalid ? null : { items: r.items } }, error: adoptError, record: adoptRecord },
  obs: { key: obsLogKey, read: (raw) => { const r = readLog(raw); return r.invalid ? null : { obs: r.obs } }, error: (d) => (!Array.isArray(d.obs) || d.obs.length > INTEL_RULES.LOG_MAX || !d.obs.every(okObservation) ? 'the observation log is malformed' : null), record: (d) => logRecord(d.obs) },
  audit: { key: auditKey, read: (raw) => { const r = readAudit(raw); return r.invalid ? null : { events: r.events } }, error: (d) => (!Array.isArray(d.events) || d.events.length > AUDIT_MAX_EVENTS || !d.events.every(okEvent) ? 'the limit history is malformed' : null), record: (d) => auditRecordOf(d.events) },
}

// announce(key, value): the same-tab stand-in for another tab's `storage` event (browser: diskAnnounce below)
// -> { plans, guard, adopt, obs, audit }: each { read() -> data | null, update(fn) -> { ok, message? } }
export function diskStores({ scope, get, set, announce = () => {}, locked = () => false }) {
  const out = {}
  for (const [name, s] of Object.entries(DISK)) {
    const key = s.key(scope)
    const read = () => { if (!key || locked()) return null; try { return s.read(get(key)) } catch { return null } }
    out[name] = {
      read,
      update(fn) {
        const cur = read()
        if (cur == null) return { ok: false, message: 'this store cannot be read here, so nothing was written over it' }
        const next = fn(cur)
        if (next == null) return { ok: true }
        if (s.error(next)) return { ok: false, message: s.error(next) }
        const rec = s.record(next)
        if (!(set(key, rec) && get(key) === rec)) return { ok: false, message: 'this device refused to save it (storage full or blocked)' }
        try { announce(key, rec) } catch { /* nothing listens */ }
        return { ok: true }
      },
    }
  }
  return out
}

// the browser's announcement: what another tab's write would deliver to this one
export function diskAnnounce(key, value) {
  if (typeof window === 'undefined' || typeof StorageEvent === 'undefined') return
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: value, storageArea: window.localStorage }))
}
