// SERVER-SIDE TRADING-DATA RESET — the handler over an INJECTED Admin Firestore (`db`) and FieldValue, so the whole
// flow — claim, tombstones, batched deletes, interruption, resume, verification — runs against the Firestore emulator
// in tests exactly as it would in the Function (index.js passes adminApp.db(), admin-app.js). Contract:
// docs/cockpit2/SERVER_RESET_ARCHITECTURE.md. Pure rules: reset-core.js.
//
// Scope: ONLY users/<uid>/<targets> of the AUTHENTICATED owner uid passed in by index.js (never a uid from the request
// body). Targets = core.TARGET_STORES: fills + journal; the Shadow Ledger only once its LAW amendment is adopted. Never
// a recursive delete of users/<uid>, never the Auth user, never any other path. The reset's own content-free records
// live in users/<uid>/meta/reset (audit + generation) and users/<uid>/resetTombstones/g<generation>-<hex> (hashed fill
// keys) — both survive the reset by design.
//
// Logging: codes and counts only. No document content, no fill fields, no uid, no error message (it can carry a path).

const crypto = require('crypto')
const core = require('./reset-core.js')
const idn = require('./fill-identity.js')
const policy = require('./import-policy.js')

const refs = (db, uid) => {
  const user = db.collection('users').doc(uid)
  return {
    meta: user.collection('meta').doc('reset'),
    broker: user.collection('meta').doc('brokerState'),
    store: (k) => user.collection(k),
    tombs: user.collection('resetTombstones'),
    // CLOUD HISTORY P1 (PREPARED, NOT DEPLOYED): the cloud copies of trading histories — head + nested imports/{id}/chunks
    // and records. Always erased by a reset (they are copies of the trader's history files, never a separate record).
    histories: user.collection('histories'),
  }
}

// every cloud-history document still present, nested ones included. listDocuments() also returns a head path that has
// no document but still has subcollections (an interrupted earlier erase), so nothing nested can be missed.
async function cloudHistoryLeft(r) {
  return (await r.histories.listDocuments()).length
}
// erase every cloud history, deepest documents first (chunks -> evidence -> records -> head), page by page. add(refs) commits
// one batch (under the reset lease). -> number of documents deleted
async function eraseCloudHistories(r, add, pageSize) {
  let n = 0
  const pageDelete = async (col) => {
    for (;;) {
      const page = await col.limit(pageSize).get()
      if (page.empty) return
      await add(page.docs.map((d) => d.ref)); n += page.size
    }
  }
  // every subcollection under a document, deepest first (review LOW: an unexpected subcollection can never make this loop)
  const eraseUnder = async (ref) => {
    for (const sub of await ref.listCollections()) {
      for (;;) {
        const docs = await sub.listDocuments()
        if (!docs.length) break
        for (const d of docs) await eraseUnder(d) // anything below first
        for (let i = 0; i < docs.length; i += pageSize) { const page = docs.slice(i, i + pageSize); await add(page); n += page.length } // one batch per page
      }
    }
  }
  for (let pass = 0; pass < 5; pass++) {
    const heads = await r.histories.listDocuments()
    if (!heads.length) return n
    for (const h of heads) {
      await pageDelete(h.collection('records')) // the large one, page by page
      await eraseUnder(h)
      await add([h]); n++
    }
  }
  throw new ResetError('histories-not-empty') // bounded: the run is failed (resumable), never 'done'
}

async function countOf(col) {
  const s = await col.count().get()
  return s.data().count
}
async function countAll(r, keys = core.TARGET_STORES) {
  const out = {}
  for (const k of keys) out[k] = await countOf(r.store(k))
  return out
}

// -> { generation, state, counts (every cloud store, kept ones too), targets, cutoffAt, requestId }
async function preview({ db, uid, targets = core.TARGET_STORES }) {
  const r = refs(db, uid)
  const s = await r.meta.get()
  const m = core.readMeta(s.exists ? s.data() : null)
  const counts = await countAll(r, core.CLOUD_STORES)
  const cloudHistories = await cloudHistoryLeft(r)
  const b = await r.broker.get()
  const broker = core.brokerPositionState(b.exists ? b.data() : null, Date.now())
  // sealBlocked: why the broker poll could not seal (code only) — the dialog offers the seal statement for it
  const sealBlocked = s.exists && m.state === 'sealing' && typeof s.data().sealBlocked === 'string' ? s.data().sealBlocked : null
  // ruling 3 (doc §22): a sealed reset says whether its flat boundary is verified by the broker or rests on the owner's
  // statement alone, and which session's fills are never imported automatically
  const sealed = m.state === 'done'
  const session = sealed ? core.effectiveSealSession(m) : null
  return {
    generation: m.generation, state: m.state, requestId: m.state === 'done' || m.state === 'none' ? null : m.requestId, counts, targets: [...targets], broker, sealBlocked,
    cutoffAt: m.cutoffMs != null ? new Date(m.cutoffMs).toISOString() : null,
    boundaryBasis: sealed ? m.boundaryBasis : null, boundaryVerified: sealed ? m.boundaryVerified === true : null,
    sealSession: session ? { tradeDate: session.tradeDate, nextOpenAt: new Date(session.nextOpenMs).toISOString() } : null,
    // §25: broker import is off — the reset needs no broker evidence and finishes in one run (NOT broker-verified)
    importOff: policy.importOff(),
    importFromAt: sealed && s.exists && typeof s.data().importFromAt === 'string' ? s.data().importFromAt : null,
    // P1: how many cloud history copies the reset will also erase (shown to the owner; not part of the backup counts)
    cloudHistories,
  }
}

// §25 (fin MEDIUM) the server fingerprint of the stores a reset erases (every targeted document's path + update time).
// readDocs: a function (store) -> docs (plain query get, or a transaction's get inside the claim)
async function fingerprintOf(r, targets, readDocs) {
  const all = []
  // .select(): document names + update times only, never the bodies (sec LOW: cost and lock time)
  for (const k of targets) for (const d of (await readDocs(r.store(k).select())).docs) all.push({ store: k, id: d.id, updateTime: { seconds: d.updateTime.seconds, nanoseconds: d.updateTime.nanoseconds } })
  return core.storeFingerprint(all)
}
// backup-begin: -> { fingerprint, counts } — taken BEFORE the browser reads its backup; the reset's claim recomputes it
async function backupBegin({ db, uid, targets = core.TARGET_STORES }) {
  const r = refs(db, uid)
  const fingerprint = await fingerprintOf(r, targets, (q) => q.get())
  return { fingerprint, counts: await countAll(r, core.CLOUD_STORES), targets: [...targets] }
}

