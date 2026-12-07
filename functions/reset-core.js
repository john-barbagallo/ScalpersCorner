// SERVER-SIDE TRADING-DATA RESET — the PURE rules (no firebase-admin, no network, no clock of its own). The impure
// handler is reset.js; the contract is docs/cockpit2/SERVER_RESET_ARCHITECTURE.md.
//
// What lives here, so it can be unit-tested exactly:
//   * the typed confirmation phrase + request validation (requestId shape, the generation and counts the owner saw)
//   * the recent-authentication check on the decoded ID token (auth_time)
//   * the targeted stores (users/<uid>/journal, shadow, fills — NOTHING else)
//   * the post-reset FILL FILTER the Tradovate poll applies (the SEAL boundary: tombstoned identities + seal time)
//   * the compact tombstone encoding (64-bit truncated SHA-256, sharded by its first hex digit)
//
// ADVISORY ONLY: nothing here reads, routes or changes an order. The reset deletes the app's own records; it never
// touches the broker, the Auth user, configuration, indicators or any other user's data.

const crypto = require('crypto')
const { normTradeDate, numId } = require('./fill-identity.js')

const RESET_PHRASE = 'ERASE ALL MY TRADING DATA'
// The ID token's auth_time (the moment the owner last ENTERED credentials, not the token refresh) must be this recent.
const RECENT_AUTH_MAX_SEC = 5 * 60
// A token whose auth_time is in the future by more than this is refused (clock tampering / bad token).
const AUTH_FUTURE_SKEW_SEC = 60
// The Shadow Ledger is append-only by LAW (docs/SHADOW_LEDGER_LAW.md rule 2). The reset may erase it ONLY once the
// amendment proposal (docs/cockpit2/SERVER_RESET_ARCHITECTURE.md §9) is adopted by the reviewer AND the owner. Until then it is KEPT.
// THE ONE SWITCH (financial review F-H3): flip only in a reviewed commit after that adoption.
const SHADOW_LEDGER_RESET_ADOPTED = false
// Every owner trading collection in the cloud (counted by the preview; the rules' generation gate covers all three).
const CLOUD_STORES = Object.freeze(['fills', 'journal', 'shadow'])
// The ONLY stores a reset deletes, in deletion order. Fills first: their tombstones are written in the same atomic
// batch as their deletes, so an interrupted reset never leaves an erased fill un-tombstoned.
const TARGET_STORES = Object.freeze(SHADOW_LEDGER_RESET_ADOPTED ? ['fills', 'journal', 'shadow'] : ['fills', 'journal'])
// Firestore allows 500 writes per batch; fills pages also carry up to TOMBSTONE_SHARDS shard updates.
const BATCH_DOCS = 400
const TOMBSTONE_SHARDS = 16 // first hex digit of the hash
const TOMBSTONE_MAX_PER_SHARD = 30000 // 16 B hex + overhead per entry -> < 700 KB per shard doc (limit 1 MiB)
const TOMBSTONE_MAX_TOTAL = TOMBSTONE_SHARDS * TOMBSTONE_MAX_PER_SHARD
// (review ruling B / item 7) There is NO time band any more. The boundary is the SEAL: after the deletes the reset waits
// in state 'sealing' until the already-credentialed account poll tombstones every fill identity the broker still lists
// and records sealAt + the SEAL SESSION (or, broker unavailable, the owner attests — ruling H).
// (the reviewer 2026-10-23 rulings 2–5, doc §22) A fill is NEVER new merely because its broker timestamp is >= sealAt (a
// pre-reset fill listed late with a forward-running broker clock would pass that). After a sealed reset a fill is
// imported only when it is PROVEN new (classifyAfterReset): not tombstoned, attributed to an account, broker timestamp
// >= the first 18:00 ET after the seal (the exchange session boundary) AND broker trade date > the seal session's trade
// date. Everything else is 'unresolved' (attributed, not proven) or 'quarantined' (no account) — never persisted, never
// paired, never counted, always shown.
// BROKER_FRESH_MS: the reset trusts a broker position read (users/<uid>/meta/brokerState, written by accountSnapshot)
// only when it is at most this old (ruling I — no new credential access in the reset function).
const BROKER_FRESH_MS = 2 * 60 * 1000
// (ruling 4) There is NO grace period for the owner-attested seal: it is accepted with a fresh 'flat' broker state only
// while meta/reset.sealBlocked === 'fills-unavailable' is the LATEST poll outcome (event-based — set by every poll that
// could not list fills, replaced by the outcome of any later poll that listed them). No expiry constant exists.
// A running reset holds a lease; a second call while the lease is live is rejected (409 reset-in-progress).
const LEASE_MS = 2 * 60 * 1000
// The content-free audit log kept in meta/reset (one entry per completed reset) is bounded.
const AUDIT_LOG_MAX = 100

