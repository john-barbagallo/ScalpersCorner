// F2 — Tradovate ACCOUNT-READ core. PURE (no network, no secrets, no firebase). The security-critical
// logic lives here so it is unit-testable: the READ-ONLY WALL, the token-renewal manager, fill dedupe, and
// the auth-gate check. Consumed by tradovate.js (network) and index.js (routes). CommonJS.

// The ONLY Tradovate REST paths this codebase may touch — all GET reads. There is deliberately NO
// order-placement / modification / cancellation / liquidation path anywhere. (ADVISORY-ONLY law.)
const READ_ENDPOINTS = [
  '/account/list',
  '/cashBalance/list',
  '/position/list',
  '/fill/list',
  '/order/list',
  '/orderVersion/list',
  '/contract/item',
];

// Anything that could mutate an account or route/alter an order is FORBIDDEN — matched defensively so a
// stray SDK snippet can never smuggle a write path through. Method-agnostic (some Tradovate reads are POST;
// the wall is about the ENDPOINT, not the verb).
const WRITE_DENY_RE = /(place|cancel|modif|liquidat|order\/(place|cancel|modify|item)|oso|oco|command|risk|admin|delete|create|update|amend|flatten|close.?position)/i;

// Throw unless pathAndQuery is a known READ endpoint AND matches no write pattern. Every network read goes
// through this — it is the single choke point that makes the read-only wall real.
function assertReadOnly(pathAndQuery) {
  const p = String(pathAndQuery || '').split('?')[0].toLowerCase()
  if (!p) throw new Error('READ-ONLY WALL: empty path')
  if (WRITE_DENY_RE.test(p)) throw new Error('READ-ONLY WALL: refused non-read endpoint "' + p + '"')
  const ok = READ_ENDPOINTS.some((e) => p === e.toLowerCase())
  if (!ok) throw new Error('READ-ONLY WALL: "' + p + '" is not on the read allowlist')
  return p
}

// Token expiry with a safety skew (renew a couple minutes early). expiresAtMs may be 0/null (never fetched).
function isTokenExpired(expiresAtMs, now, skewMs = 120000) {
  return !expiresAtMs || now >= expiresAtMs - skewMs
}

// Server-side token-renewal manager. authFn() -> { accessToken, expiresAtMs } (injected, so this is testable
// without network). Caches the token in-instance and re-authenticates only when expired.
function makeTokenManager(authFn, skewMs = 120000) {
  let cache = { accessToken: null, expiresAtMs: 0 }
  return {
    async get(now) {
      const t = now == null ? Date.now() : now
      if (cache.accessToken && !isTokenExpired(cache.expiresAtMs, t, skewMs)) return cache.accessToken
      const fresh = await authFn()
      cache = { accessToken: fresh.accessToken, expiresAtMs: fresh.expiresAtMs }
      return cache.accessToken
    },
    peek() { return { ...cache } },
    reset() { cache = { accessToken: null, expiresAtMs: 0 } },
  }
}

// Firebase-auth gate: the verified caller uid must equal the single allowed cockpit uid.
function isAuthorizedUid(uid, allowedUid) {
  return !!uid && !!allowedUid && uid === allowedUid
}

// Map a raw Tradovate fill -> a journal DRAFT (never a final entry). No grade/outcome — the owner annotates and
// confirms before it becomes a journal entry.
function mapFillToDraft(fill, contractName) {
  return {
    source: 'tradovate-fill',
    fillId: fill.id,
    ts: fill.timestamp,
    instrument: contractName || (fill.contractId != null ? 'contract#' + fill.contractId : ''),
    contractId: fill.contractId,
    side: /sell/i.test(fill.action || '') ? 'sell' : 'buy',
    qty: Number(fill.qty) || 0,
    price: Number(fill.price) || 0,
    draft: true,
  }
}

// Drop fills already imported (by fill id) and any intra-batch duplicates. importedFillIds = ids already in
// the journal. Returns the still-importable fills in input order.
function dedupeFills(fills, importedFillIds) {
  const seen = new Set(importedFillIds || [])
  const local = new Set()
  const out = []
  for (const f of fills || []) {
    const id = f && f.id
    if (id == null) continue
    if (seen.has(id) || local.has(id)) continue
    local.add(id)
    out.push(f)
  }
  return out
}