// The broker position state as the reset may use it (ruling I): read from users/<uid>/meta/brokerState, which only the
// already-credentialed accountSnapshot writes. The reset function holds NO broker credentials.
async function brokerState({ db, uid, nowMs = Date.now() }) {
  const s = await refs(db, uid).broker.get()
  return core.brokerPositionState(s.exists ? s.data() : null, nowMs)
}
// accountSnapshot -> content-free position state: 'flat' | 'open' + time (no instrument, size, price or account)
async function writeBrokerState({ db, uid, positions, nowMs = Date.now(), importOff = policy.importOff() }) {
  if (importOff) policy.assertImportAllowed() // §25 (sec INFO-5): an import-only writer refuses while import is off
  if (!Array.isArray(positions)) return
  const state = positions.some((p) => Number(p && p.netPos) !== 0) ? 'open' : 'flat'
  await refs(db, uid).broker.set({ state, atMs: nowMs, at: new Date(nowMs).toISOString() })
}

class ResetError extends Error {
  constructor(code, extra = {}) { super(code); this.code = code; Object.assign(this, extra) }
}

const newLeaseId = () => crypto.randomBytes(8).toString('hex')
const isPrecondition = (e) => !!e && (e.code === 9 || e.code === 'failed-precondition' || /FAILED_PRECONDITION/i.test(String(e.message || '')))

