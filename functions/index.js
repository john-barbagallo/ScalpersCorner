// Trading Cockpit backend — F0 (Brief T-FEED §2).
//
// The cockpit's FIRST backend: a server-side proxy the browser can't be (CORS-restricted
// fetches, and — later — secrets that must never live client-side). F0's only passenger is
// VIX, the safe source that proves the plumbing.
//
// ADVISORY ONLY: this proxies a market-data INPUT. No orders, no execution, ever.
// The cockpit still reviews (and can override) whatever this returns.

const { onRequest } = require('firebase-functions/v2/https')
const logger = require('firebase-functions/logger')
const adminApp = require('./admin-app.js') // modular Admin SDK (SC-024: firebase-admin 14 has no namespace API)
// the modular FieldValue: the Functions emulator wrapped the namespace Firestore and dropped its static members (found by
// the Functions-emulator HTTP suite), so FieldValue always comes from the module
const { FieldValue: FieldValueMod } = require('firebase-admin/firestore')
const tradovate = require('./tradovate.js')
const core = require('./tradovate-core.js')
const resetCore = require('./reset-core.js')
const reset = require('./reset.js')
const policy = require('./import-policy.js')
const members = require('./members.js')
const holds = require('./release-holds.js')

adminApp.init()

// The ONE cockpit user allowed to read account data. Set via config/secret COCKPIT_UID = the owner's Firebase uid.
const cockpitUid = () => process.env.COCKPIT_UID || ''

// Verify the Firebase ID token in the Authorization header and that it belongs to the owner's uid. Throws with a
// .code (401 missing/invalid token, 403 wrong user).
async function requireJohn(req) {
  return (await requireJohnToken(req)).uid
}
// Same gate, returning the whole decoded token (the reset also needs auth_time). checkRevoked: a revoked session
// (password changed / sessions revoked in the console) is refused — used by the reset only.
async function requireJohnToken(req, { checkRevoked = false } = {}) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '')
  if (!m) { const e = new Error('missing bearer token'); e.code = 401; throw e }
  let decoded
  try { decoded = await adminApp.auth().verifyIdToken(m[1], checkRevoked) } catch (e2) { const e = new Error('invalid token'); e.code = 401; throw e }
  if (!core.isAuthorizedUid(decoded.uid, cockpitUid())) { const e = new Error('forbidden'); e.code = 403; throw e }
  return decoded
}

// The secrets these functions would read when broker import is ON (bound at deploy; never shipped to the client).
// IMPORT-OFF (import-policy.js, §25): NO secret is bound while the policy is off — the deployed runtime holds no
// Tradovate credential, so not even a code path that skipped the policy check below could log in.
const TRADOVATE_SECRETS = ['TRADOVATE_USER', 'TRADOVATE_PASS', 'TRADOVATE_APP_ID', 'TRADOVATE_APP_VERSION', 'TRADOVATE_CID', 'TRADOVATE_SECRET', 'TRADOVATE_ENV', 'COCKPIT_UID']
const acctOpts = Object.freeze({ cors: true, region: 'us-central1', memory: '256MiB', timeoutSeconds: 25, secrets: policy.importOff() ? [] : TRADOVATE_SECRETS })

function errStatus(res, e, label) {
  const code = e && e.code === 401 ? 401 : e && e.code === 403 ? 403 : e && e.code === 429 ? 429 : e && e.code === 503 ? 503 : 502
  // Distinct, non-masking error class: throttled / tradovate-auth / tradovate-permission / tradovate-error /
  // unauthorized (Firebase) / forbidden (not the owner). Never leaks secrets — class names only.
  const kind = (e && e.kind) || (code === 401 ? 'unauthorized' : code === 403 ? 'forbidden' : code === 429 ? 'throttled' : label + '-failed')
  if (code >= 500) logger.error(label + ' failed', { kind }) // kind only: a message can carry a path with the uid (S-L8)
  return res.status(code).json({ error: kind })
}