// ---- raw-fill persistence helpers (E.5). PURE — the impure Firestore read/write lives in tradovate.js. ----

// The RAW fill fields we persist (users/{uid}/fills/{fillId}) — the immutable facts, pre-derivation. A doc
// missing any of these is NOT written: a partial fill can never be updated later (delete is denied), so a
// bad row would be permanent. Skip + log loudly instead.
const RAW_FILL_FIELDS = ['id', 'contractId', 'action', 'qty', 'price', 'timestamp']
function isCompleteFill(f) {
  if (!f || typeof f !== 'object') return false
  return f.id != null
    && f.contractId != null
    && typeof f.action === 'string' && f.action.length > 0
    && Number.isFinite(Number(f.qty))
    && Number.isFinite(Number(f.price))
    && f.timestamp != null && f.timestamp !== ''
}

// Bound the persisted-fills READ to a rolling window instead of the whole (append-only, ever-growing)
// collection — the poll re-reads on a 5-min timer, so an unbounded read would climb toward the Firestore
// free-read tier over months. A fill older than this window cannot belong to an unconfirmed round-trip.
// INVARIANT: this window must be >> Tradovate's live /fill/list window (~24h) so every live fill is always
// within the read — the write dedupe relies on it. (Even if that assumption ever broke, the per-fill
// create+benign-already-exists write below is collision-proof anyway.)
const FILLS_READ_WINDOW_DAYS = 30
function fillsReadCutoff(nowMs, windowDays = FILLS_READ_WINDOW_DAYS) {
  return new Date(nowMs - windowDays * 86400000).toISOString()
}

// A Firestore "document already exists" error from a create(). Treated as a BENIGN no-op success: the fill is
// an immutable fact already stored (a concurrent poll/tab, or one just outside the read window) — re-creating
// it is neither needed nor allowed. This keeps the strict never-rewrite guarantee (unlike set()) while being
// collision-proof (unlike an atomic batch that fails whole, or create() + a fragile window assumption).
function isAlreadyExists(e) {
  return !!e && (e.code === 6 || e.code === 'already-exists' || /already exists/i.test(String((e && e.message) || '')))
}

// Persistence HEALTH verdict (pure) — best-effort persistence fails only to server logs, so a rules/IAM/read
// problem would silently stop backing up fills while the panel keeps working off live fills (the original
// data loss, invisibly). `ok:false` is surfaced beside the confirm queue. It flips false on:
//   - readFailed  : the windowed read threw (rules/permission/outage) — fell back to live only.
//   - writeError  : a non-collision create error (e.g. PERMISSION_DENIED) — writes are being rejected.
//   - read-empty-while-stored : live fills present, the windowed read returned NOTHING, yet a fill is
//     provably stored (a create came back already-exists). Writes "work", the read sees nothing → the read is
//     broken (clock skew / bad ISO cutoff). This is the state that distinguishes BROKEN from a legitimately
//     empty NEW store (where read=0 with only fresh creates and no already-exists is fine).
function fillsPersistOk({ readFailed, writeError, liveCount = 0, readCount = 0, sawAlreadyExists = false } = {}) {
  if (readFailed) return false
  if (writeError) return false
  if (liveCount > 0 && readCount === 0 && sawAlreadyExists) return false
  return true
}

// Union two raw-fill arrays, deduped by fill id (a fill is the same immutable fact wherever it came from).
// Order is irrelevant downstream — pairRoundTrips sorts by timestamp.
function unionFillsById(a, b) {
  const out = []
  const seen = new Set()
  for (const f of [...(a || []), ...(b || [])]) {
    const id = f && f.id
    if (id == null) continue
    const k = String(id)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(f)
  }
  return out
}

