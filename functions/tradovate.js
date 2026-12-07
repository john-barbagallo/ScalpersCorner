// F2 — Tradovate ACCOUNT-DATA client (server-side ONLY). Holds credentials via functions config/secrets;
// the browser NEVER sees cid/secret/password or any Tradovate token. REST-ONLY, READ-ONLY:
// account/cashBalance/position/fill/contract reads, gated through tradovate-core.assertReadOnly. There is NO
// market-data socket and NO order endpoint anywhere (market data via this API is licensing-blocked; this
// integration is account data only — see docs/HEADLESS_AUDIT.md / TRADOVATE_ACCOUNT_SETUP.md).
//
// Auth plumbing mirrors the verified probe (tools/api/probe.js): POST /v1/auth/accessTokenRequest, handle a
// p-ticket time-penalty (back off, never hammer), cache the accessToken and renew ~2 min before expiry.

const logger = require('firebase-functions/logger')
const adminApp = require('./admin-app.js') // modular Admin SDK (SC-024: firebase-admin 14 has no namespace API)
// the modular FieldValue: the Functions emulator wrapped the namespace Firestore and dropped its static members (found by
// the Functions-emulator HTTP suite), so FieldValue always comes from the module
const { FieldValue: FieldValueMod } = require('firebase-admin/firestore')
const core = require('./tradovate-core.js')
const fillsStore = require('./fills-store.js')
const reset = require('./reset.js')
const identity = require('./fill-identity.js')
const resetCore = require('./reset-core.js')
// IMPORT-OFF (§25): an INDEPENDENT second guard — every login and every read refuses while the policy is off, before
// any credential is read or any request is made (index.js also answers before calling anything here)
const policy = require('./import-policy.js')

function cfg() {
  policy.assertImportAllowed()
  return {
    user: process.env.TRADOVATE_USER,
    pass: process.env.TRADOVATE_PASS,
    appId: process.env.TRADOVATE_APP_ID,
    appVersion: process.env.TRADOVATE_APP_VERSION,
    cid: process.env.TRADOVATE_CID,
    secret: process.env.TRADOVATE_SECRET,
    env: (process.env.TRADOVATE_ENV || 'live').toLowerCase(),
  }
}
function configured() {
  if (policy.importOff()) return false
  const c = cfg()
  return !!(c.user && c.pass && c.appId && c.appVersion && c.cid && c.secret)
}
const host = (env) => (env === 'demo' ? 'demo.tradovateapi.com' : 'live.tradovateapi.com')

// p-ticket backoff: if Tradovate throttles auth, refuse to retry until this epoch-ms.
let penaltyUntilMs = 0

// One REST auth. Returns { accessToken, expiresAtMs }. Credentials/token are NEVER logged.
async function authenticate() {
  policy.assertImportAllowed()
  const c = cfg()
  const now = Date.now()
  if (now < penaltyUntilMs) {
    const e = new Error('auth throttled (p-ticket) — backing off')
    e.code = 429; e.kind = 'throttled'
    throw e
  }
  const url = 'https://' + host(c.env) + '/v1/auth/accessTokenRequest'
  const body = { name: c.user, password: c.pass, appId: c.appId, appVersion: c.appVersion, cid: Number(c.cid) || c.cid, sec: c.secret }
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch (e) { /* non-JSON */ }
  if (!json) { const e = new Error('auth: non-JSON response (HTTP ' + res.status + ')'); e.code = 502; e.kind = 'tradovate-error'; throw e }
  if (json['p-ticket'] || json['p-time']) {
    const pTime = Number(json['p-time']) || 60
    penaltyUntilMs = Date.now() + pTime * 1000
    logger.warn('Tradovate auth p-ticket time-penalty', { pTime, pCaptcha: !!json['p-captcha'] })
    const e = new Error('auth throttled (p-ticket)'); e.code = 429; e.kind = 'throttled'; e.penalty = { pTime }
    throw e
  }
  // Bad credentials / rejected login -> a distinct "tradovate-auth" class (NOT "not configured").
  if (json.errorText || !json.accessToken) { const e = new Error('auth rejected: ' + (json.errorText || 'no accessToken')); e.code = 502; e.kind = 'tradovate-auth'; throw e }
  const expiresAtMs = json.expirationTime ? Date.parse(json.expirationTime) : Date.now() + 80 * 60 * 1000
  return { accessToken: json.accessToken, expiresAtMs }
}

const tokens = core.makeTokenManager(authenticate)