const REQUEST_ID = /^erase-[0-9a-f]{16}$/
const nonNegInt = (v) => Number.isSafeInteger(v) && v >= 0

// Exact phrase; surrounding whitespace forgiven (same as the client), case and inner spacing are not.
function phraseMatches(p) {
  return typeof p === 'string' && p.trim() === RESET_PHRASE
}

// -> { ok: true, value } | { ok: false, error }
// body: { action: 'preview' } | { action: 'reset', phrase, requestId, confirmFlat?, expected: { generation, counts: { fills, journal[, shadow] } } }
// targets: the stores the reset deletes (every one of them needs a shown count)
function validateRequest(body, targets = TARGET_STORES) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'bad-request' }
  if (body.action === 'preview') return { ok: true, value: { action: 'preview' } }
  // §25 (fin MEDIUM): the server fingerprint the browser's backup is tied to (read-only, no recent sign-in needed)
  if (body.action === 'backup-begin') return { ok: true, value: { action: 'backup-begin' } }
  // the owner-attested SEAL (ruling H): the request id of the sealing reset + the explicit separate statement
  if (body.action === 'seal') {
    if (typeof body.requestId !== 'string' || !REQUEST_ID.test(body.requestId)) return { ok: false, error: 'bad-request-id' }
    if (body.attestBrokerUnavailableFlat !== true) return { ok: false, error: 'attestation-required' }
    return { ok: true, value: { action: 'seal', requestId: body.requestId } }
  }
  if (body.action !== 'reset') return { ok: false, error: 'bad-request' }
  if (!phraseMatches(body.phrase)) return { ok: false, error: 'wrong-phrase' }
  if (typeof body.requestId !== 'string' || !REQUEST_ID.test(body.requestId)) return { ok: false, error: 'bad-request-id' }
  const e = body.expected
  if (!e || typeof e !== 'object' || !nonNegInt(e.generation) || !e.counts || typeof e.counts !== 'object') return { ok: false, error: 'bad-expected' }
  const counts = {}
  for (const k of targets) {
    if (!nonNegInt(e.counts[k])) return { ok: false, error: 'bad-expected' }
    counts[k] = e.counts[k]
  }
  // expected.targets: the stores the owner was SHOWN as erased (from the preview). Checked against the server's own
  // targets by sameTargets — a client built with a different Shadow Ledger switch is refused, never half-trusted.
  const shownTargets = Array.isArray(e.targets) && e.targets.every((k) => typeof k === 'string') ? [...e.targets] : null
  // §25 backup-first (no decline bypass): every reset request carries the owner's VERIFIED backup — the SHA-256 of the
  // exact file the browser saved and read back, and the document counts it holds per cloud store. The server compares
  // the counts with its own live counts before anything is claimed (reset.js) and records the hash in the audit entry.
  // (required by reset.js for every run that claims and deletes — new or resumed; an idempotent answer for a finished
  // or sealing reset deletes nothing and needs none). A backup that is present but malformed is refused here.
  const backup = body.backup == null ? null : validBackup(body.backup)
  if (body.backup != null && !backup) return { ok: false, error: 'bad-backup' }
  // confirmFlat: the owner stated in the UI that no position is open (used only when the broker cannot tell — F-M2)
  return { ok: true, value: { action: 'reset', requestId: body.requestId, confirmFlat: body.confirmFlat === true, backup, expected: { generation: e.generation, counts, targets: shownTargets } } }
}

// { sha256: 64 lowercase hex, fingerprint: 64 lowercase hex (from backup-begin), counts: { <every cloud store>: non-negative
//   integer }, verified: true } -> normalized | null
const SHA256_HEX = /^[0-9a-f]{64}$/
function validBackup(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return null
  if (b.verified !== true || typeof b.sha256 !== 'string' || !SHA256_HEX.test(b.sha256)) return null
  if (typeof b.fingerprint !== 'string' || !SHA256_HEX.test(b.fingerprint)) return null
  if (!b.counts || typeof b.counts !== 'object' || Array.isArray(b.counts)) return null
  const counts = {}
  for (const k of CLOUD_STORES) { if (!nonNegInt(b.counts[k])) return null; counts[k] = b.counts[k] }
  return { sha256: b.sha256, fingerprint: b.fingerprint, counts }
}