// GET /accountSnapshot -> { connected, asOf, accounts, balances, positions }. Graceful blocked-state: if the
// Tradovate key isn't configured yet, returns { connected:false } (no secrets, no auth needed to learn that).
exports.accountSnapshot = onRequest(acctOpts, async (req, res) => accountSnapshotHandler(req, res))
async function accountSnapshotHandler(req, res) {
  try {
    // IMPORT-OFF first: before any credential lookup, token check, Firestore access or Tradovate request
    if (policy.importOff()) return res.json(policy.IMPORT_OFF_RESPONSE)
    if (!tradovate.configured()) return res.json({ connected: false, setupDoc: 'docs/CONFIGURATION.md' })
    const uid = await requireJohn(req)
    const snap = await tradovate.snapshot()
    // ruling I: the content-free position state ('flat' | 'open' + time) the reset relies on — written here, where the
    // broker credentials already are, so the reset function never needs them. Best-effort.
    // sec L5: only when the broker really returned a position list — never a "flat" from a failed read
    if (snap.positionsRead) { try { await reset.writeBrokerState({ db: adminApp.db(), uid, positions: snap.positions }) } catch (e) { logger.warn('brokerState not written', { code: e && e.code }) } }
    const { positionsRead, ...out } = snap
    return res.json({ connected: true, ...out })
  } catch (e) { return errStatus(res, e, 'snapshot') }
}

// GET /accountFills?since=ISO -> { connected, asOf, fills:[draft...] }. Read-only fills for journal import.
exports.accountFills = onRequest(acctOpts, async (req, res) => accountFillsHandler(req, res))
async function accountFillsHandler(req, res) {
  try {
    // IMPORT-OFF first: no fills persisted, no seal attempt, no poll outcome, no brokerState — nothing written
    if (policy.importOff()) return res.json(policy.IMPORT_OFF_RESPONSE)
    if (!tradovate.configured()) return res.json({ connected: false, setupDoc: 'docs/CONFIGURATION.md' })
    const uid = await requireJohn(req)
    // uid scopes the persisted raw-fills store (users/{uid}/fills) so trips survive Tradovate's fill window.
    const out = await tradovate.fills(uid, typeof req.query.since === 'string' ? req.query.since : null)
    return res.json({ connected: true, ...out })
  } catch (e) { return errStatus(res, e, 'fills') }
}
// tests only: the account handlers and their options (import-off must hold for both)
exports._accountHandlers = { accountSnapshotHandler, accountFillsHandler }
exports._accountOptions = () => acctOpts

// POST /resetTradingData — the owner's SERVER-SIDE reset (docs/cockpit2/SERVER_RESET_ARCHITECTURE.md). Owner-only
// (the same COCKPIT_UID gate as the account functions — the single server-side source of the owner identity).
//   { action: 'preview' }  -> 200 { generation, state, requestId, counts: { fills, journal, shadow }, cutoffAt }
//   { action: 'reset', phrase, requestId, confirmFlat?, expected: { generation, counts } }
//     requires: the exact phrase, an ID token whose auth_time is <= 5 min old, the generation + counts the owner saw
//     -> 200 { ok: true, state: 'done', generation, requestId, cutoffAt, stores } (every store read back empty)
//        500 { error: 'reset-incomplete', state: 'failed', ... } (claimed but not verified — retry the SAME requestId)
//        400 bad-request | wrong-phrase | bad-request-id | bad-expected; 401 unauthorized | reauth-required;
//        403 forbidden; 409 stale-preview | changed | reset-in-progress | request-replayed | open-position |
//        position-unknown | targets-mismatch; 413 tombstone-capacity
// Deletes ONLY users/<owner>/{fills, journal} (+ shadow once its LAW amendment is adopted — reset-core.js) with the Admin SDK. Never the Auth user, never configuration,
// never another path. Logs codes and counts only.
// CORS (S-L7): the cockpit calls this same-origin through the Hosting rewrite (no CORS needed); a direct cross-origin
// call is allowed only from the project's own Hosting origins (incl. preview channels). Ruling I: NO Tradovate secret is
// bound here — the position state is read from meta/brokerState (written by accountSnapshot).
const RESET_ORIGINS = [/^https:\/\/your-project-id\.(web\.app|firebaseapp\.com)$/, /^https:\/\/your-project-id--[a-z0-9-]+\.web\.app$/]
const RESET_OPTS = Object.freeze({ cors: RESET_ORIGINS, region: 'us-central1', memory: '256MiB', timeoutSeconds: 540, secrets: ['COCKPIT_UID'] })
// HOLD: not exported, so not deployable, while release-holds.js says so
if (holds.RESET_HELD !== true) exports.resetTradingData = onRequest(RESET_OPTS, (req, res) => handleReset(req, res))