// ---- contract economics (frozen cost model), FAIL CLOSED (SC-037, 2026-12-03; this path is OFF — import-policy.js).
// MES: $5/pt, $1.24/side (the stated model). ES: $50/pt; its commission is NOT known here (was a placeholder), so its net
// is not computed. Every other contract (MNQ, CL, GC, ...) has NO economics here — it was silently given MES's — and its
// round trip carries no dollar figures. Root = the symbol without its month code + year (MESU6 -> MES, ESZ26 -> ES).
const ECON = {
  MES: Object.freeze({ pointValue: 5, commissionPerSide: 1.24 }),
  ES: Object.freeze({ pointValue: 50, commissionPerSide: null }),
}
function economicsFor(instrument) {
  const m = /^([A-Z0-9]+?)[FGHJKMNQUVXZ]\d{1,4}$/.exec(String(instrument || '').trim().toUpperCase())
  return (m && ECON[m[1]]) || null
}

function tsMs(ts) {
  if (ts == null) return 0
  if (typeof ts === 'number') return ts
  const t = Date.parse(ts)
  return isNaN(t) ? 0 : t
}

// Finalize a flat->...->flat cycle into a completed round-trip trade. Gross P&L for a COMPLETE cycle nets out
// exactly (all contracts both opened and closed): (sell notional - buy notional) x pointValue. Commission =
// total contracts traded (both sides) x per-side commission. realized = gross - commission.
function finalizeCycle(c) {
  const econ = economicsFor(c.instrument)
  let buyN = 0, buyQ = 0, sellN = 0, sellQ = 0, contracts = 0
  for (const f of c.fills) {
    contracts += f.qty
    if (f.side === 'buy') { buyN += f.qty * f.price; buyQ += f.qty } else { sellN += f.qty * f.price; sellQ += f.qty }
  }
  const long = c.dir === 'long'
  const gross = econ ? (sellN - buyN) * econ.pointValue : null
  const commission = econ && econ.commissionPerSide != null ? contracts * econ.commissionPerSide : null
  const ids = c.fills.map((f) => f.id)
  return {
    contractId: c.contractId, instrument: c.instrument, dir: c.dir,
    qty: long ? buyQ : sellQ,
    entryTs: c.fills[0].ts, exitTs: c.fills[c.fills.length - 1].ts,
    entryAvg: long ? (buyQ ? buyN / buyQ : 0) : (sellQ ? sellN / sellQ : 0),
    exitAvg: long ? (sellQ ? sellN / sellQ : 0) : (buyQ ? buyN / buyQ : 0),
    grossPnl: gross, commission, realizedPnl: gross != null && commission != null ? gross - commission : null,
    economics: !econ ? 'unsupported' : commission == null ? 'gross-only' : 'stated',
    fillIds: ids, tripKey: c.contractId + ':' + ids[0] + ':' + ids[ids.length - 1],
  }
}

// FIFO round-trip pairing. fills: [{id, contractId, instrument, side:'buy'|'sell', qty, price, timestamp}].
// Handles partial fills, adds (same-side), scale-outs (partial closes), multi-trade days, and a single fill
// that CROSSES flat (closes one cycle and opens the opposite). A trip = a flat->...->flat cycle. Returns
// { trips, open } where open is a still-in-progress cycle (position not flat), never emitted as a trade.
function pairRoundTrips(fills) {
  const sorted = (fills || [])
    .filter((f) => f && Number(f.qty) > 0 && isFinite(Number(f.price)) && (f.side === 'buy' || f.side === 'sell'))
    .slice()
    .sort((a, b) => tsMs(a.timestamp) - tsMs(b.timestamp) || (String(a.id) > String(b.id) ? 1 : String(a.id) < String(b.id) ? -1 : 0))
  const trips = []
  let pos = 0
  let cycle = null
  const push = (f, take) => cycle.fills.push({ side: f.side, qty: take, price: Number(f.price), ts: f.timestamp, id: f.id })
  for (const f of sorted) {
    let qty = Number(f.qty)
    const s = f.side === 'buy' ? 1 : -1
    while (qty > 0) {
      if (pos === 0) {
        cycle = { contractId: f.contractId, instrument: f.instrument, dir: s > 0 ? 'long' : 'short', fills: [] }
        push(f, qty); pos += s * qty; qty = 0
      } else if (s === (pos > 0 ? 1 : -1)) {
        push(f, qty); pos += s * qty; qty = 0 // adding to the open side
      } else {
        const take = Math.min(qty, Math.abs(pos)) // reducing / closing (FIFO against the open position)
        push(f, take); pos += s * take; qty -= take
        if (pos === 0) { trips.push(finalizeCycle(cycle)); cycle = null } // flat -> cycle complete (remaining qty opens a new cycle next loop)
      }
    }
  }
  return { trips, open: cycle }
}