// §25 (fin MEDIUM) the CONTENT fingerprint of the erased stores: SHA-256 over every document's path and SERVER update
// time, sorted. Any write after it was taken that changes a document (an edit, a delete, an add) changes it, so a
// backup read after the fingerprint holds exactly what a claim with an equal fingerprint erases.
// docs: [{ store, id, updateTime: { seconds, nanoseconds } }]
function storeFingerprint(docs) {
  const crypto = require('crypto')
  const lines = (docs || []).map((d) => `${d.store}/${d.id}@${d.updateTime.seconds}.${String(d.updateTime.nanoseconds).padStart(9, '0')}`).sort()
  return crypto.createHash('sha256').update(lines.join('\n')).digest('hex')
}
// -> the cloud stores whose live count differs from the backup's (empty = the backup holds exactly what exists now)
function backupMismatches(backup, liveCounts) {
  return CLOUD_STORES.filter((k) => !backup || !liveCounts || backup.counts[k] !== liveCounts[k])
}

// The targets the owner saw equal the server's (order-insensitive, no duplicates). Missing = mismatch.
function sameTargets(shown, targets = TARGET_STORES) {
  if (!Array.isArray(shown)) return false
  const a = [...new Set(shown)].sort(), b = [...new Set(targets)].sort()
  return a.length === shown.length && a.length === b.length && a.every((k, i) => k === b[i])
}

// Recent authentication: auth_time (seconds) is when the owner last signed in / re-authenticated. A refreshed token
// keeps the OLD auth_time, so a long-open tab cannot authorise a reset without the password being entered again.
// -> { ok: true } | { ok: false, error: 'reauth-required' }
function checkRecentAuth(decoded, nowMs, maxAgeSec = RECENT_AUTH_MAX_SEC) {
  const t = decoded && decoded.auth_time
  if (!Number.isFinite(t)) return { ok: false, error: 'reauth-required' }
  const nowSec = Math.floor(nowMs / 1000)
  if (t > nowSec + AUTH_FUTURE_SKEW_SEC) return { ok: false, error: 'reauth-required' }
  if (nowSec - t > maxAgeSec) return { ok: false, error: 'reauth-required' }
  return { ok: true }
}

// The meta/reset document as the rest of the code sees it. A missing doc is generation 0 (never reset).
function readMeta(data) {
  if (!data || typeof data !== 'object') return { exists: false, generation: 0, state: 'none' }
  const generation = nonNegInt(data.generation) ? data.generation : 0
  const state = data.state === 'running' || data.state === 'sealing' || data.state === 'done' || data.state === 'failed' ? data.state : 'failed'
  return {
    exists: true, generation, state,
    requestId: typeof data.requestId === 'string' ? data.requestId : null,
    cutoffMs: Number.isFinite(data.cutoffMs) ? data.cutoffMs : null,
    sealAtMs: Number.isFinite(data.sealAtMs) ? data.sealAtMs : null,
    sealMode: typeof data.sealMode === 'string' ? data.sealMode : null,
    // doc §22: the seal session (trade date + the next 18:00 ET after the seal) and how the flat boundary is known
    sealSession: readSealSession(data.sealSession),
    boundaryBasis: typeof data.boundaryBasis === 'string' ? data.boundaryBasis : null,
    boundaryVerified: data.boundaryVerified === true,
    leaseUntilMs: Number.isFinite(data.leaseUntilMs) ? data.leaseUntilMs : 0,
    leaseId: typeof data.leaseId === 'string' ? data.leaseId : null,
    // every request id that already completed a reset (security review S-L3: never accepted again as a NEW reset)
    logIds: Array.isArray(data.log) ? data.log.map((e) => e && e.requestId).filter((x) => typeof x === 'string') : [],
  }
}