// opts: { db, FieldValue, uid, req (validateRequest value, action 'reset'), now: () => ms, faults?, log?,
//         targets? (default core.TARGET_STORES), positions?: async () => 'flat'|'open'|'unknown' }
//   faults (tests only): { throwAfterBatches: n } (throws after the n-th committed batch, across stores),
//                        { throwBeforeVerify: true }, { addDuringRun: async () => {} } (runs after the deletes),
//                        { beforeFinal: async () => {} } (runs right before the final transaction),
//                        { afterBatch: async (n) => {} } (runs after the n-th committed batch)
// -> { ok: true, state: 'done', generation, requestId, cutoffAt, stores, idempotent? }
//    throws ResetError(code) for a refusal BEFORE anything was claimed: 'stale-preview' | 'changed' | 'reset-in-progress'
//    | 'request-replayed' | 'tombstone-capacity' | 'open-position' | 'position-unknown';
//    returns { ok: false, state: 'failed', ... } when a claimed run could not verify.
async function runReset(opts) {
  const { db, FieldValue, uid, req, now = () => Date.now(), faults = {}, log = {}, targets = core.TARGET_STORES } = opts
  // §25: the import policy (tests may pass importOff explicitly; production always uses the frozen policy)
  const importOff = typeof opts.importOff === 'boolean' ? opts.importOff : policy.importOff()
  if (!uid || typeof uid !== 'string' || uid.includes('/')) throw new ResetError('no-user')
  const r = refs(db, uid)
  const warn = typeof log.warn === 'function' ? log.warn.bind(log) : () => {}

  // 0 what the owner saw must still be true: counts may not have GROWN (checked before the claim; doc §5 notes the
  //   sub-second window between this count and the claim)
  const metaSnap0 = await r.meta.get()
  const meta0 = core.readMeta(metaSnap0.exists ? metaSnap0.data() : null)
  const resuming0 = meta0.exists && meta0.state !== 'done' && meta0.state !== 'none'
  const sameDone = meta0.exists && (meta0.state === 'done' || meta0.state === 'sealing') && meta0.requestId === req.requestId
  let beforeCounts = null
  let positionBasis = null
  // review LOW-2: another run holding a LIVE lease answers reset-in-progress first (not a position or count refusal)
  if (meta0.exists && meta0.state === 'running' && meta0.leaseUntilMs > now()) throw new ResetError('reset-in-progress', { generation: meta0.generation })
  // security N1, re-review info: the targets cross-check after the idempotent same-request answer (a finished reset is
  // never refused for a switch it no longer needs), before anything else
  if (!sameDone && opts.shownTargets !== undefined && !core.sameTargets(opts.shownTargets, targets)) throw new ResetError('targets-mismatch', { targets: [...targets] })
  if (!resuming0 && !sameDone) {
    beforeCounts = await countAll(r, targets)
    const grew = core.grewSince(req.expected.counts, beforeCounts, targets)
    if (grew.length) throw new ResetError('changed', { counts: beforeCounts, generation: meta0.generation })
  }
  let backupCheck = null
  if (!sameDone && !req.backup) throw new ResetError('backup-required', { generation: meta0.generation })
  if (!sameDone) {
    // §25 backup-first (no bypass): the owner's verified backup must hold EXACTLY what exists now in every cloud store
    // (a backup of fewer records — an older file, a failed read — is refused before anything is claimed). On a resume
    // the backup is of what remains.
    const live = await countAll(r, core.CLOUD_STORES)
    const off = core.backupMismatches(req.backup, live)
    if (off.length) throw new ResetError('backup-mismatch', { counts: live, generation: meta0.generation, stores: off })
    backupCheck = { sha256: req.backup.sha256, fingerprint: req.backup.fingerprint, counts: req.backup.counts, atMs: now(), at: new Date(now()).toISOString() }
  }
  if (!sameDone && importOff) {
    // §25: with broker import off NO broker fill can ever be imported, so the flat boundary protects nothing — no
    // position read, no statement. The boundary is recorded as 'import-off' and is NOT broker-verified.
    positionBasis = 'import-off'
  } else if (!sameDone) {
    // F-M2: never reset with a position open (its entry fill would be erased and its exit imported as an orphan).
    // Ruling I: the position state comes from meta/brokerState (fresh <= BROKER_FRESH_MS), written by the credentialed
    // accountSnapshot — never from new credential access here. Ruling H: when it is unavailable the owner must attest
    // flat (confirmFlat, a separate explicit statement); the basis is recorded in the audit entry. Security N3: checked
    // on a RESUME too (a failed reset stays failed — writes blocked, poll paused — until the owner is flat).
    let pos = 'unknown'
    try { pos = typeof opts.positions === 'function' ? await opts.positions() : await brokerState({ db, uid, nowMs: now() }) } catch { pos = 'unknown' }
    if (pos === 'open') throw new ResetError('open-position', { generation: meta0.generation })
    if (pos !== 'flat' && !req.confirmFlat) throw new ResetError('position-unknown', { generation: meta0.generation })
    positionBasis = pos === 'flat' ? 'broker-flat' : 'owner-attested-broker-unavailable'
  }
  if (!sameDone) {
    // S-L6: exact tombstone capacity (tombstoneKeysFor: 2 keys for an attributed fill, 1 otherwise) on top of what the generation's shards
    //   already hold, BEFORE anything is claimed
    const gen = resuming0 ? meta0.generation : meta0.generation + 1
    const fillsNow = (await r.store('fills').select('id', 'timestamp', 'accountId').get()).docs.map((d) => {
      const f = d.data() || {}
      return { id: f.id != null ? f.id : d.id, timestamp: f.timestamp, accountId: f.accountId }
    })
    const existing = new Map()
    for (const d of (await r.tombs.get()).docs) if (d.id.startsWith(`g${gen}-`)) existing.set(d.id, Array.isArray(d.data().h) ? d.data().h.length : 0)
    if (!core.tombstoneCapacity(uid, fillsNow, existing, gen).ok) throw new ResetError('tombstone-capacity')
  }

  // 1 CLAIM (transaction): decide new / resume / already-done / reject, bump the generation once per reset
  const leaseId = newLeaseId()
  const claim = await db.runTransaction(async (tx) => {
    const s = await tx.get(r.meta)
    const data = s.exists ? s.data() : null
    const m = core.readMeta(data)
    const t = now()
    const d = core.decideClaim(m, req, t)
    if (d.kind === 'reject') return { reject: d.error, generation: m.generation }
    if (d.kind === 'already-done' || d.kind === 'sealing') return { done: true, data }
    // §25 (sec LOW-1): the backup is checked AGAIN inside the claim transaction — a record written between the first
    // count and this claim (another tab/device) refuses the reset instead of being erased without a backup
    if (req.backup) {
      const live = {}
      for (const k of core.CLOUD_STORES) live[k] = (await tx.get(r.store(k).count())).data().count
      const off = core.backupMismatches(req.backup, live)
      if (off.length) return { reject: 'backup-mismatch', generation: m.generation, counts: live, stores: off }
      // ... and the content fingerprint, read IN this transaction (a write since the backup began refuses the claim)
      if ((await fingerprintOf(r, targets, (q) => tx.get(q))) !== req.backup.fingerprint) return { reject: 'backup-stale', generation: m.generation }
    }
    if (d.kind === 'new') {
      // the state changed between the first read and this transaction (a reset finished meanwhile): the counts the
      // owner saw were not re-checked for THIS generation -> re-preview
      if (!beforeCounts) return { reject: 'stale-preview', generation: m.generation }
      const generation = m.generation + 1
      const rec = {
        schema: 1, generation, state: 'running', requestId: req.requestId, targets: [...targets],
        cutoffMs: t, cutoffAt: new Date(t).toISOString(), resetAt: FieldValue.serverTimestamp(),
        startedAt: new Date(t).toISOString(), completedAt: null, leaseId, leaseUntilMs: t + core.LEASE_MS,
        before: beforeCounts, deleted: { fills: 0, journal: 0, shadow: 0 }, stores: null, lastError: null, attempts: 1,
        positionBasis, positionBases: [positionBasis], sealAtMs: null, sealMode: null,
        backup: backupCheck, backups: [backupCheck], firstBackup: backupCheck, importMode: importOff ? 'off' : 'on',
        log: Array.isArray(data && data.log) ? data.log : [],
      }
      tx.set(r.meta, rec)
      return { generation, cutoffMs: t, before: beforeCounts, deleted: rec.deleted, resumed: false }
    }
    // resume: same generation, same cutoff; the request id becomes the one now running
    // sec S-LOW1: a resumed run starts with no recorded poll outcome (an older 'fills-unavailable' never carries over)
    tx.update(r.meta, { state: 'running', requestId: req.requestId, leaseId, leaseUntilMs: t + core.LEASE_MS, lastError: null, attempts: (data.attempts || 1) + 1, positionBasis, positionBases: [...(Array.isArray(data.positionBases) ? data.positionBases : []), positionBasis], sealBlocked: null, sealBlockedAt: null, sealBlockedAtMs: null, backup: backupCheck, backups: [...(Array.isArray(data.backups) ? data.backups : []), backupCheck].slice(-core.AUDIT_LOG_MAX), importMode: importOff ? 'off' : 'on' })
    return { generation: m.generation, cutoffMs: m.cutoffMs, before: data.before || null, deleted: { fills: 0, journal: 0, shadow: 0, ...(data.deleted || {}) }, resumed: true }
  })
  if (claim.reject) throw new ResetError(claim.reject, { generation: claim.generation, ...(claim.stores ? { stores: claim.stores, counts: claim.counts } : {}) })
  if (claim.done) return resultFrom(claim.data, { idempotent: true }, targets)

  const { generation, cutoffMs } = claim
  const deleted = { ...claim.deleted }
  let batches = 0
  const tick = async () => {
    batches++
    if (faults.afterBatch) await faults.afterBatch(batches)
    if (faults.throwAfterBatches && batches >= faults.throwAfterBatches) throw new ResetError('injected-interrupt')
  }
  // S-L4: every delete batch carries the lease renewal with a PRECONDITION on meta/reset's last update time. If
  // anything else wrote meta/reset meanwhile (a takeover after an expired lease), the WHOLE batch fails: nothing more
  // is deleted by this run and the new holder's `deleted` counts are never overwritten.
  let metaTime = null
  try {
    const ms = await r.meta.get()
    if (!ms.exists || ms.data().leaseId !== leaseId) throw new ResetError('lease-lost')
    metaTime = ms.updateTime
  } catch (e) {
    return { ok: false, state: 'failed', generation, requestId: req.requestId, cutoffAt: new Date(cutoffMs).toISOString(), error: e instanceof ResetError ? e.code : 'interrupted', stores: null }
  }
  const commitWithLease = async (add, nextDeleted) => {
    const b = db.batch()
    b.update(r.meta, { leaseUntilMs: now() + core.LEASE_MS, deleted: nextDeleted }, { lastUpdateTime: metaTime })
    add(b)
    let res
    try { res = await b.commit() } catch (e) { if (isPrecondition(e)) throw new ResetError('lease-lost'); throw e }
    metaTime = res[0].writeTime
    Object.assign(deleted, nextDeleted)
  }

  try {
    // 2 FILLS: tombstone every erased fill in the SAME atomic batch as its delete
    const shardSizes = new Map()
    {
      // at most TOMBSTONE_SHARDS docs per generation (+ the previous generation's until step 5 removes them)
      const existing = await r.tombs.get()
      for (const d of existing.docs) if (d.id.startsWith(`g${generation}-`)) shardSizes.set(d.id, Array.isArray(d.data().h) ? d.data().h.length : 0)
    }
    for (;;) {
      const page = await r.store('fills').limit(core.BATCH_DOCS).get()
      if (page.empty) break
      const keys = []
      for (const d of page.docs) {
        const f = d.data() || {}
        // the tombstone uses the stored fill's own id/timestamp/account (doc id as the fallback id)
        const fill = { id: f.id != null ? f.id : d.id, timestamp: f.timestamp, accountId: f.accountId }
        for (const k of core.tombstoneKeysFor(uid, fill)) keys.push(k)
      }
      const groups = core.groupByShard(keys)
      for (const [shard, ks] of groups) {
        const id = core.shardDocId(generation, shard)
        if ((shardSizes.get(id) || 0) + ks.length > core.TOMBSTONE_MAX_PER_SHARD) throw new ResetError('tombstone-capacity')
      }
      await commitWithLease((b) => {
        for (const [shard, ks] of groups) b.set(r.tombs.doc(core.shardDocId(generation, shard)), { generation, h: FieldValue.arrayUnion(...ks) }, { merge: true })
        for (const d of page.docs) b.delete(d.ref)
      }, { ...deleted, fills: deleted.fills + page.size })
      for (const [shard, ks] of groups) { const id = core.shardDocId(generation, shard); shardSizes.set(id, (shardSizes.get(id) || 0) + ks.length) }
      await tick()
    }
    // 3 the other targeted stores (journal; shadow only once the LAW amendment is adopted): plain batched deletes
    for (const k of targets.filter((x) => x !== 'fills')) {
      for (;;) {
        const page = await r.store(k).limit(core.BATCH_DOCS).get()
        if (page.empty) break
        await commitWithLease((b) => { for (const d of page.docs) b.delete(d.ref) }, { ...deleted, [k]: deleted[k] + page.size })
        await tick()
      }
    }
    // 3b CLOUD HISTORY P1: every cloud copy of a trading history, nested evidence / parts / records included
    const histDeleted = await eraseCloudHistories(r, (refsToDelete) => commitWithLease((b) => { for (const x of refsToDelete) b.delete(x) }, { ...deleted }), core.BATCH_DOCS)
    if (faults.afterHistories) await faults.afterHistories()
    if (faults.addDuringRun) await faults.addDuringRun()
    if (faults.throwBeforeVerify) throw new ResetError('injected-interrupt')

    // 4 VERIFY: every targeted store read back EMPTY on the server, or the reset is not done
    const after = await countAll(r, targets)
    let stores = targets.map((k) => core.storeRow(k, {
      before: claim.before ? claim.before[k] : null, deleted: deleted[k], after: after[k],
      status: after[k] === 0 ? 'verified-empty' : 'not-empty', reason: after[k] === 0 ? null : 'records-added-during-erase',
    }))
    const histLeft = await cloudHistoryLeft(r)
    let complete = stores.every((s) => s.status === 'verified-empty') && histLeft === 0

    // 5 older generations' tombstones are no longer consulted (the cutoff only moves forward): drop them. Best-effort.
    if (complete) {
      try {
        const old = await r.tombs.get()
        const stale = old.docs.filter((d) => !d.id.startsWith(`g${generation}-`))
        for (let i = 0; i < stale.length; i += core.BATCH_DOCS) {
          const b = db.batch(); for (const d of stale.slice(i, i + core.BATCH_DOCS)) b.delete(d.ref); await b.commit()
        }
      } catch (e) { warn('reset: old tombstones not removed', { code: e && e.code }) }
    }
    if (faults.beforeFinal) await faults.beforeFinal()

    // 6 FINAL state (transaction: only the lease holder writes it). S-M1: every targeted store is re-read INSIDE the
    //   transaction — a write that landed after step 4 makes the run 'failed', never 'done'
    const t = now()
    const final = await db.runTransaction(async (tx) => {
      const s = await tx.get(r.meta)
      const data = s.data() || {}
      if (data.leaseId !== leaseId) return { lost: true }
      const late = []
      for (const k of targets) { const q = await tx.get(r.store(k).limit(1)); if (!q.empty) late.push(k) }
      // P1: a cloud history created after the verify (none can be: the rules refuse every client write while a reset runs)
      const lateHist = !(await tx.get(r.histories.limit(1))).empty
      const rows = stores.map((x) => (late.includes(x.key) ? { ...x, after: x.after > 0 ? x.after : null, status: 'not-empty', reason: 'records-added-during-erase' } : x))
      const done = complete && late.length === 0 && !lateHist
      const stores2 = Object.fromEntries(rows.map((s2) => [s2.key, { before: s2.before, deleted: s2.deleted, after: s2.after }]))
      // verified empty -> 'sealing' (item 7): NOT done until the identity seal (sealReset) — never presented as complete.
      // §25 IMPORT-OFF: no broker fill can ever be imported, so there is nothing to seal against — verified empty goes
      // straight to 'done' in this transaction, NOT broker-verified, with an explicit future import boundary
      // (importFromAt = the first 18:00 ET after completion): a future broker import or CSV path may only ever consider
      // activity at/after it, and must establish its own broker-read boundary first.
      let update
      if (done && importOff) {
        const sess = core.sealSessionFor({ sealAtMs: t })
        const sealSession = { tradeDate: sess.tradeDate, naiveTradeDate: sess.naiveTradeDate, nextOpenMs: sess.nextOpenMs, nextOpenAt: sess.nextOpenAt }
        const entry = {
          generation, requestId: req.requestId, startedAt: data.startedAt, completedAt: new Date(t).toISOString(), stores: stores2,
          positionBasis: 'import-off', positionBases: data.positionBases || [], sealMode: 'import-off', boundaryBasis: 'import-off',
          boundaryVerified: false, sealTradeDate: sealSession.tradeDate, sealedIdentities: 0, importFromAt: sealSession.nextOpenAt,
          backup: data.backup ? { sha256: data.backup.sha256, counts: data.backup.counts } : null,
        }
        update = {
          state: 'done', verifiedAt: new Date(t).toISOString(), stores: stores2, deleted, leaseId: null, leaseUntilMs: 0, lastError: null,
          sealBlocked: null, sealBlockedAtMs: null, boundaryFlat: null, boundaryBasis: 'import-off', boundaryVerified: false, sealSession,
          sealAtMs: t, sealAt: new Date(t).toISOString(), sealMode: 'import-off', completedAt: entry.completedAt,
          importFromAtMs: sealSession.nextOpenMs, importFromAt: sealSession.nextOpenAt,
          log: [...(Array.isArray(data.log) ? data.log : []), entry].slice(-core.AUDIT_LOG_MAX),
        }
      } else if (done) update = { state: 'sealing', verifiedAt: new Date(t).toISOString(), stores: stores2, deleted, leaseId: null, leaseUntilMs: 0, lastError: null }
      else update = { state: 'failed', stores: stores2, deleted, leaseId: null, leaseUntilMs: 0, lastError: 'not-empty' }
      tx.update(r.meta, { ...update, cloudHistories: { deleted: histDeleted, after: lateHist ? null : histLeft } })
      return { done, rows, importFromAt: update.importFromAt || null }
    })
    if (final.lost) return { ok: false, state: 'failed', generation, requestId: req.requestId, error: 'lease-lost', stores }
    stores = final.rows
    complete = final.done
    if (complete && importOff) return { ok: true, state: 'done', generation, requestId: req.requestId, cutoffAt: new Date(cutoffMs).toISOString(), stores, error: null, sealMode: 'import-off', boundaryBasis: 'import-off', boundaryVerified: false, importFromAt: final.importFromAt }
    return { ok: false, state: complete ? 'sealing' : 'failed', generation, requestId: req.requestId, cutoffAt: new Date(cutoffMs).toISOString(), stores, error: complete ? null : 'not-empty' }
  } catch (e) {
    // a claimed run that stopped: persist what is known (state 'failed', lease released) so a retry resumes; client
    // writes stay blocked (rules require state 'done'); the poll does not persist fills. After a LOST lease nothing is
    // written (the new holder owns meta/reset).
    const code = e instanceof ResetError ? e.code : 'interrupted'
    try {
      await db.runTransaction(async (tx) => {
        const s = await tx.get(r.meta)
        const data = s.data() || {}
        if (data.leaseId !== leaseId) return
        tx.update(r.meta, { state: 'failed', deleted, leaseId: null, leaseUntilMs: 0, lastError: code })
      })
    } catch (e2) { warn('reset: failure state not recorded', { code: e2 && e2.code }) }
    if (faults.rethrow) throw e
    return { ok: false, state: 'failed', generation, requestId: req.requestId, cutoffAt: new Date(cutoffMs).toISOString(), error: code, stores: null }
  }
}