// Order statuses (Tradovate `ordStatus`, normalized lower-case).
//
// The trader does NOT use bracket/OCO-at-submission — he enters first, then attaches a stop + profit target
// (an OCO pair) AFTER the entry fills. So the protective stop is placed AFTER entry and its FINAL status
// depends on the outcome: a loser fills the stop (Filled); a WINNER fills the target, which OCO-cancels the
// resting stop (Cancelled). A cancelled stop is therefore the NORMAL end-state of a winning trade — it must
// still count, or R blanks on every winner and calibration skews to losers.
//
// So status alone does NOT decide admissibility. The discriminator is PLACEMENT TIME vs entry:
//  - Working / Filled → a protective stop, admissible within the position window.
//  - Cancelled → admissible ONLY if placed at/after entry (this position's stop, later OCO/target/manual
//    cancelled). A cancelled stop placed BEFORE entry is a pre-entry abandon, not protection.
//  - Rejected / Expired / absent / unrecognized → never admissible (blank beats wrong).
const LIVE_STATUSES = new Set(['working', 'filled', 'completed'])
const CANCELED_STATUSES = new Set(['canceled', 'cancelled'])
const normStatus = (o) => String((o && (o.status != null ? o.status : o.ordStatus)) || '').trim().toLowerCase()

// Fallback lower-bound lookback for the FIRST trip on a contract in the fills window (no prior exit to bound
// against). Long enough to catch a bracket/OCO stop submitted well before a resting limit entry fills; short
// enough to stay within the trading day. The REAL guard against reaching into a prior position is
// prevExitTsSameContract — this only floors the very first trip. NOTE: the semantically ideal floor is the
// 6:00pm-ET session start, but the DST-safe ET helper (etParts/etSessionDayKey) lives in the ESM client
// package and cannot be imported into this CommonJS functions package; duplicating it would be a second
// timezone implementation (forbidden). See the commit report.
const STOP_LOOKBACK_MS = 12 * 3600 * 1000