// What a reset call may do given the current meta/reset (decided INSIDE the claim transaction).
// -> { kind: 'new' } | { kind: 'resume' } | { kind: 'already-done' } | { kind: 'reject', error }
//   new           no reset running: the expected generation must equal the current one (stale preview -> reject)
//   resume        a reset of THIS generation is running (lease expired) or failed: continue it — same generation,
//                 same cutoff. A different requestId may resume a FAILED one (the owner re-confirmed); a running one
//                 with a live lease is never joined concurrently.
//   already-done  the same requestId already completed: idempotent, nothing is deleted again
function decideClaim(meta, req, nowMs) {
  const m = meta
  if (m.exists && m.state === 'done' && m.requestId === req.requestId) return { kind: 'already-done' }
  // an OLDER finished reset's request id replayed: refused, never a silent new reset (S-L3)
  if (m.exists && (m.logIds || []).includes(req.requestId)) return { kind: 'reject', error: 'request-replayed' }
  // the deletes are done and verified; the reset waits for its SEAL (the account poll, or the owner's attestation)
  if (m.exists && m.state === 'sealing') return m.requestId === req.requestId ? { kind: 'sealing' } : { kind: 'reject', error: 'reset-sealing' }
  if (m.exists && (m.state === 'running' || m.state === 'failed')) {
    if (m.state === 'running' && m.leaseUntilMs > nowMs) return { kind: 'reject', error: 'reset-in-progress' }
    if (m.requestId === req.requestId) return { kind: 'resume' }
    if (req.expected.generation !== m.generation) return { kind: 'reject', error: 'stale-preview' }
    return { kind: 'resume' }
  }
  if (req.expected.generation !== m.generation) return { kind: 'reject', error: 'stale-preview' }
  return { kind: 'new' }
}

// The owner confirmed the counts they SAW. More records now than shown -> refuse (they would erase what they never
// saw). Fewer is fine (already gone). -> [store keys that grew]
function grewSince(expectedCounts, nowCounts, targets = TARGET_STORES) {
  return targets.filter((k) => Number.isSafeInteger(nowCounts[k]) && nowCounts[k] > expectedCounts[k])
}

// ---- fills: cutoff + tombstones -----------------------------------------------------------------------------------
// Broker timestamp -> epoch ms, or NaN when unreadable.
function tsMs(ts) {
  if (ts == null || ts === '') return NaN
  const n = typeof ts === 'number' ? ts : Date.parse(String(ts))
  return Number.isFinite(n) ? n : NaN
}

// Tombstone key of one fill fact: the first 16 hex digits of SHA-256(uid | account | fill id | timestamp ms).
//   * uid salts it (no cross-user correlation) — the stored value reveals nothing about the fill
//   * account: the fill's broker account id when the record carries one, '' otherwise (production fills today carry
//     none — see doc §6.3); the filter checks BOTH the account-scoped and the account-less key (conservative)
//   * timestamp: a broker that re-used a fill id for a NEW fill (different time) is not suppressed by the old one
// Not reversible to a price/qty/side: those are not in the hash input.
function tombstoneKey(uid, fill, { account } = {}) {
  const acct = account === undefined ? (fill && fill.accountId != null ? String(fill.accountId) : '') : String(account)
  const t = tsMs(fill && fill.timestamp)
  const tPart = Number.isFinite(t) ? String(t) : 'ts?' + String(fill && fill.timestamp)
  return crypto.createHash('sha256').update(`${uid}|${acct}|${String(fill && fill.id)}|${tPart}`).digest('hex').slice(0, 16)
}
const shardOf = (key) => key.slice(0, 1)
const shardDocId = (generation, shard) => `g${generation}-${shard}`

const hasAccount = (f) => Boolean(f) && numId(f.accountId) != null
// The key a STORED / SEALED fill identity is tombstoned under (ruling C): account-scoped when its account is known (the
// same fill id on two accounts = two tombstones), the account-less (legacy) key otherwise.
// sec L3 / fin L4: an ATTRIBUTED identity is ALSO tombstoned under an "attributed, any account" key, so the same fill
// arriving later WITHOUT its account (its order rolled out of /order/list) is still held. That key lives in its own hash
// domain ('#attr'), so it never matches another account's attributed fill: the same id + time on two accounts stays
// two facts (ruling C).
const ATTR = '#attr'
function tombstoneKeysFor(uid, fill) {
  return hasAccount(fill) ? [tombstoneKey(uid, fill), tombstoneKey(uid, fill, { account: ATTR })] : [tombstoneKey(uid, fill, { account: '' })]
}
// The keys a LIVE fill is checked against: attributed -> its own account-scoped key + the legacy account-less key;
// unattributed -> the account-less key + the "attributed, any account" key.
function candidateKeys(uid, fill) {
  return hasAccount(fill)
    ? [tombstoneKey(uid, fill), tombstoneKey(uid, fill, { account: '' })]
    : [tombstoneKey(uid, fill, { account: '' }), tombstoneKey(uid, fill, { account: ATTR })]
}