function resultFrom(data, extra = {}, targets = core.TARGET_STORES) {
  const stores = targets.map((k) => {
    const s = (data.stores || {})[k] || {}
    return core.storeRow(k, { before: s.before, deleted: s.deleted, after: s.after, status: s.after === 0 ? 'verified-empty' : 'not-empty' })
  })
  return { ok: data.state === 'done', state: data.state, generation: data.generation, requestId: data.requestId, cutoffAt: data.cutoffAt || null, sealMode: data.sealMode || null, positionBasis: data.positionBasis || null, boundaryBasis: data.boundaryBasis || null, boundaryVerified: data.state === 'done' ? data.boundaryVerified === true : null, importFromAt: data.importFromAt || null, stores, ...extra }
}

// ---- THE SEAL (item 7): the identity boundary that ends a reset -----------------------------------------------------
// mode 'broker': called by the already-credentialed account poll with the broker's FULL live fill list — every identity
//   it still lists is tombstoned (account-scoped), so none of them can ever be imported again, whatever its time.
// mode 'owner-attested': broker unavailable (ruling H) — the owner attests in the UI; only the identities already
//   tombstoned at the reset are known; the time boundary (sealAt) then holds every fill executed before it.
// In ONE transaction: still 'sealing' (same generation / request), the targeted stores still empty, tombstones written,
// state 'done', sealAt = now, the content-free audit entry appended. -> { sealed: true, meta } | { sealed: false, why }
// brokerPositions (mode 'broker'): the poll's own position read at the seal — 'flat' | 'open' | 'unknown'. fin M2c: a
//   broker seal happens only when the broker reports FLAT now (an open position at the boundary would leave a held entry
//   and a kept exit = a phantom trade); otherwise the reset stays 'sealing' with sealBlocked recorded.
// mode 'owner-attested' (fin M2c, review ruling 4 — NO grace period): allowed ONLY when, at this moment, verified broker
//   evidence is unavailable: meta/brokerState absent / stale -> allowed; fresh 'open' -> refused (open-position); fresh
//   'flat' -> allowed only while meta/reset.sealBlocked === 'fills-unavailable' is the LATEST poll outcome (set by every
//   poll that could not list fills; replaced by any later poll's outcome) — else refused (broker-available). The
//   handler requires the explicit statement and a recent sign-in on every call (each device / resume states it anew).
// Every seal records the SEAL SESSION (doc §22): sealSession.tradeDate = max(naive ET trade date of sealAt, every
//   broker trade date of the listed fills and of the position rows read — broker seal only), sealSession.nextOpenMs =
//   the first 18:00 ET after sealAt; and boundaryVerified (false for an owner-statement boundary — ruling 3).
// positionTradeDates (mode 'broker'): the trade dates of the position rows the poll read at the seal (read-only).
async function sealReset({ db, FieldValue, uid, mode, liveFills = [], now = () => Date.now(), requestId = null, targets = core.TARGET_STORES, brokerPositions = 'unknown', positionTradeDates = [], pollStartMs = null }) {
  const r = refs(db, uid)
  return db.runTransaction(async (tx) => {
    const s = await tx.get(r.meta)
    const data = s.exists ? s.data() : null
    const m = core.readMeta(data)
    if (!m.exists || m.state !== 'sealing') return { sealed: false, why: m.state === 'done' ? 'already-sealed' : 'not-sealing', meta: m }
    if (requestId && m.requestId !== requestId) return { sealed: false, why: 'other-request', meta: m }
    if (mode === 'broker' && brokerPositions !== 'flat') {
      const why = brokerPositions === 'open' ? 'open-position' : 'positions-unknown'
      const at = Number.isFinite(pollStartMs) ? pollStartMs : now()
      if (newerOutcome(data, at)) tx.update(r.meta, { sealBlocked: why, sealBlockedAt: new Date(at).toISOString(), sealBlockedAtMs: at })
      return { sealed: false, why, meta: m }
    }
    let attestedMode = 'owner-attested-broker-unavailable'
    if (mode !== 'broker') {
      const b = await tx.get(r.broker)
      const pos = core.brokerPositionState(b.exists ? b.data() : null, now())
      if (pos === 'open') return { sealed: false, why: 'open-position', meta: m }
      if (pos === 'flat') {
        // sec MEDIUM-1 + ruling 4: positions readable but the FILLS cannot be listed — the broker poll can never seal.
        // Accepted only while the LATEST poll outcome is that failure (event-based, no time window)
        if (data.sealBlocked !== 'fills-unavailable') return { sealed: false, why: 'broker-available', meta: m }
        attestedMode = 'owner-attested-fills-unavailable'
      }
    }
    const tg = Array.isArray(data.targets) ? data.targets : targets
    for (const k of tg) {
      const q = await tx.get(r.store(k).limit(1))
      if (!q.empty) {
        // sec S-LOW1: a broker poll's refusal is its recorded outcome too
        const at = Number.isFinite(pollStartMs) ? pollStartMs : now()
        if (mode === 'broker' && newerOutcome(data, at)) tx.update(r.meta, { sealBlocked: 'not-empty', sealBlockedAt: new Date(at).toISOString(), sealBlockedAtMs: at })
        return { sealed: false, why: 'not-empty', meta: m }
      }
    }
    const keys = []
    if (mode === 'broker') for (const f of liveFills || []) for (const k of core.tombstoneKeysFor(uid, f)) keys.push(k)
    const groups = core.groupByShard(keys)
    const shardSnaps = new Map()
    for (const [shard] of groups) { const id = core.shardDocId(m.generation, shard); shardSnaps.set(id, await tx.get(r.tombs.doc(id))) }
    for (const [shard, ks] of groups) {
      const id = core.shardDocId(m.generation, shard)
      const cur = shardSnaps.get(id)
      const n = (cur && cur.exists && Array.isArray(cur.data().h) ? cur.data().h.length : 0) + ks.length
      // sec LOW-6: never stay 'sealing' silently — the refusal is recorded as a FAILED reset with its reason
      if (n > core.TOMBSTONE_MAX_PER_SHARD) {
        tx.update(r.meta, { state: 'failed', lastError: 'seal-tombstone-capacity' })
        return { sealed: false, why: 'tombstone-capacity', meta: { ...m, state: 'failed' } }
      }
    }
    const t = now()
    for (const [shard, ks] of groups) tx.set(r.tombs.doc(core.shardDocId(m.generation, shard)), { generation: m.generation, h: FieldValue.arrayUnion(...ks) }, { merge: true })
    const sealMode = mode === 'broker' ? 'broker-listed' : attestedMode
    // every seal establishes a FLAT boundary, on a recorded basis: a live broker read, a fresh brokerState read, or the
    // owner's explicit flat statement. A non-zero net of held (pre-boundary) fills is therefore window truncation, never
    // an open cycle; the only remaining risk (a wrong statement / a position opened at the last moment) is caught by
    // the live position check in tradovate.fills (positionMismatches).
    const boundaryBasis = mode === 'broker' ? 'broker-read' : attestedMode === 'owner-attested-fills-unavailable' ? 'fresh-brokerState' : 'owner-statement'
    // ruling 3: only a broker read (the seal poll's own /position/list, or a fresh brokerState) verifies the flat boundary
    const boundaryVerified = boundaryBasis === 'broker-read' || boundaryBasis === 'fresh-brokerState'
    // doc §22: the seal session — broker trade dates count only for a broker seal (the attested seal has none)
    const sess = core.sealSessionFor({
      sealAtMs: t,
      fillTradeDates: mode === 'broker' ? (liveFills || []).map((f) => f && f.tradeDate) : [],
      positionTradeDates: mode === 'broker' ? positionTradeDates || [] : [],
    })
    const sealSession = { tradeDate: sess.tradeDate, naiveTradeDate: sess.naiveTradeDate, nextOpenMs: sess.nextOpenMs, nextOpenAt: sess.nextOpenAt }
    const entry = {
      generation: m.generation, requestId: m.requestId, startedAt: data.startedAt, completedAt: new Date(t).toISOString(),
      stores: data.stores || null, positionBasis: data.positionBasis || null, positionBases: data.positionBases || [],
      sealMode, boundaryBasis, boundaryVerified, sealTradeDate: sealSession.tradeDate, sealedIdentities: mode === 'broker' ? (liveFills || []).length : 0,
    }
    // fin N1: a broker seal happened with the broker reporting FLAT — the boundary cut no open cycle
    tx.update(r.meta, { sealBlocked: null, sealBlockedAtMs: null, boundaryFlat: true, boundaryBasis, boundaryVerified, sealSession, state: 'done', sealAtMs: t, sealAt: new Date(t).toISOString(), sealMode, completedAt: entry.completedAt, log: [...(Array.isArray(data.log) ? data.log : []), entry].slice(-core.AUDIT_LOG_MAX) })
    return { sealed: true, meta: { ...m, state: 'done', sealAtMs: t, sealMode, boundaryBasis, boundaryVerified, sealSession: { tradeDate: sealSession.tradeDate, nextOpenMs: sealSession.nextOpenMs } } }
  })
}