// STOP INFERENCE — PROPOSAL, never assumption. From read-only orders, find the initial protective stop for a
// round-trip: an admissible stop-type order on the CLOSING side, WORKING DURING THE POSITION. 1R =
// |entryAvg - initialStop|. If the stop was moved (multiple distinct admissible prices), still use the
// INITIAL (earliest) and flag moved. If no admissible stop existed, return hasStop:false — R left blank for
// manual entry, NEVER guessed. `trip.exitAvg` is deliberately never referenced here (no exit fallback).
//
// Admissible window: [ max(prevExitSameContract, entryTs - lookback), exitTs + grace ]. The lower bound
// replaces the old `entryTs - 1000ms` rule, which silently dropped bracket stops submitted before the entry
// filled (a resting limit entry or any fill latency > 1s). prevExitSameContract prevents a stop left over
// from an earlier position on the same contract being attributed to this trip.
function inferStop(orders, trip, opts = {}) {
  const graceMs = opts.graceMs != null ? opts.graceMs : 3600000
  const lookbackMs = opts.lookbackMs != null ? opts.lookbackMs : STOP_LOOKBACK_MS
  const closing = trip.dir === 'long' ? 'sell' : 'buy'
  const priceOf = (o) => Number(o.stopPrice != null ? o.stopPrice : o.price)
  const entryMs = tsMs(trip.entryTs)
  const exitMs = tsMs(trip.exitTs)
  const prevExitMs = opts.prevExitTsSameContract != null ? tsMs(opts.prevExitTsSameContract) : -Infinity
  const lowerBound = Math.max(prevExitMs, entryMs - lookbackMs)
  // Cancelled stops must have been placed at/after entry to count (this position's stop, OCO/target/manually
  // cancelled) — NOT a pre-entry abandon. Small skew tolerance so a stop attached fractionally before the
  // fill timestamp still qualifies.
  const cancelFloorMs = entryMs - 1000

  const candidates = (orders || []).filter((o) => {
    if (!o || o.contractId !== trip.contractId) return false
    if (!/stop/i.test(o.orderType || '')) return false
    if (String(o.action || '').toLowerCase() !== closing) return false
    const t = tsMs(o.timestamp)
    if (t > exitMs + graceMs) return false // after the position (+grace)
    const st = normStatus(o)
    if (LIVE_STATUSES.has(st)) return t >= lowerBound // working/filled: anywhere in the position window
    if (CANCELED_STATUSES.has(st)) return t >= cancelFloorMs // cancelled: only if attached at/after entry
    return false // rejected / expired / absent / unrecognized → not admissible
  })

  if (!candidates.length) return { hasStop: false, stopPrice: null, oneR: null, moved: false }

  // SELECTION (D.4): the earliest admissible stop in the position window — it establishes the original risk;
  // any later distinct-priced admissible stop (incl. a cancelled-and-replaced leg) flags `moved`.
  const ordered = candidates.slice().sort((a, b) => tsMs(a.timestamp) - tsMs(b.timestamp))
  const sp = priceOf(ordered[0])
  const distinct = new Set(candidates.map(priceOf).filter((x) => isFinite(x)))
  return {
    hasStop: true,
    stopPrice: isFinite(sp) ? sp : null,
    oneR: isFinite(sp) ? Math.abs(trip.entryAvg - sp) : null, // points
    moved: distinct.size > 1,
  }
}

// Combine: pair fills into round-trips, infer each trip's initial stop, compute proposed R-multiple.
// proposedR = the app's R (SC-037; as the CSV form computes it): signed points / 1R points — gross, before fees, no dollar
// economics needed. null when no stop was inferable.
function buildRoundTripDrafts(fills, orders) {
  const { trips, open } = pairRoundTrips(fills)
  // trips are in completion (exit) order, so the last exit seen per contract IS the previous round-trip's
  // exit — the lower bound that keeps a prior position's stop from being attributed to the next trip.
  const lastExitByContract = new Map()
  const drafts = trips.map((t) => {
    const stop = inferStop(orders, t, { prevExitTsSameContract: lastExitByContract.get(t.contractId) })
    lastExitByContract.set(t.contractId, t.exitTs)
    const points = (t.exitAvg - t.entryAvg) * (t.dir === 'long' ? 1 : -1)
    const proposedR = stop.oneR != null && stop.oneR > 0 ? points / stop.oneR : null
    return {
      source: 'tradovate-roundtrip', tripKey: t.tripKey, fillIds: t.fillIds,
      instrument: t.instrument, contractId: t.contractId, direction: t.dir, qty: t.qty,
      entryTs: t.entryTs, exitTs: t.exitTs, entryAvg: t.entryAvg, exitAvg: t.exitAvg,
      grossPnl: t.grossPnl, commission: t.commission, realizedPnl: t.realizedPnl, economics: t.economics,
      stop: { hasStop: stop.hasStop, stopPrice: stop.stopPrice, oneRpoints: stop.oneR, moved: stop.moved },
      proposedR, draft: true,
    }
  })
  return { drafts, openPosition: open ? { instrument: open.instrument, contractId: open.contractId, dir: open.dir } : null }
}

module.exports = {
  READ_ENDPOINTS, WRITE_DENY_RE, assertReadOnly, isTokenExpired, makeTokenManager,
  isAuthorizedUid, mapFillToDraft, dedupeFills,
  economicsFor, tsMs, finalizeCycle, pairRoundTrips, inferStop, buildRoundTripDrafts,
  RAW_FILL_FIELDS, isCompleteFill, unionFillsById,
  FILLS_READ_WINDOW_DAYS, fillsReadCutoff, isAlreadyExists, fillsPersistOk,
}