const signedQty = (f) => { const q = Number(f && f.qty) || 0; return /sell/i.test(String((f && (f.action || f.side)) || '')) ? -q : q }

// The LIVE POSITION CHECK (replaces the earlier cut detection). Every seal starts the post-boundary stream FLAT (broker
// read, fresh brokerState, or the owner's explicit statement), so a non-zero net of held, pre-boundary fills is only
// Tradovate's window truncation and is ignored. The remaining risk — a wrong owner statement, a position opened at the
// last moment, a fill not yet listed — shows as a difference between the running net of POST-BOUNDARY fills and the
// broker's LIVE net position. Per account + contract (a contract with an unattributed post-boundary fill is compared as a
// whole). Computed per poll from live data; nothing is stored. -> [contractId, ...] that do not match
// fills: the post-boundary fills (the poll's kept union); positions: /position/list rows { accountId, contractId, netPos }
function positionMismatches(fills, positions) {
  const acct = (v) => (numId(v) != null ? String(numId(v)) : null)
  const fillNet = new Map(), brokerNet = new Map(), unattributed = new Set(), contracts = new Set()
  const add = (m, k, n) => m.set(k, (m.get(k) || 0) + n)
  for (const f of fills || []) {
    if (!f || f.contractId == null) continue
    const c = String(f.contractId); contracts.add(c)
    const a = acct(f.accountId)
    if (a == null) unattributed.add(c)
    else add(fillNet, `${a}|${c}`, signedQty(f))
    add(fillNet, `*|${c}`, signedQty(f))
  }
  for (const p of positions || []) {
    if (!p || p.contractId == null) continue
    const c = String(p.contractId), n = Number(p.netPos) || 0
    if (n !== 0) contracts.add(c)
    const a = acct(p.accountId)
    if (a != null) add(brokerNet, `${a}|${c}`, n)
    add(brokerNet, `*|${c}`, n)
  }
  const out = []
  for (const c of contracts) {
    if (unattributed.has(c)) { if ((fillNet.get(`*|${c}`) || 0) !== (brokerNet.get(`*|${c}`) || 0)) out.push(c); continue }
    const accounts = new Set()
    for (const k of [...fillNet.keys(), ...brokerNet.keys()]) { const [a, cc] = k.split('|'); if (cc === c && a !== '*') accounts.add(a) }
    if ([...accounts].some((a) => (fillNet.get(`${a}|${c}`) || 0) !== (brokerNet.get(`${a}|${c}`) || 0))) out.push(c)
  }
  return out.map((c) => (Number.isFinite(Number(c)) ? Number(c) : c))
}
// Whether the live position check runs: ALWAYS after a sealed reset (fin F-MEDIUM on f33293e: the earlier
// 'outside-window' skip turned it off at seal + 30 days while a carry-in closing fill was still in the read window, so a
// phantom trade was paired and counted). The FP8 case — a position's entry has left the 30-day read window while its exit
// is still in it — is then a FALSE mismatch: fail-closed (that contract withheld, counts unverified, visible), and it
// lasts only as long as the position was held (until that exit leaves the window as well). -> 'check' | 'no-seal'
function positionCheckPlan(sealMs) {
  return Number.isFinite(sealMs) ? 'check' : 'no-seal'
}

// While ANY contract mismatches, withhold EVERY draft and the open position (fin LOW-1 on 04bb334): the round-trip
// pairing works across contracts and accounts, so an orphan leg on one contract can mispair another contract's drafts.
// Only called after a sealed reset (a never-reset owner never has a mismatch list). built = buildRoundTripDrafts(...).
// -> { drafts, openPosition, withheld, withheldAll }
function withholdOpenCycles(built, contracts) {
  if (!(contracts || []).length) return { drafts: built.drafts, openPosition: built.openPosition, withheld: 0, withheldAll: false }
  return { drafts: [], openPosition: null, withheld: built.drafts.length + (built.openPosition ? 1 : 0), withheldAll: true }
}

