// Raw-fill persistence over an INJECTED Firestore collection ref, so the whole flow — including a rejected
// read and a rejected write — is unit-testable without firebase-admin (tradovate.js passes the real admin
// collection; tests pass a fake). Returns { union, count, ok }:
//   union : recently-persisted ∪ live raw fills (what round-trip derivation runs over)
//   count : recent persisted fills after this call (read-window docs + fresh creates) — a health pulse
//   ok    : persistence health (core.fillsPersistOk) — false when it silently stops backing up
//
// Writes are PER-FILL create() (never rewrite an immutable fill); an already-exists error is a benign no-op.
// Best-effort: a read failure falls back to live-only rather than breaking the account panel.

const core = require('./tradovate-core.js')
const idn = require('./fill-identity.js')

// `col` must expose: col.where(field, op, val).get() -> { docs: [{ data() }] }
//                    col.doc(id).create(data) -> Promise (rejects already-exists on collision)
// opts.create(id, data): optional create (the reset-aware TRANSACTIONAL create of reset.pollFills); a 'reset-moved'
// refusal from it is a benign skip (the fill is not stored, the poll re-filters with the new reset state).
// opts.createMany(page): optional PAGE create ([{ id, data }] -> ['created'|'exists'|'moved', ...]), preferred over create.
const CREATE_PAGE = 400 // creates per page transaction (kept well below Firestore's per-commit write limits)
// a Firestore document id the SDK accepts (validated BEFORE paging, so one bad id never fails a whole page)
const validDocId = (id) => typeof id === 'string' && id.length > 0 && Buffer.byteLength(id, 'utf8') <= 1500 && !id.includes('/') && id !== '.' && id !== '..' && !/^__.*__$/.test(id)
const NON_RETRYABLE = new Set([3, 'invalid-argument', 'INVALID_ARGUMENT'])
async function persistFills(col, liveRaw, opts = {}) {
  const nowMs = opts.nowMs != null ? opts.nowMs : Date.now()
  const log = opts.log || {}
  const warn = typeof log.warn === 'function' ? log.warn.bind(log) : () => {}
  const error = typeof log.error === 'function' ? log.error.bind(log) : () => {}
  const live = liveRaw || []

  let readFailed = false
  let writeError = false
  let sawAlreadyExists = false
  let freshCreates = 0
  let persisted = []

  try {
    const cutoff = core.fillsReadCutoff(nowMs)
    const snap = await col.where('timestamp', '>=', cutoff).get()
    persisted = (snap.docs || []).map((d) => d.data())
  } catch (e) {
    readFailed = true
    error('fills: windowed read failed — falling back to live fills only', { code: e && e.code }) // codes only: a message can carry a path with the uid
  }

  // ACCOUNT-SCOPED identity (ruling C, fill-identity.js): a fill already stored — under its account-scoped id, or as a
  // legacy / unattributed record with the same id + time — is never stored again; a new one is stored under
  // `${accountId}_${fillId}` (bare `${fillId}` when its account is unknown)
  if (!readFailed && typeof opts.createMany === 'function') {
    // PAGE mode (reset.pollFills, security N2): the new fills go to createMany in pages of CREATE_PAGE — one
    // transaction per page. It answers per fill 'created' | 'exists' | 'moved' (a reset claimed meanwhile: not stored).
    const have = idn.identitySet(persisted)
    const todo = []
    for (const f of live) {
      if (f.id == null || have.has(f)) continue
      if (!core.isCompleteFill(f)) { warn('fills: skipping INCOMPLETE fill, not persisted', { code: 'incomplete-fill' }); continue }
      have.add(f)
      const id = idn.fillDocId(f)
      if (!validDocId(id)) { warn('fills: skipping a fill whose id cannot be a document id', { code: 'bad-doc-id' }); continue }
      todo.push({ id, data: idn.storedFill(f) })
    }
    const tally = (res) => { for (const r of res || []) { if (r === 'created') freshCreates++; else if (r === 'exists') sawAlreadyExists = true } }
    for (let i = 0; i < todo.length; i += CREATE_PAGE) {
      const page = todo.slice(i, i + CREATE_PAGE)
      try { tally(await opts.createMany(page)) } catch (e) {
        // review LOW-1: a NON-RETRYABLE rejection (one bad fill) must not fail the page on every poll: that page is
        // retried one fill per transaction, so only the bad fill is skipped
        if (e && NON_RETRYABLE.has(e.code) && page.length > 1) {
          for (const one of page) {
            try { tally(await opts.createMany([one])) } catch (e2) { writeError = true; error('fills: one create failed (continuing)', { code: e2 && e2.code }) }
          }
        } else { writeError = true; error('fills: a page of creates failed (continuing)', { code: e && e.code }) }
      }
    }
  } else if (!readFailed) {
    const have = idn.identitySet(persisted)
    for (const f of live) {
      if (f.id == null || have.has(f)) continue // already stored within the window — no write
      if (!core.isCompleteFill(f)) { warn('fills: skipping INCOMPLETE fill, not persisted', { code: 'incomplete-fill' }); continue }
      try {
        const data = idn.storedFill(f)
        if (typeof opts.create === 'function') await opts.create(idn.fillDocId(f), data)
        else await col.doc(idn.fillDocId(f)).create(data)
        freshCreates++
      } catch (e) {
        if (core.isAlreadyExists(e)) sawAlreadyExists = true // benign: the fact is already stored
        else if (e && e.code === 'reset-moved') { /* a reset was claimed meanwhile: not stored, by design */ }
        else { writeError = true; error('fills: create failed for one fill (continuing)', { code: e && e.code }) }
      }
      have.add(f)
    }
  }

  const ok = core.fillsPersistOk({ readFailed, writeError, liveCount: live.length, readCount: persisted.length, sawAlreadyExists })
  const union = readFailed ? live : idn.unionByIdentity(persisted, live)
  const count = persisted.length + freshCreates
  return { union, count, ok }
}

module.exports = { persistFills, CREATE_PAGE, validDocId }
