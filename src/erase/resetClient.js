// SERVER RESET — the browser side of the owner's cloud reset (docs/cockpit2/SERVER_RESET_ARCHITECTURE.md). No React,
// no console. Replaces the earlier client-side cloud eraser (cloud.js): the browser NEVER deletes cloud records in
// bulk. Cloud deletion of journal / shadow / fills happens only inside the resetTradingData Function (Admin SDK),
// owner-only, behind recent authentication + the typed phrase + the generation and counts the owner saw.
//
// Everything is INJECTED so the same code runs against the app (appCloud.js), the emulator and test doubles:
//   call(body)            -> Promise<{ status, body }>  POST /api/resetTradingData with a fresh ID token
//   reauthenticate(pw)    -> Promise<void>              re-enter the password (fresh auth_time on the next token)
//   readMetaDoc()         -> Promise<object|null>       users/{uid}/meta/reset as the owner may read it (rules)

import { readResetMeta } from './resetMeta.js'

export const CLOUD_KEYS = ['journal', 'shadow', 'fills']
const nn = (v) => Number.isSafeInteger(v) && v >= 0

// Server error codes the UI distinguishes (never free text from the server)
export const SERVER_ERRORS = new Set(['bad-request', 'wrong-phrase', 'bad-request-id', 'bad-expected', 'unauthorized', 'reauth-required', 'forbidden', 'stale-preview', 'changed', 'reset-in-progress', 'tombstone-capacity', 'reset-incomplete', 'reset-failed', 'method-not-allowed', 'request-replayed', 'open-position', 'position-unknown', 'targets-mismatch', 'reset-sealing', 'seal-refused', 'attestation-required', 'broker-available', 'backup-required', 'backup-mismatch', 'bad-backup', 'backup-stale'])
const errCode = (b) => (b && SERVER_ERRORS.has(b.error) ? b.error : 'server-error')