// Group tombstone keys by shard -> Map(shard -> [keys])
function groupByShard(keys) {
  const m = new Map()
  for (const k of keys) { const s = shardOf(k); if (!m.has(s)) m.set(s, []); m.get(s).push(k) }
  return m
}

// ---- the exchange session (doc §22) — calendar-free, DST-correct (Intl, America/New_York) ------------------------
// CME ES: a mandatory daily maintenance halt 17:00–18:00 ET (and the weekend close); a new exchange session — a new
// trade date — opens at 18:00 ET. Nothing here knows holidays: the classification needs BOTH an instant after the next
// 18:00 ET AND a later broker trade date, so a holiday-shifted trade date can only delay a fill's proof, never fake it.
const ET_FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
const SESSION_OPEN_HOUR_ET = 18
function etWall(ms) {
  const p = {}
  for (const x of ET_FMT.formatToParts(new Date(ms))) p[x.type] = x.value
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour) % 24, min: Number(p.minute), s: Number(p.second) }
}
const ymd = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
// the ET calendar day of the naive trade date: the ET date if the ET wall time is before 18:00, else the next date
function naiveTradeDay(ms) {
  const w = etWall(ms)
  const next = w.h >= SESSION_OPEN_HOUR_ET
  const u = new Date(Date.UTC(w.y, w.m - 1, w.d + (next ? 1 : 0)))
  return { y: u.getUTCFullYear(), m: u.getUTCMonth() + 1, d: u.getUTCDate() }
}
// -> 'YYYY-MM-DD' (null for an unreadable instant)
function naiveTradeDate(ms) {
  if (!Number.isFinite(ms)) return null
  const t = naiveTradeDay(ms)
  return ymd(t.y, t.m, t.d)
}
// The first instant STRICTLY after ms at which the ET wall time is 18:00:00.000 (= 18:00 ET on the naive trade date's
// calendar day). 18:00 is never inside a DST gap / fold (those are at 02:00), so exactly one UTC offset (-4 h EDT or
// -5 h EST) reads 18:00 on that day. -> epoch ms | NaN
function nextSessionOpenMs(ms) {
  if (!Number.isFinite(ms)) return NaN
  const t = naiveTradeDay(ms)
  for (const off of [4, 5]) {
    const cand = Date.UTC(t.y, t.m - 1, t.d, SESSION_OPEN_HOUR_ET + off)
    const w = etWall(cand)
    if (w.y === t.y && w.m === t.m && w.d === t.d && w.h === SESSION_OPEN_HOUR_ET && w.min === 0 && w.s === 0 && cand > ms) return cand
  }
  return NaN
}
const maxDate = (dates) => dates.filter((d) => typeof d === 'string').reduce((a, b) => (a == null || b > a ? b : a), null)
// The SEAL SESSION recorded in meta/reset at every seal (in the seal transaction):
//   tradeDate   the MAX of the naive ET trade date of sealAt and every broker trade date seen AT THE SEAL (the fills the
//               broker listed and the position rows it returned — broker seal only; an attested seal uses the naive one)
//   nextOpenMs  the first 18:00 ET strictly after sealAt
// fillTradeDates / positionTradeDates: raw broker values ({year,month,day} or 'YYYY-MM-DD'); malformed ones are ignored
function sealSessionFor({ sealAtMs, fillTradeDates = [], positionTradeDates = [] }) {
  const naive = naiveTradeDate(sealAtMs)
  const broker = [...fillTradeDates, ...positionTradeDates].map(normTradeDate)
  const tradeDate = maxDate([naive, ...broker])
  const nextOpenMs = nextSessionOpenMs(sealAtMs)
  return { tradeDate, naiveTradeDate: naive, nextOpenMs, nextOpenAt: Number.isFinite(nextOpenMs) ? new Date(nextOpenMs).toISOString() : null }
}
function readSealSession(s) {
  if (!s || typeof s !== 'object') return null
  const tradeDate = normTradeDate(s.tradeDate)
  if (!tradeDate || !Number.isFinite(s.nextOpenMs)) return null
  return { tradeDate, nextOpenMs: s.nextOpenMs }
}
// The session a DONE reset is classified against: the recorded one; a done reset sealed before §22 (sealAt only — never
// in production) gets the naive session of its sealAt; nothing readable -> null (every attributed fill unresolved).
function effectiveSealSession(reset) {
  if (!reset || reset.state !== 'done') return null
  if (reset.sealSession) return reset.sealSession
  if (Number.isFinite(reset.sealAtMs)) { const s = sealSessionFor({ sealAtMs: reset.sealAtMs }); return s.tradeDate && Number.isFinite(s.nextOpenMs) ? { tradeDate: s.tradeDate, nextOpenMs: s.nextOpenMs } : null }
  return null
}