// sec MEDIUM-1: the account poll of a SEALING reset could not list fills -> recorded (server-only, content-free) so the
// owner-attested seal can be accepted. It stays the latest outcome only until a later poll lists fills (that poll's
// seal attempt replaces sealBlocked with its own outcome, or seals) — ruling 4, no time window. Best-effort; never throws.
// sec S-LOW1 + LOW a (04bb334 review): a sealing reset's poll that LISTED fills records that outcome FIRST — before any
// other read of this poll, in its own transaction, independent of the seal attempt that follows (which may abort or
// throw): an earlier 'fills-unavailable' is then never the latest outcome any more.
// sec LOW b/c (04bb334 review): every recorded poll outcome carries the poll's START time (sealBlockedAtMs) and is
// written only when that start is not older than the stored one, so a slow poll committing late can never restore an
// older outcome over a newer one. -> true when nothing needed writing or the write committed, false when it failed.
const newerOutcome = (data, startMs) => !Number.isFinite(Number(data && data.sealBlockedAtMs)) || startMs >= Number(data.sealBlockedAtMs)
async function noteSealOutcome({ db, uid, outcome, startMs }) {
  try {
    const r = refs(db, uid)
    await db.runTransaction(async (tx) => {
      const s = await tx.get(r.meta)
      if (!s.exists || s.data().state !== 'sealing' || !newerOutcome(s.data(), startMs)) return
      tx.update(r.meta, { sealBlocked: outcome, sealBlockedAt: new Date(startMs).toISOString(), sealBlockedAtMs: startMs })
    })
    return true
  } catch { return false }
}
async function noteSealPollListed({ db, uid, startMs = Date.now() }) {
  return noteSealOutcome({ db, uid, outcome: 'fills-listed', startMs })
}
async function noteSealPollFailure({ db, uid, startMs = Date.now() }) {
  return noteSealOutcome({ db, uid, outcome: 'fills-unavailable', startMs })
}