async function handleReset(req, res, deps = {}) {
  const now = deps.now || (() => Date.now())
  const db = deps.db || adminApp.db()
  const FieldValue = deps.FieldValue || FieldValueMod
  try {
    if (req.method !== 'POST') return res.status(405).json({ error: 'method-not-allowed' })
    const decoded = await (deps.verify ? deps.verify(req) : requireJohnToken(req, { checkRevoked: true }))
    const targets = deps.targets || resetCore.TARGET_STORES // deps.targets: tests only (the adopted-amendment path)
    const v = resetCore.validateRequest(req.body, targets)
    if (!v.ok) return res.status(400).json({ error: v.error })
    if (v.value.action === 'preview') return res.json(await reset.preview({ db, uid: decoded.uid, targets }))
    if (v.value.action === 'backup-begin') return res.json(await reset.backupBegin({ db, uid: decoded.uid, targets }))
    if (v.value.action === 'seal') {
      // ruling H: the OWNER-ATTESTED seal, only when the broker cannot seal; recent sign-in + an explicit statement
      const freshS = resetCore.checkRecentAuth(decoded, now())
      if (!freshS.ok) return res.status(401).json({ error: freshS.error })
      const sr = await reset.sealReset({ db, FieldValue, uid: decoded.uid, mode: 'owner-attested', requestId: v.value.requestId, now, targets })
      // fin M2c: fresh 'open' -> open-position; fresh 'flat' -> broker-available (the broker poll must seal); a seal
      // that ran out of tombstone room failed the reset with that reason (sec LOW-6)
      if (!sr.sealed && sr.why !== 'already-sealed') {
        const code = sr.why === 'open-position' ? 'open-position' : sr.why === 'broker-available' ? 'broker-available' : sr.why === 'tombstone-capacity' ? 'tombstone-capacity' : 'seal-refused'
        return res.status(code === 'tombstone-capacity' ? 413 : 409).json({ error: code, why: sr.why })
      }
      // ruling 3: an owner-statement boundary is answered as NOT verified (the client never calls it complete)
      return res.json({ ok: true, state: 'done', generation: sr.meta.generation, sealMode: sr.meta.sealMode || null, boundaryBasis: sr.meta.boundaryBasis || null, boundaryVerified: sr.meta.boundaryVerified === true })
    }
    const fresh = resetCore.checkRecentAuth(decoded, now())
    if (!fresh.ok) return res.status(401).json({ error: fresh.error })
    // deps.faults: unit / emulator tests only, passed as a FUNCTION ARGUMENT (ruling 6 — no header / env fault hook
    // exists in production code; the Functions-emulator suite wraps this handler in a test-only entry,
    // tools/reset-functions-emulator/test-entry.cjs, copied into a temporary functions tree)
    // deps.importOff: emulator tests of the DORMANT import-on flow only (a function argument, like deps.faults); production
    // passes nothing, so the frozen policy decides (functions/import-policy.js — off)
    const out = await reset.runReset({ db, FieldValue, uid: decoded.uid, req: v.value, now, faults: deps.faults || {}, log: logger, targets, positions: deps.positions, shownTargets: v.value.expected.targets, ...(typeof deps.importOff === 'boolean' ? { importOff: deps.importOff } : {}) })
    if (out.state === 'sealing') return res.status(202).json({ ...out, error: null })
    logger.info('reset', { state: out.state, generation: out.generation, idempotent: !!out.idempotent, error: out.error || null })
    if (!out.ok) return res.status(500).json({ ...out, error: 'reset-incomplete', cause: out.error || null })
    return res.json(out)
  } catch (e) {
    if (e instanceof reset.ResetError) {
      const code = e.code === 'tombstone-capacity' ? 413 : e.code === 'no-user' ? 400 : 409
      return res.status(code).json({ error: e.code, generation: e.generation ?? null, counts: e.counts || null, ...(e.targets ? { targets: e.targets } : {}), ...(e.stores ? { stores: e.stores } : {}) })
    }
    const code = e && e.code === 401 ? 401 : e && e.code === 403 ? 403 : 500
    // codes only (S-L8): never an error message (it can carry a path with the uid)
    if (code === 500) logger.error('reset failed', { code: e && e.code })
    return res.status(code).json({ error: code === 401 ? 'unauthorized' : code === 403 ? 'forbidden' : 'reset-failed' })
  }
}
exports._handleReset = handleReset
// the resetTradingData options, for the test-only emulator entry (it must serve the function exactly as configured here)
exports._resetOptions = () => RESET_OPTS