// The PROVEN-NEW classification of one fill after a SEALED reset (doc §22, review rulings 2/3/5). session:
// effectiveSealSession(reset). -> 'tombstoned' | 'quarantined' | 'unresolved' | 'new'
//   tombstoned   one of its identity keys was recorded at the reset / the seal: an old fact, held entirely
//   quarantined  no attributable account (fill-identity: missing / ambiguous / disagreeing order join) — never guessed
//                into an account (ruling 5); classified normally once the join succeeds
//   new          PROVEN: broker timestamp readable and >= session.nextOpenMs AND broker trade date readable and >
//                session.tradeDate. Two independent broker fields and the exchange session boundary: a fill executed
//                before the seal passes only if the broker clock runs >= 1 hour ahead (the 17:00–18:00 ET halt) AND the
//                exchange labels it a later session than any session the broker reported at the seal.
//   unresolved   attributed but not proven: the seal session, an unreadable timestamp or trade date, no session
function classifyAfterReset(uid, f, session, tombstones) {
  if (tombstones && candidateKeys(uid, f).some((k) => tombstones.has(k))) return 'tombstoned'
  if (!hasAccount(f)) return 'quarantined'
  if (!session) return 'unresolved'
  const t = tsMs(f && f.timestamp)
  const td = normTradeDate(f && f.tradeDate)
  return Number.isFinite(t) && t >= session.nextOpenMs && td != null && td > session.tradeDate ? 'new' : 'unresolved'
}

// The post-reset filter (doc §22). reset: readMeta(...) | null; tombstones: Set of keys of the CURRENT generation.
//   no reset ever (meta absent, generation 0)  -> every fill kept: a never-reset owner's behaviour is UNCHANGED (legacy
//                                                stored fills carry no account, so quarantine would hide them all)
//   running / sealing / failed                 -> every fill held (nothing persisted, nothing offered, no lists)
//   done                                       -> only PROVEN-new fills are kept; unresolved / quarantined are returned
//                                                as lists for the account panel (never persisted, paired or counted)
// -> { kept, unresolved, quarantined, dropped: { held, tombstoned, unresolved, quarantined } } (dropped: counts only)
function filterFillsAfterReset(uid, fills, reset, tombstones) {
  const dropped = { held: 0, tombstoned: 0, unresolved: 0, quarantined: 0 }
  const list = Array.isArray(fills) ? fills : []
  if (!reset || !reset.exists || reset.generation === 0) return { kept: list.slice(), unresolved: [], quarantined: [], dropped }
  if (reset.state !== 'done') { dropped.held = list.length; return { kept: [], unresolved: [], quarantined: [], dropped } }
  const session = effectiveSealSession(reset)
  const kept = [], unresolved = [], quarantined = []
  for (const f of list) {
    const c = classifyAfterReset(uid, f, session, tombstones)
    if (c === 'new') kept.push(f)
    else if (c === 'unresolved') { unresolved.push(f); dropped.unresolved++ } else if (c === 'quarantined') { quarantined.push(f); dropped.quarantined++ } else dropped.tombstoned++
  }
  return { kept, unresolved, quarantined, dropped }
}

// Exact tombstone capacity BEFORE anything is claimed (S-L6): every key the fills would add (tombstoneKeysFor: two for
// an attributed identity, one for an unattributed one), on top of what the generation's shards already hold. -> { ok, worst } (worst = fullest shard after)
function tombstoneCapacity(uid, fills, existingSizes = new Map(), generation) {
  const sizes = new Map()
  for (const [id, n] of existingSizes) sizes.set(id, n)
  let total = 0
  for (const f of fills || []) {
    for (const k of tombstoneKeysFor(uid, f)) {
      const id = shardDocId(generation, shardOf(k))
      sizes.set(id, (sizes.get(id) || 0) + 1)
      total++
    }
  }
  let worst = 0
  for (const n of sizes.values()) worst = Math.max(worst, n)
  return { ok: worst <= TOMBSTONE_MAX_PER_SHARD && total <= TOMBSTONE_MAX_TOTAL, worst, total }
}