// ---- the poll side: what accountFills may persist / return after a reset ------------------------------------------
// In-instance cache of tombstone shards: key `${uid}|${docId}` -> Set. A generation's shards never change after its
// reset is done, so the cache is safe; a new generation has new doc ids.
const shardCache = new Map()
const SHARD_CACHE_MAX = 64

// -> { reset: readMeta(...), tombstones: Set|null }. Throws when meta/reset cannot be read (caller fails closed).
async function loadResetState({ db, uid, fills }) {
  const r = refs(db, uid)
  const s = await r.meta.get()
  const reset = core.readMeta(s.exists ? s.data() : null)
  if (!reset.exists || reset.generation === 0) return { reset, tombstones: null }
  // only the shards the given fills can hit
  const shards = new Set()
  for (const f of fills || []) for (const k of core.candidateKeys(uid, f)) shards.add(core.shardOf(k))
  const set = new Set()
  for (const sh of shards) {
    const id = core.shardDocId(reset.generation, sh)
    const ck = `${uid}|${id}`
    let keys = reset.state === 'done' ? shardCache.get(ck) : undefined
    if (!keys) {
      const d = await r.tombs.doc(id).get()
      keys = new Set(d.exists && Array.isArray(d.data().h) ? d.data().h : [])
      if (reset.state === 'done') { if (shardCache.size >= SHARD_CACHE_MAX) shardCache.clear(); shardCache.set(ck, keys) }
    }
    for (const k of keys) set.add(k)
  }
  return { reset, tombstones: set }
}