// POST /members — admin-managed, invite-only onboarding (docs/cockpit2/V2_2_MEMBERS.md; handler functions/members.js,
// pure decisions functions/members-core.js). Owner-only management actions; any signed-in account may ask its OWN status
// and redeem its OWN invite. No secret is bound (WEB_API_KEY / APP_URL are plain params). Logs action + code only.
exports.members = onRequest(members.MEMBERS_OPTS, (req, res) => members.handleMembers(req, res))
// tests only: the handler (deps as a function argument, like the reset) and its options, for the test-only emulator entry
exports._handleMembers = members.handleMembers
exports._membersOptions = () => members.MEMBERS_OPTS

// CBOE's public daily VIX history CSV — spike-verified 2026-07-01: HTTP 200, text/csv,
// header "DATE,OPEN,HIGH,LOW,CLOSE", dates MM/DD/YYYY, last row = most recent session.
const VIX_URL = 'https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv'

// VIX is a DAILY series — it doesn't move intraday. Cache in-instance for an hour so we
// don't hammer CBOE (and set a matching Cache-Control for any upstream cache/CDN).
const CACHE_TTL_MS = 60 * 60 * 1000
let cache = null // { at: epochMs, payload }

// Parse the CBOE CSV -> the latest session's { date, value(close) }.
// Header at [0]; the final non-empty line is the most recent trading day.
function parseLatestVix(csv) {
  const lines = String(csv).trim().split(/\r?\n/)
  if (lines.length < 2) throw new Error('empty or header-only CSV')
  const cols = lines[lines.length - 1].split(',')
  const date = (cols[0] || '').trim()
  const value = Number(cols[4]) // CLOSE
  if (!date || !Number.isFinite(value)) throw new Error('unparseable last row')
  return { date, value }
}

// GET /vix -> { value, date, source, asOf, cached }
// cors:true lets the browser call it directly. No auth needed — it's public VIX data,
// no secrets involved. (Tradovate, in F1/F2, is where server-side secrets/auth land.)
exports.vix = onRequest(
  { cors: true, region: 'us-central1', memory: '128MiB', timeoutSeconds: 20 },
  async (req, res) => {
    try {
      const now = Date.now()
      if (cache && now - cache.at < CACHE_TTL_MS) {
        res.set('Cache-Control', 'public, max-age=3600')
        return res.json({ ...cache.payload, cached: true })
      }

      const upstream = await fetch(VIX_URL)
      if (!upstream.ok) throw new Error(`CBOE responded ${upstream.status}`)
      const csv = await upstream.text()
      const { date, value } = parseLatestVix(csv)

      const payload = { value, date, source: 'cboe', asOf: new Date().toISOString() }
      cache = { at: now, payload }
      res.set('Cache-Control', 'public, max-age=3600')
      return res.json({ ...payload, cached: false })
    } catch (err) {
      // Never leak internals; the cockpit treats any non-200 as "feed down -> manual".
      logger.error('VIX proxy failed', err)
      return res.status(502).json({ error: 'vix-fetch-failed' })
    }
  },
)

// Exported for a quick local parse check (see functions/README). Not a route.
exports._parseLatestVix = parseLatestVix