// What the poll tells the client about a reset (F-H1 / F-M4, doc §22): counts and codes only (the minimal unresolved /
// quarantined lists are added by tradovate.fills). heldUntil = the seal; sealSession = { tradeDate, nextOpenAt }: fills
// of the seal session are never imported automatically, and that trade date never has verified broker counts.
// boundaryVerified: false when the flat boundary rests on the owner's statement alone (never presented as verified).
// While the reset is not sealed heldUntil / sealSession are null (the client then treats "today" as blocked).
function resetSummary(reset, dropped) {
  if (!reset || !reset.exists || reset.generation === 0) return null
  const cut = Number.isFinite(reset.cutoffMs) ? reset.cutoffMs : null
  const done = reset.state === 'done'
  const seal = done && Number.isFinite(reset.sealAtMs) ? reset.sealAtMs : null
  const s = effectiveSealSession(reset)
  const d = dropped || {}
  return {
    generation: reset.generation, state: reset.state, sealMode: reset.sealMode || null,
    cutoffAt: cut == null ? null : new Date(cut).toISOString(),
    heldUntil: seal == null ? null : new Date(seal).toISOString(),
    sealSession: s ? { tradeDate: s.tradeDate, nextOpenAt: new Date(s.nextOpenMs).toISOString() } : null,
    boundaryBasis: done ? reset.boundaryBasis || null : null,
    boundaryVerified: done && reset.boundaryVerified === true,
    filtered: (d.held || 0) + (d.tombstoned || 0) + (d.unresolved || 0) + (d.unresolvedBefore || 0) + (d.quarantined || 0),
    unresolvedCount: d.unresolved || 0,
    unresolvedBeforeCount: d.unresolvedBefore || 0,
    quarantinedCount: d.quarantined || 0,
  }
}

// The position state the reset may rely on (ruling I): users/<uid>/meta/brokerState { state: 'flat'|'open', atMs },
// written only by the already-credentialed accountSnapshot. -> 'flat' | 'open' | 'unknown' (absent, stale, damaged)
function brokerPositionState(doc, nowMs, freshMs = BROKER_FRESH_MS) {
  if (!doc || (doc.state !== 'flat' && doc.state !== 'open') || !Number.isFinite(doc.atMs)) return 'unknown'
  if (nowMs - doc.atMs > freshMs || doc.atMs - nowMs > 60000) return 'unknown'
  return doc.state
}

// Whether the poll may PERSIST fills now: never while a reset is running or failed (it would write into a store
// being erased); always when no reset ever happened.
function persistAllowed(reset) {
  return !reset || !reset.exists || reset.state === 'done'
}

// Content-free per-store result row.
function storeRow(key, { before = null, deleted = 0, after = null, status, reason = null }) {
  return { key, before: nonNegInt(before) ? before : null, deleted: nonNegInt(deleted) ? deleted : 0, after: nonNegInt(after) ? after : null, status, reason }
}

module.exports = {
  RESET_PHRASE, RECENT_AUTH_MAX_SEC, AUTH_FUTURE_SKEW_SEC, TARGET_STORES, CLOUD_STORES, SHADOW_LEDGER_RESET_ADOPTED, BATCH_DOCS, TOMBSTONE_SHARDS,
  TOMBSTONE_MAX_PER_SHARD, TOMBSTONE_MAX_TOTAL, BROKER_FRESH_MS, LEASE_MS, AUDIT_LOG_MAX, brokerPositionState,
  phraseMatches, validateRequest, validBackup, backupMismatches, storeFingerprint, sameTargets, checkRecentAuth, readMeta, decideClaim, grewSince,
  tsMs, tombstoneKey, tombstoneKeysFor, candidateKeys, positionMismatches, positionCheckPlan, withholdOpenCycles, shardOf, shardDocId, groupByShard, filterFillsAfterReset, persistAllowed, storeRow,
  tombstoneCapacity, resetSummary,
  naiveTradeDate, nextSessionOpenMs, sealSessionFor, effectiveSealSession, classifyAfterReset, normTradeDate, hasAccount,
}