function _shardCacheClear(uid) { for (const k of [...shardCache.keys()]) if (k.startsWith(uid + '|')) shardCache.delete(k) }
const sameReset = (a, b) => a.exists === b.exists && a.generation === b.generation && a.state === b.state && a.cutoffMs === b.cutoffMs && a.sealAtMs === b.sealAtMs
// the poll's position read: 'flat'|'open'|'unknown', or { state, tradeDates } (the position rows' broker trade dates,
// recorded into the seal session — doc §22)
const readPositions = (p) => (p && typeof p === 'object' ? { state: p.state === 'flat' || p.state === 'open' ? p.state : 'unknown', tradeDates: Array.isArray(p.tradeDates) ? p.tradeDates : [] } : { state: p === 'flat' || p === 'open' ? p : 'unknown', tradeDates: [] })

// The poll's persist step with the reset applied (tradovate.js persistAndUnionRawFills). persistFills is
// fills-store.persistFills (injected).
// -> { union, count, ok, paused?, reset (resetSummary | null), resetUnknown?, unresolved: [raw], quarantined: [raw] }
//   doc §22: after a SEALED reset only PROVEN-new fills are persisted and returned in `union` (the only input of the
//         round-trip pairing and the live position check); every persisted fill is re-classified on every read
//         (defence in depth). Unresolved / quarantined fills are returned as lists (never persisted, never paired).
//   S-M1: the creates run in TRANSACTIONS (one per page of up to 400, security N2) that re-read meta/reset and refuse
//         unless it is still exactly the state the filter used (a reset claimed meanwhile -> nothing is created: the
//         claim's write conflicts with this read); the returned union is filtered again with a meta/reset read taken
//         AFTER the persist.
//   F-H2: meta/reset unreadable -> resetUnknown: the caller answers "not connected" (never an empty, flat list).
// positions (optional): async () => 'flat'|'open'|'unknown'|{ state, tradeDates } — the poll's own read, used to SEAL.
// pollStartMs: when this poll started (before /fill/list was asked) — the ordering key of the recorded outcome
// importOff (§25, sec INFO-5): refuses while broker import is off. Tests of the DORMANT import-on flow pass false as a
// function argument (production callers pass nothing: the frozen policy decides).
async function pollFills({ db, uid, liveRaw, persistFills, nowMs = Date.now(), log = {}, FieldValue = null, positions = null, pollStartMs = nowMs, importOff = policy.importOff() }) {
  if (importOff) policy.assertImportAllowed()
  const error = typeof log.error === 'function' ? log.error.bind(log) : () => {}
  const unknown = (e) => { error('fills: reset state unreadable — no fills (fail closed)', { code: e && e.code }); return { union: [], count: 0, ok: false, resetUnknown: true, reset: null } }
  // this poll LISTED the fills (tradovate.fills calls it only after /fill/list + /order/list answered): recorded before
  // any other read (a no-op unless a reset is sealing). A failed write is not fatal; the code is logged.
  if (FieldValue && !(await noteSealPollListed({ db, uid, startMs: pollStartMs }))) error('fills: poll outcome not recorded', { code: 'seal-outcome-unrecorded' })
  let rs
  try { rs = await loadResetState({ db, uid, fills: liveRaw }) } catch (e) { return unknown(e) }
  // item 7: the first poll of a 'sealing' reset SEALS it — every identity the broker lists now is tombstoned
  if (rs.reset.exists && rs.reset.state === 'sealing' && FieldValue) {
    let pos = { state: 'unknown', tradeDates: [] }
    if (typeof positions === 'function') { try { pos = readPositions(await positions()) } catch { pos = { state: 'unknown', tradeDates: [] } } }
    try { await sealReset({ db, FieldValue, uid, mode: 'broker', liveFills: liveRaw, brokerPositions: pos.state, positionTradeDates: pos.tradeDates, pollStartMs }) } catch (e) { error('fills: seal failed', { code: e && e.code }) }
    _shardCacheClear(uid)
    try { rs = await loadResetState({ db, uid, fills: liveRaw }) } catch (e) { return unknown(e) }
  }
  const live = core.filterFillsAfterReset(uid, liveRaw, rs.reset, rs.tombstones)
  if (!core.persistAllowed(rs.reset)) return { union: live.kept, count: 0, ok: true, paused: 'reset', reset: core.resetSummary(rs.reset, live.dropped), unresolved: [], unresolvedBefore: [], quarantined: [] }
  const metaRef = refs(db, uid).meta
  const col = db.collection('users').doc(uid).collection('fills')
  // security N2: ONE transaction per page of new fills (meta/reset read once inside it, then every create) — the same
  // guarantee as one transaction per fill: a claim committed meanwhile conflicts with this read and the retry sees it
  const createMany = (page) => db.runTransaction(async (tx) => {
    const ms = await tx.get(metaRef)
    const m = core.readMeta(ms.exists ? ms.data() : null)
    if (!sameReset(m, rs.reset) || !core.persistAllowed(m)) return page.map(() => 'moved')
    const refsP = page.map((p) => col.doc(p.id))
    // sec L4: an attributed fill may already be stored under its LEGACY bare id (written before attribution existed,
    // perhaps older than the 30-day read window): the same fact (same time) is never stored a second time
    const bareRefs = page.map((p) => (p.id.includes('_') && p.data && p.data.id != null ? col.doc(String(p.data.id)) : null))
    const all = await tx.getAll(...refsP, ...bareRefs.filter(Boolean))
    const snaps = all.slice(0, refsP.length)
    const bareSnaps = new Map()
    let bi = refsP.length
    bareRefs.forEach((br, i) => { if (br) bareSnaps.set(i, all[bi++]) })
    return page.map((p, i) => {
      if (snaps[i].exists) return 'exists'
      const bs = bareSnaps.get(i)
      if (bs && bs.exists && core.tsMs(bs.data().timestamp) === core.tsMs(p.data.timestamp)) return 'exists'
      if (core.filterFillsAfterReset(uid, [p.data], m, rs.tombstones).kept.length !== 1) return 'moved'
      tx.create(refsP[i], p.data)
      return 'created'
    })
  })
  let out
  try {
    out = await persistFills(col, live.kept, { nowMs, log, createMany })
  } catch (e) {
    error('fills: persistence failed — falling back to live fills only', { code: e && e.code })
    out = { union: live.kept, count: 0, ok: false }
  }
  // the union leaves only through a meta/reset read taken AFTER the persist (a reset claimed during this poll moves
  // the cutoff: nothing from before it is ever returned as a draft)
  let rs2
  try { rs2 = await loadResetState({ db, uid, fills: [...(out.union || []), ...liveRaw] }) } catch (e) { return unknown(e) }
  // every persisted fill (the union) is re-classified with the meta/reset read AFTER the persist; the live list is
  // classified with the same state for the unresolved / quarantined lists (they were never persisted)
  const fin = core.filterFillsAfterReset(uid, out.union, rs2.reset, rs2.tombstones)
  const liveFin = sameReset(rs2.reset, rs.reset) ? live : core.filterFillsAfterReset(uid, liveRaw, rs2.reset, rs2.tombstones)
  // fin F-LOW: a fill that IS kept (e.g. stored proven-new, its live copy now without its account because its order rolled
  // out of /order/list) is never also reported unresolved / quarantined
  const keptIds = idn.identitySet(fin.kept)
  const notKept = (list) => list.filter((f) => !keptIds.has(f))
  const allUnresolved = notKept(idn.unionByIdentity(fin.unresolved, liveFin.unresolved))
  const quarantined = notKept(idn.unionByIdentity(fin.quarantined, liveFin.quarantined))
  // sec S-LOW2 / UX-M2 / UX-N1: unresolved fills whose broker time is BEFORE THE RESET STARTED (cutoffAt) are shown apart
  // (part of the erased records); fills between the start and the seal — trades made while the reset ran — stay in the
  // unresolved list. The classification is unchanged (both stay unresolved, unpersisted, unpaired)
  const startAt = rs2.reset && Number.isFinite(rs2.reset.cutoffMs) ? rs2.reset.cutoffMs : null
  const beforeReset = (f) => startAt != null && Number.isFinite(core.tsMs(f && f.timestamp)) && core.tsMs(f.timestamp) < startAt
  const unresolvedBefore = allUnresolved.filter(beforeReset)
  const unresolved = allUnresolved.filter((f) => !beforeReset(f))
  const dropped = {
    held: Math.max(fin.dropped.held, liveFin.dropped.held),
    tombstoned: Math.max(fin.dropped.tombstoned, liveFin.dropped.tombstoned),
    unresolved: unresolved.length, unresolvedBefore: unresolvedBefore.length, quarantined: quarantined.length,
  }
  const res = { ...out, union: fin.kept, reset: core.resetSummary(rs2.reset, dropped), unresolved, unresolvedBefore, quarantined }
  if (!core.persistAllowed(rs2.reset)) { res.paused = 'reset'; res.unresolved = []; res.unresolvedBefore = []; res.quarantined = [] }
  return res
}

module.exports = { preview, backupBegin, runReset, sealReset, noteSealPollFailure, noteSealPollListed, brokerState, writeBrokerState, loadResetState, pollFills, ResetError, _shardCache: shardCache }