// READ-ONLY REST GET. Every call passes through assertReadOnly — the single choke point of the wall.
async function readGet(pathAndQuery) {
  policy.assertImportAllowed()
  core.assertReadOnly(pathAndQuery)
  const c = cfg()
  const token = await tokens.get()
  const url = 'https://' + host(c.env) + '/v1' + pathAndQuery
  const res = await fetch(url, { method: 'GET', headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' } })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch (e) { /* non-JSON */ }
  // 401 = token/credentials rejected -> reset + re-auth next call, distinct auth class.
  if (res.status === 401) { tokens.reset(); const e = new Error('tradovate 401 on ' + pathAndQuery.split('?')[0]); e.code = 502; e.kind = 'tradovate-auth'; throw e }
  // 403 = the key lacks read permission for this endpoint (the Cockpit-Journal grant is too narrow).
  if (res.status === 403) { const e = new Error('tradovate 403 on ' + pathAndQuery.split('?')[0]); e.code = 502; e.kind = 'tradovate-permission'; throw e }
  if (res.status !== 200) { const e = new Error('tradovate ' + res.status + ' on ' + pathAndQuery.split('?')[0]); e.code = 502; e.kind = 'tradovate-error'; throw e }
  return json
}

// the most unresolved / quarantined fills listed per response after a reset (the counts are always complete)
const RESET_LIST_MAX = 100

// in-instance contract-name cache (rate-limit courtesy — resolve each id at most once)
const contractNames = new Map()
async function contractName(id) {
  if (id == null) return null
  if (contractNames.has(id)) return contractNames.get(id)
  try {
    const c = await readGet('/contract/item?id=' + encodeURIComponent(id))
    const name = c && c.name ? c.name : null
    contractNames.set(id, name)
    return name
  } catch (e) { contractNames.set(id, null); return null }
}

// ACCOUNT SNAPSHOT — balances + open positions. All GET reads.
async function snapshot() {
  policy.assertImportAllowed() // §25: refuse before anything (no read, no Firestore)
  const [accounts, cash, positions] = await Promise.all([
    readGet('/account/list'),
    readGet('/cashBalance/list'),
    readGet('/position/list'),
  ])
  const open = (positions || []).filter((p) => Number(p.netPos) !== 0)
  // sec L5: whether the broker really returned a position LIST (null / an error object is not "flat")
  const positionsRead = Array.isArray(positions)
  // resolve names only for the (few) open positions
  const names = {}
  for (const p of open) names[p.contractId] = await contractName(p.contractId)
  return {
    asOf: new Date().toISOString(), positionsRead,
    accounts: (accounts || []).map((a) => ({ id: a.id, name: a.name, archived: !!a.archived })),
    balances: (cash || []).map((b) => ({ accountId: b.accountId, amount: b.amount, realizedPnL: b.realizedPnL, weekRealizedPnL: b.weekRealizedPnL })),
    positions: open.map((p) => ({ accountId: p.accountId, contractId: p.contractId, instrument: names[p.contractId] || ('contract#' + p.contractId), netPos: p.netPos, netPrice: p.netPrice })),
  }
}

// Persist NEW raw fills to users/{uid}/fills/{fillId} and return the UNION of (recently-)persisted + live raw
// fills. Fills are immutable facts: we CREATE ids not already stored and never update/delete (delete is
// denied). A fill missing a required field is skipped + logged loudly rather than written partial (it could
// never be corrected). Admin SDK — bypasses security rules, so this create-only logic IS the append-only
// guarantee. Persisting RAW fills (not derived round-trips) means any future derivation fix re-derives
// correctly, and a round-trip cannot vanish when Tradovate's /fill/list window rolls off.
//
// The READ is bounded to a rolling window (fills-store) so this poll-driven call does not re-read an
// ever-growing collection; writes are per-fill create() with a benign already-exists no-op (never rewrite an
// immutable fill, collision-proof). Returns { union, count, ok } — `ok` is the persistence-health signal
// surfaced beside the confirm queue (best-effort persistence otherwise fails only to server logs). Best-effort
// throughout: any failure falls back to live fills so the panel never breaks.
//
// SERVER RESET (docs/cockpit2/SERVER_RESET_ARCHITECTURE.md §6 + §22): after an owner reset (users/{uid}/meta/reset), a
// fill that predates the reset must never come back — not persisted again, not returned as a draft the owner could
// confirm into the new Journal. Every fill (live AND persisted) passes resetCore.filterFillsAfterReset: kept only when it
// is PROVEN new (not tombstoned, attributed, broker time >= the first 18:00 ET after the seal AND broker trade date later
// than the seal session's). A timestamp >= sealAt alone is never enough. While a reset is running/failed nothing is
// persisted. If meta/reset cannot be read, the poll FAILS CLOSED: nothing persisted, nothing returned, ok:false.
async function persistAndUnionRawFills(uid, liveRaw, pollStartMs = Date.now()) {
  if (!uid) return { union: liveRaw, count: 0, ok: true }
  // the poll's own position read, used only to SEAL a sealing reset (fin M2c); also refreshes meta/brokerState. Read-only
  // GET through the same wall, with the credentials this function already holds.
  // doc §22: it also exposes the position rows' broker trade dates (Position.tradeDate) for the seal session — read
  // only, same credential, same endpoint
  const positions = async () => {
    const list = await readGet('/position/list')
    if (!Array.isArray(list)) return 'unknown'
    try { await reset.writeBrokerState({ db: adminApp.db(), uid, positions: list }) } catch (e) { logger.warn('brokerState not written', { code: e && e.code }) }
    return { state: list.some((p) => Number(p && p.netPos) !== 0) ? 'open' : 'flat', tradeDates: list.map((p) => p && p.tradeDate) }
  }
  return reset.pollFills({ db: adminApp.db(), FieldValue: FieldValueMod, uid, liveRaw, persistFills: fillsStore.persistFills, nowMs: Date.now(), log: logger, positions, pollStartMs })
}

// ROUND-TRIPS since an ISO timestamp. Reads fills + orders (+ order versions for stop prices), PERSISTS raw
// fills and derives over the union of persisted + live (so trips survive Tradovate's fill window), pairs
// fills FIFO into completed flat->flat trades, infers each trade's initial protective stop, and returns
// confirm-gated drafts (computed $ P&L + proposed R). All Tradovate access READ-ONLY. Client-side `since`
// filters by exit time AFTER pairing so no cycle is split mid-flight.
async function fills(uid, sinceIso) {
  // §25: refuse before ANYTHING — before the poll-outcome note below, which would write to Firestore
  policy.assertImportAllowed()
  // the ordering key of this poll's recorded seal outcome (sec LOW c): taken BEFORE the broker is asked
  const pollStartMs = Date.now()
  let allFills, allOrders
  try {
    ;[allFills, allOrders] = await Promise.all([readGet('/fill/list'), readGet('/order/list')])
  } catch (e) {
    // sec MEDIUM-1: a sealing reset whose poll cannot list fills would never be sealed by the broker — record it
    if (uid && !(await reset.noteSealPollFailure({ db: adminApp.db(), uid, startMs: pollStartMs }))) logger.warn('fills: poll outcome not recorded', { code: 'seal-outcome-unrecorded' })
    throw e
  }
  // order versions carry stopPrice/price in Tradovate; fetch defensively (fall back to orders alone).
  let versions = []
  try { versions = (await readGet('/orderVersion/list')) || [] } catch (e) { versions = [] }
  const vByOrder = new Map()
  for (const v of versions) { if (v && v.orderId != null && !vByOrder.has(v.orderId)) vByOrder.set(v.orderId, v) }

  // RAW fills (the immutable facts we persist). Persist new ones + union with everything recently persisted.
  // ruling C: each fill's ACCOUNT = the account of its own order (fill-identity.attributeAccounts) — the identity the
  // fills store and the reset tombstones are keyed by. Never guessed; an ambiguous or missing join stays unattributed.
  // doc §22: + the broker's exchange trade date (Fill.tradeDate {year,month,day} -> 'YYYY-MM-DD'; malformed -> null)
  const liveRaw = identity.attributeAccounts((allFills || []).map((f) => ({
    id: f.id, contractId: f.contractId, action: f.action, qty: Number(f.qty), price: Number(f.price), timestamp: f.timestamp,
    orderId: f.orderId != null ? f.orderId : null, accountId: f.accountId != null ? f.accountId : null,
    tradeDate: identity.normTradeDate(f.tradeDate),
  })), (allOrders || []).map((o) => ({ id: o.id, accountId: o.accountId })))
  const persisted = await persistAndUnionRawFills(uid, liveRaw, pollStartMs)
  // F-H2: the reset state could not be read -> this response would be an empty, "flat" list: refuse instead (the
  // client then shows the broker as not connected and asks for the self-report — never verified zeros)
  if (persisted.resetUnknown) { const e = new Error('reset state unknown'); e.code = 503; e.kind = 'reset-state-unknown'; throw e }
  const { union: unionRaw, count: fillsCount, ok: fillsOk } = persisted

  // normalize the UNION into derivation rows (map action->side, resolve instrument names — cached)
  const fillRows = []
  for (const f of unionRaw) {
    fillRows.push({
      id: f.id, contractId: f.contractId, instrument: (await contractName(f.contractId)) || ('contract#' + f.contractId),
      side: /sell/i.test(f.action || '') ? 'sell' : 'buy', qty: Number(f.qty) || 0, price: Number(f.price) || 0, timestamp: f.timestamp,
    })
  }
  // normalize orders; stopPrice/price may live on the order OR its version — take whichever is present.
  // `status` (Tradovate ordStatus: Working/Filled/Canceled/Rejected/…) feeds inferStop's admissibility filter
  // — a stop must have gone live to count; a cancelled/rejected/absent-status order is not a protective stop.
  const orderRows = (allOrders || []).map((o) => {
    const v = vByOrder.get(o.id) || {}
    return {
      id: o.id, contractId: o.contractId, action: o.action, orderType: o.orderType || v.orderType,
      status: o.ordStatus != null ? o.ordStatus : v.ordStatus,
      stopPrice: o.stopPrice != null ? o.stopPrice : v.stopPrice,
      price: o.price != null ? o.price : v.price,
      timestamp: o.timestamp || v.timestamp,
    }
  })

  const built = core.buildRoundTripDrafts(fillRows, orderRows)
  // LIVE POSITION CHECK (after a sealed reset only; a never-reset owner's pairing is untouched): every seal starts flat,
  // so per account + contract the net of the post-boundary fills must equal the broker's live position. A mismatch
  // withholds that contract's drafts and open position (counts unverified, a visible note) until they agree again —
  // computed per poll from live data, nothing stored; positions unreadable -> no guess, no check. A stray position from
  // before the boundary that is closed after it stays a mismatch until its closing fill leaves the 30-day read window
  // (no hidden state can "explain" it) — the owner enters those trades by hand meanwhile.
  let mismatched = []
  let positionsChecked = false
  // positionsCheck: 'checked' | 'unreadable' (sec LOW: the client then never verifies counts). There is no skip any more
  // (fin F-MEDIUM): a false mismatch at the read-window edge is fail-closed and lasts only as long as that position was held
  let positionsCheck = null
  const sealIso = persisted.reset && persisted.reset.state === 'done' ? persisted.reset.heldUntil : null
  // fin F-MEDIUM: always checked after a sealed reset (no 'outside-window' skip — reset-core.positionCheckPlan)
  const plan = resetCore.positionCheckPlan(sealIso ? Date.parse(sealIso) : NaN)
  if (plan === 'check') {
    positionsCheck = 'unreadable'
    try {
      const pos = await readGet('/position/list')
      if (Array.isArray(pos)) {
        positionsChecked = true
        positionsCheck = 'checked'
        mismatched = resetCore.positionMismatches(unionRaw, pos.map((p) => ({ accountId: p.accountId, contractId: p.contractId, netPos: p.netPos })))
      }
    } catch { /* positions unreadable: no guess — the counts stay unverified */ }
  }
  // fin LOW-1 (04bb334 review): during ANY mismatch every draft and the open position are withheld (cross-contract pairing)
  const { drafts, openPosition, withheld, withheldAll } = resetCore.withholdOpenCycles(built, mismatched)
  const since = sinceIso ? Date.parse(sinceIso) : 0
  const roundTrips = since ? drafts.filter((d) => core.tsMs(d.exitTs) >= since) : drafts
  // fillsStore = persistence health pulse surfaced beside the confirm queue (count recent-persisted, ok health)
  // reset: { generation, cutoffAt, heldUntil (= the seal), filtered, positionMismatch, positionsChecked, withheld } after
  // an owner reset, null otherwise — the client never treats the reset's trade date (or a mismatched contract) as
  // verified counts, and shows how many fills were held and drafts withheld, and why
  // doc §22: fills that are NOT proven new after the reset are never silent — a count + a minimal list (time,
  // instrument, side, qty, price, broker trade date: what a draft already shows; no ids) with their status
  let resetOut = null
  if (persisted.reset) {
    const brief = async (list) => {
      const out = []
      // newest first, so the latest activity is always listed
      const sorted = [...(list || [])].sort((a, b) => (core.tsMs(b.timestamp) || 0) - (core.tsMs(a.timestamp) || 0))
      for (const f of sorted.slice(0, RESET_LIST_MAX)) {
        out.push({ timestamp: f.timestamp, tradeDate: identity.normTradeDate(f.tradeDate), instrument: (await contractName(f.contractId)) || ('contract#' + f.contractId), side: /sell/i.test(f.action || '') ? 'sell' : 'buy', qty: Number(f.qty) || 0, price: Number(f.price) || 0 })
      }
      return out
    }
    resetOut = {
      ...persisted.reset, positionMismatch: mismatched.length, positionsChecked, positionsCheck, withheld, withheldAll,
      unresolved: await brief(persisted.unresolved), unresolvedBefore: await brief(persisted.unresolvedBefore), quarantined: await brief(persisted.quarantined),
    }
  }
  return { asOf: new Date().toISOString(), roundTrips, openPosition, fillsStore: { count: fillsCount, ok: fillsOk }, reset: resetOut }
}

module.exports = { cfg, configured, authenticate, readGet, snapshot, fills, _tokens: tokens }