//   pollBroker()          -> Promise<any>                one run of the account poll (accountFills): it SEALS a sealing
//                                                        reset with the broker's live fill list (server side)
//   refreshBroker()       -> Promise<any>                one accountSnapshot: refreshes the server's position state
// readAllForExport (§25): the read-only Firestore read the required backup is built from (export/firestore.js)
export function createResetClient({ call, reauthenticate = null, readMetaDoc = null, pollBroker = null, refreshBroker = null, readAllForExport = null } = {}) {
  if (typeof call !== 'function') throw new Error('no reset endpoint')

  // -> { journal: {count}, shadow: {count}, fills: {count}, reset: { generation, state, requestId } } | counts null
  async function inventory() {
    let r
    try { r = await call({ action: 'preview' }) } catch { r = null }
    const b = r && r.status === 200 ? r.body : null
    if (!b || !b.counts || !nn(b.generation)) {
      const out = Object.fromEntries(CLOUD_KEYS.map((k) => [k, { count: null }]))
      out.reset = { generation: null, state: null, requestId: null, error: r ? errCode(r.body) : 'unreachable' }
      return out
    }
    const out = Object.fromEntries(CLOUD_KEYS.map((k) => [k, { count: nn(b.counts[k]) ? b.counts[k] : null }]))
    out.reset = { generation: b.generation, state: typeof b.state === 'string' ? b.state : 'none', requestId: typeof b.requestId === 'string' ? b.requestId : null, targets: Array.isArray(b.targets) ? b.targets.filter((k) => CLOUD_KEYS.includes(k)) : null, broker: b.broker === 'flat' || b.broker === 'open' ? b.broker : 'unknown', sealBlocked: typeof b.sealBlocked === 'string' ? b.sealBlocked : null,
      // §25: the server's broker-import policy (off = a one-run reset with no broker step, NOT broker-verified)
      importOff: b.importOff === true, importFromAt: typeof b.importFromAt === 'string' ? b.importFromAt : null }
    return out
  }

  // -> { outcome: 'done'|'failed'|'refused'|'unknown', code?, generation?, stores?, counts?, cutoffAt? }
  //   refused  the server said no BEFORE claiming anything (nothing deleted): wrong phrase, stale preview, changed,
  //            reauth-required, in progress, ...
  //   failed   claimed (generation advanced) but not verified empty — retry with the SAME requestId resumes it
  //   unknown  no answer (network / proxy timeout): the reset may have started — retry with the same requestId is safe
  // confirmFlat: the owner's statement that no position is open (the server requires it when the broker cannot tell)
  // backup (§25, required): { sha256, counts, verified: true } of the owner's saved and read-back backup file
  async function reset({ phrase, requestId, expected, confirmFlat = false, backup = null }) {
    let r
    try { r = await call({ action: 'reset', phrase, requestId, expected, confirmFlat: confirmFlat === true, backup }) } catch { return { outcome: 'unknown', code: 'unreachable' } }
    const b = r.body || {}
    if (r.status === 200 && b.ok === true && b.state === 'done') return { outcome: 'done', generation: b.generation, stores: b.stores || [], cutoffAt: b.cutoffAt || null, idempotent: Boolean(b.idempotent), sealMode: b.sealMode || null, boundaryVerified: b.boundaryVerified === true, importFromAt: b.importFromAt || null }
    // deleted and verified empty, but NOT done: the identity seal is still to come (item 7)
    if (r.status === 202 && b.state === 'sealing') return { outcome: 'sealing', generation: b.generation, stores: b.stores || [], cutoffAt: b.cutoffAt || null }
    if (r.status === 500 && b.error === 'reset-incomplete' && b.state === 'failed') return { outcome: 'failed', code: 'reset-incomplete', generation: b.generation, stores: b.stores || null }
    if ([400, 401, 403, 405, 409, 413].includes(r.status)) return { outcome: 'refused', code: errCode(b), generation: nn(b.generation) ? b.generation : null, counts: b.counts || null, targets: Array.isArray(b.targets) ? b.targets.filter((k) => CLOUD_KEYS.includes(k)) : null, stores: Array.isArray(b.stores) ? b.stores.filter((k) => CLOUD_KEYS.includes(k)) : null }
    return { outcome: 'unknown', code: errCode(b) }
  }

  // users/{uid}/meta/reset as the rules let the owner read it.
  // -> { generation, state, cutoffAt } | { none: true, generation: 0 } | { unavailable: true }
  // shared with the erase watch's read-only reader (resetMeta.js)
  const readMeta = () => readResetMeta(readMetaDoc)

  // The SEAL (item 7). First the account poll (broker-listed identities); only when that did not seal and the owner
  // attested (broker unavailable — ruling H) the owner-attested seal. -> readMeta() result after it
  async function seal({ requestId, attest = false }) {
    // §25: an import-off reset is already done after its one run — never poll the broker for it
    let m = await readMeta()
    if (m && m.state === 'done') return m
    if (typeof pollBroker === 'function') { try { await pollBroker() } catch { /* broker unavailable */ } }
    m = await readMeta()
    if (m && m.state === 'done') return m
    let refusal = null
    if (attest) {
      try { const r = await call({ action: 'seal', requestId, attestBrokerUnavailableFlat: true }); if (r && r.status >= 400) refusal = errCode(r.body) } catch { /* re-read below */ }
      m = await readMeta()
    }
    return refusal && m && m.state !== 'done' ? { ...m, refusal } : m
  }

  return {
    inventory, reset, readMeta, seal,
    async refreshBroker() { if (typeof refreshBroker === 'function') { try { await refreshBroker() } catch { /* the server falls back to the owner's attestation */ } } },
    canReauthenticate: typeof reauthenticate === 'function',
    canBackup: typeof readAllForExport === 'function',
    // §25 (fin MEDIUM): the server's content fingerprint, taken BEFORE the backup is read -> { fingerprint } | null
    async backupBegin() {
      let r
      try { r = await call({ action: 'backup-begin' }) } catch { return null }
      const b = r && r.status === 200 ? r.body : null
      return b && typeof b.fingerprint === 'string' && /^[0-9a-f]{64}$/.test(b.fingerprint) ? { fingerprint: b.fingerprint } : null
    },
    async readAllForExport() { if (typeof readAllForExport !== 'function') throw new Error('backup unavailable'); return readAllForExport() },
    async reauthenticate(pw) { if (typeof reauthenticate !== 'function') throw new Error('reauth unavailable'); await reauthenticate(pw) },
  }
}
