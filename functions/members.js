// MEMBER MANAGEMENT — the `members` HTTP Function (docs/cockpit2/V2_2_MEMBERS.md). Admin-managed, invite-only onboarding:
// the OWNER invites an address, Firebase emails that address a password-reset link, the invitee sets a password, signs
// in, and REDEEMS the invite; from then on firestore.rules admit them (members/{uid}.status == 'active' and a verified
// address). The owner can resend, revoke, suspend, reinstate and revoke access. Pure decisions: members-core.js.
//
// POST JSON { action, ... } with `Authorization: Bearer <Firebase ID token>`; every token is verified with checkRevoked.
// Owner-only: invite {email} | resend {inviteId} | revokeInvite {inviteId} | suspend {uid} | reinstate {uid} |
//             revokeMember {uid} | list | copyLink {inviteId}          (anyone else: 403 forbidden)
// Any signed-in account, about ITSELF only: status | redeem
//
// Data (Admin SDK only; the rules let a client read nothing but its own members/{uid}):
//   members/{uid}, invites/{inviteId}, adminAudit/{autoId} (no email), rateLimits/{hashed key}
// Never deletes an Auth user or any user data. Never logs an email address, a uid, a token or a link: action + code only.
// Test seams are FUNCTION ARGUMENTS (deps), exactly like the reset handler: production passes nothing.

const crypto = require('crypto')
const core = require('./members-core.js')
const policy = require('./members-policy.js')

class MembersError extends Error {
  constructor(code, extra = {}) { super(code); this.code = code; this.extra = extra }
}
const fail = (code, extra) => { throw new MembersError(code, extra) }

// The app calls same-origin through the /api/members rewrite (no CORS involved). A direct cross-origin call is granted
// only to the project's own Hosting origins: an optional custom domain (app.example.com here: SELF-HOSTERS replace it, and
// your-project-id below, with your own, or remove the entry), the web.app /
// firebaseapp.com fallbacks and preview channels. A grant only lets that page READ the answer: every request still needs
// a verified Firebase ID token, and every administrative action the owner's.
const MEMBER_ORIGINS = [/^https:\/\/app\.example\.com$/, /^https:\/\/your-project-id\.(web\.app|firebaseapp\.com)$/, /^https:\/\/your-project-id--[a-z0-9-]+\.web\.app$/]
// maxInstances (V2.2.1): a COST ceiling on Cloud Run instances for THIS function only (2nd gen option; the other functions
// keep their own settings). At 256MiB each instance serves one request at a time, so at most 10 run at once and the 11th
// gets a 429 from the platform: a flood of refused requests can no longer scale out the bill, but it can briefly crowd out
// the owner (the app shows the error; retry). Not abuse protection. An owner plus a small beta needs one or two.
const MEMBERS_OPTS = Object.freeze({ cors: MEMBER_ORIGINS, region: 'us-central1', memory: '256MiB', timeoutSeconds: 30, maxInstances: 10 })

const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\]):\d+$/
// the Identity Toolkit endpoint: the Auth emulator's when the runtime is wired to a LOCAL one (the Admin SDK reads the same
// variable), otherwise Google's
function identityBase() {
  const h = process.env.FIREBASE_AUTH_EMULATOR_HOST
  return h && LOCAL_HOST.test(h) ? `http://${h}/identitytoolkit.googleapis.com` : 'https://identitytoolkit.googleapis.com'
}
const hashKey = (prefix, uid) => prefix + '-' + crypto.createHash('sha256').update(String(uid)).digest('hex').slice(0, 40)
const randomPassword = () => crypto.randomBytes(32).toString('base64url') // never returned, stored or logged

async function verifyToken(req, auth) {
  const m = /^Bearer (.+)$/.exec((req.headers && req.headers.authorization) || '')
  if (!m) fail('unauthorized')
  try { return await auth.verifyIdToken(m[1], true) } catch { return fail('unauthorized') }
}

async function consumeRate(ctx, bucket) {
  const windows = core.RATE_LIMITS[bucket]
  const ref = ctx.db.collection('rateLimits').doc(hashKey(bucket, ctx.uid))
  const r = await ctx.db.runTransaction(async (t) => {
    const s = await t.get(ref)
    const d = core.rateLimit(s.exists ? s.data() : null, ctx.now(), windows)
    if (d.ok) t.set(ref, { ...d.next, updatedAt: ctx.now() })
    return d
  })
  if (!r.ok) fail('rate-limited', { retryAfterSeconds: Math.ceil(r.retryAfterMs / 1000) })
}

async function audit(ctx, { action, targetUid = null, inviteId = null, result }) {
  try {
    await ctx.db.collection('adminAudit').add({ action, actorUid: ctx.uid, targetUid, inviteId, at: ctx.now(), result })
  } catch (e) { ctx.log.warn('members audit not written', { action, code: e && e.code }) }
}

// Ask Firebase to email the invitee a password-reset link (its own template and sender). Only HTTP 200 counts as accepted.
async function deliver(ctx, email) {
  const at = ctx.now()
  const key = ctx.config.webApiKey
  if (!key) return core.deliveryFrom({ keyPresent: false, at })
  const body = { requestType: 'PASSWORD_RESET', email }
  if (ctx.config.appUrl) body.continueUrl = ctx.config.appUrl
  let status = 0
  try {
    const r = await ctx.fetch(`${ctx.identityBase}/v1/accounts:sendOobCode?key=${encodeURIComponent(key)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
    })
    status = r.status
  } catch { status = 0 }
  return core.deliveryFrom({ keyPresent: true, status, at })
}

const memberRef = (ctx, uid) => ctx.db.collection('members').doc(uid)
const inviteRef = (ctx, id) => ctx.db.collection('invites').doc(id)
const dataOf = (s) => (s && s.exists ? s.data() : null)
const deliveryOut = (d) => ({ state: d.state, at: d.at ?? null })

// ---------- owner actions ----------
async function inviteAction(ctx, rawEmail) {
  const n = core.normaliseEmail(rawEmail)
  if (!n.ok) fail('bad-email')
  if (typeof ctx.token.email === 'string' && ctx.token.email.trim().toLowerCase() === n.email) fail('self-invite')
  let existing = null
  try { existing = await ctx.auth.getUserByEmail(n.email) } catch (e) { if (!e || e.code !== 'auth/user-not-found') throw e }
  if (existing) {
    const member = dataOf(await memberRef(ctx, existing.uid).get())
    const d = core.decideExistingAccount({ member, authUid: existing.uid, ownerUid: ctx.ownerUid })
    if (!d.ok) fail(d.error)
    if (d.then === 'reopen') return reopenAction(ctx, existing.uid)
    return resendAction(ctx, member.inviteId, { via: 'invite' })
  }
  const uid = core.uidFrom(crypto.randomBytes(64))
  const inviteId = core.inviteIdFrom(crypto.randomBytes(16))
  const now = ctx.now()
  const mRef = memberRef(ctx, uid), iRef = inviteRef(ctx, inviteId)
  // the records first (keyed by a uid chosen here), then the Auth account with that uid: an Auth account is never left
  // without its member record, and a failed create removes only the two records this request just wrote
  await ctx.db.runTransaction(async (t) => {
    const [m, i] = [await t.get(mRef), await t.get(iRef)]
    if (m.exists || i.exists) fail('conflict')
    t.create(mRef, core.newMember({ uid, emailLower: n.email, inviteId, now }))
    t.create(iRef, core.newInvite({ inviteId, uid, emailLower: n.email, now }))
  })
  let user
  try {
    user = await ctx.auth.createUser({ uid, email: n.email, emailVerified: false, password: randomPassword(), disabled: false })
  } catch (e) {
    await Promise.allSettled([mRef.delete(), iRef.delete()])
    if (e && e.code === 'auth/email-already-exists') fail('account-exists')
    fail('invite-failed')
  }
  await iRef.update({ tokensValidAfterAtCreate: core.msOf(user.tokensValidAfterTime), updatedAt: ctx.now() })
  const delivery = await deliver(ctx, n.email)
  await iRef.update({ delivery, updatedAt: ctx.now() })
  await audit(ctx, { action: 'invite', targetUid: uid, inviteId, result: 'ok' })
  return { inviteId, status: 'pending', expiresAt: now + core.INVITE_TTL_MS, delivery: deliveryOut(delivery) }
}

async function resendAction(ctx, inviteId, { via = 'resend' } = {}) {
  const inv = dataOf(await inviteRef(ctx, inviteId).get())
  const member = inv ? dataOf(await memberRef(ctx, inv.uid).get()) : null
  const d = core.decideResend({ invite: inv, member, now: ctx.now() })
  if (!d.ok) fail(d.error)
  if (d.then === 'send') {
    await ctx.db.runTransaction(async (t) => {
      const [i2, m2] = [dataOf(await t.get(inviteRef(ctx, inviteId))), dataOf(await t.get(memberRef(ctx, inv.uid)))]
      const again = core.decideResend({ invite: i2, member: m2, now: ctx.now() })
      if (!again.ok) fail(again.error)
      if (again.then !== 'send') fail('conflict')
      t.update(inviteRef(ctx, inviteId), { resendCount: (i2.resendCount || 0) + 1, updatedAt: ctx.now() })
    })
    const delivery = await deliver(ctx, inv.emailLower)
    await inviteRef(ctx, inviteId).update({ delivery, updatedAt: ctx.now() })
    await audit(ctx, { action: via === 'invite' ? 'invite-resend' : 'resend', targetUid: inv.uid, inviteId, result: 'ok' })
    return { inviteId, status: 'pending', expiresAt: inv.expiresAt, delivery: deliveryOut(delivery), resent: true }
  }
  // expired: a NEW invite replaces it (the old one is superseded), with a new expiry
  const user = await ctx.auth.getUser(inv.uid)
  const newId = core.inviteIdFrom(crypto.randomBytes(16))
  const now = ctx.now()
  await ctx.db.runTransaction(async (t) => {
    const [i2, m2, n2] = [dataOf(await t.get(inviteRef(ctx, inviteId))), dataOf(await t.get(memberRef(ctx, inv.uid))), await t.get(inviteRef(ctx, newId))]
    const again = core.decideResend({ invite: i2, member: m2, now })
    if (!again.ok) fail(again.error)
    if (again.then !== 'reissue' || n2.exists) fail('conflict')
    t.update(inviteRef(ctx, inviteId), { status: 'superseded', updatedAt: now })
    t.create(inviteRef(ctx, newId), core.newInvite({ inviteId: newId, uid: inv.uid, emailLower: inv.emailLower, now, tokensValidAfterAtCreate: core.msOf(user.tokensValidAfterTime) }))
    t.update(memberRef(ctx, inv.uid), { inviteId: newId, updatedAt: now, revision: (m2.revision || 0) + 1 })
  })
  const delivery = await deliver(ctx, inv.emailLower)
  await inviteRef(ctx, newId).update({ delivery, updatedAt: ctx.now() })
  await audit(ctx, { action: 'reissue', targetUid: inv.uid, inviteId: newId, result: 'ok' })
  return { inviteId: newId, status: 'pending', expiresAt: now + core.INVITE_TTL_MS, delivery: deliveryOut(delivery), reissued: true, supersedes: inviteId }
}

// A WITHDRAWN invitation (revoked, never activated) re-opened by inviting the address again: the Auth account is enabled,
// a NEW invite (pending, new expiry) is issued and the member record is 'invited' again. Auth first, then the records (a
// re-enabled account is still refused by the rules until a redeem). Access ended after activation never comes here.
async function reopenAction(ctx, uid) {
  await ctx.auth.updateUser(uid, { disabled: false })
  const user = await ctx.auth.getUser(uid)
  const newId = core.inviteIdFrom(crypto.randomBytes(16))
  const now = ctx.now()
  let emailLower = null
  await ctx.db.runTransaction(async (t) => {
    const [m2, n2] = [dataOf(await t.get(memberRef(ctx, uid))), await t.get(inviteRef(ctx, newId))]
    if (!core.isWithdrawnInvite(m2)) fail(m2 && m2.status === 'revoked' ? 'member-revoked' : 'conflict')
    if (n2.exists) fail('conflict')
    emailLower = m2.emailLower
    t.create(inviteRef(ctx, newId), core.newInvite({ inviteId: newId, uid, emailLower, now, tokensValidAfterAtCreate: core.msOf(user.tokensValidAfterTime) }))
    t.set(memberRef(ctx, uid), core.reopenMember(m2, newId, now))
  })
  const delivery = await deliver(ctx, emailLower)
  await inviteRef(ctx, newId).update({ delivery, updatedAt: ctx.now() })
  await audit(ctx, { action: 'reinvite', targetUid: uid, inviteId: newId, result: 'ok' })
  return { inviteId: newId, status: 'pending', expiresAt: now + core.INVITE_TTL_MS, delivery: deliveryOut(delivery), reopened: true }
}

// RECORDS FIRST, then Auth (security review L2): the transaction decides against the current records, so a redeem that
// races a withdrawal (or a revoke racing a reinstate) can never leave Auth changed for a transition that did not happen.
// The rules deny on the record at once; the Auth step only stops new sign-ins. A retry after a failed Auth step finds the
// record already in the target state and re-applies the Auth step (idempotent repair), answering 200 { repaired: true }.
async function applyAuth(ctx, uid, { disabled, revokeTokens }) {
  await ctx.auth.updateUser(uid, { disabled })
  if (revokeTokens) await ctx.auth.revokeRefreshTokens(uid)
}

async function revokeInviteAction(ctx, inviteId) {
  const inv = dataOf(await inviteRef(ctx, inviteId).get())
  const member = inv ? dataOf(await memberRef(ctx, inv.uid).get()) : null
  if (core.isRevokedInviteRepair({ invite: inv, member })) {
    await applyAuth(ctx, inv.uid, { disabled: true, revokeTokens: true })
    return { inviteId, status: 'revoked', repaired: true }
  }
  const d = core.decideRevokeInvite({ invite: inv, member })
  if (!d.ok) fail(d.error) // 'invite-redeemed': they are a member now — the panel says suspend / revoke access instead
  await ctx.db.runTransaction(async (t) => {
    const [i2, m2] = [dataOf(await t.get(inviteRef(ctx, inviteId))), dataOf(await t.get(memberRef(ctx, inv.uid)))]
    const again = core.decideRevokeInvite({ invite: i2, member: m2 })
    if (!again.ok) fail(again.error)
    t.update(inviteRef(ctx, inviteId), { status: 'revoked', updatedAt: ctx.now() })
    t.set(memberRef(ctx, inv.uid), core.transitionMember(m2, 'revoked', ctx.now()))
  })
  await applyAuth(ctx, inv.uid, { disabled: true, revokeTokens: true })
  await audit(ctx, { action: 'revokeInvite', targetUid: inv.uid, inviteId, result: 'ok' })
  return { inviteId, status: 'revoked' }
}

async function memberAction(ctx, action, uid) {
  const member = dataOf(await memberRef(ctx, uid).get())
  const rep = core.memberRepair(action, { member, targetUid: uid, ownerUid: ctx.ownerUid })
  if (rep) {
    await applyAuth(ctx, uid, rep.auth)
    return { uid, status: rep.status, repaired: true }
  }
  const d = core.decideMemberAction(action, { member, targetUid: uid, ownerUid: ctx.ownerUid })
  if (!d.ok) fail(d.error)
  await ctx.db.runTransaction(async (t) => {
    const m2 = dataOf(await t.get(memberRef(ctx, uid)))
    const again = core.decideMemberAction(action, { member: m2, targetUid: uid, ownerUid: ctx.ownerUid })
    if (!again.ok) fail(again.error)
    // revoking an account that never redeemed also closes its pending invite (every read before any write)
    const i2 = again.status === 'revoked' && m2.inviteId ? dataOf(await t.get(inviteRef(ctx, m2.inviteId))) : null
    t.set(memberRef(ctx, uid), core.transitionMember(m2, again.status, ctx.now()))
    if (i2 && i2.status === 'pending') t.update(inviteRef(ctx, m2.inviteId), { status: 'revoked', updatedAt: ctx.now() })
  })
  await applyAuth(ctx, uid, d.auth)
  await audit(ctx, { action, targetUid: uid, inviteId: member.inviteId || null, result: 'ok' })
  return { uid, status: d.status }
}

async function listAction(ctx) {
  const LIMIT = 500
  const ms = await ctx.db.collection('members').orderBy('createdAt', 'desc').limit(LIMIT).get()
  const members = ms.docs.map((d) => d.data())
  const ids = [...new Set(members.map((m) => m.inviteId).filter(Boolean))]
  const invites = ids.length ? (await ctx.db.getAll(...ids.map((id) => inviteRef(ctx, id)))).map(dataOf).filter(Boolean) : []
  const authUsers = []
  for (let i = 0; i < members.length; i += 100) {
    const r = await ctx.auth.getUsers(members.slice(i, i + 100).map((m) => ({ uid: m.uid })))
    authUsers.push(...r.users)
  }
  return { members: core.listRows({ members, invites, authUsers, now: ctx.now() }), truncated: ms.size >= LIMIT }
}

async function copyLinkAction(ctx, inviteId) {
  const inv = dataOf(await inviteRef(ctx, inviteId).get())
  const member = inv ? dataOf(await memberRef(ctx, inv.uid).get()) : null
  const d = core.decideCopyLink({ invite: inv, member, now: ctx.now() })
  if (!d.ok) fail(d.error)
  const link = await ctx.auth.generatePasswordResetLink(inv.emailLower, ctx.config.appUrl ? { url: ctx.config.appUrl } : undefined)
  const delivery = { state: 'owner-delivered', at: ctx.now(), detail: null }
  await inviteRef(ctx, inviteId).update({ delivery, updatedAt: ctx.now() })
  await audit(ctx, { action: 'copyLink', targetUid: inv.uid, inviteId, result: 'owner-delivered' })
  return { inviteId, link, ownerDelivered: true, delivery: deliveryOut(delivery) }
}

// ---------- invitee actions ----------
async function statusAction(ctx) {
  if (ctx.uid === ctx.ownerUid) return { state: 'owner' }
  const member = dataOf(await memberRef(ctx, ctx.uid).get())
  const invite = member && member.inviteId ? dataOf(await inviteRef(ctx, member.inviteId).get()) : null
  return { state: core.memberState({ uid: ctx.uid, ownerUid: ctx.ownerUid, member, invite, now: ctx.now() }) }
}

async function redeemAction(ctx) {
  if (ctx.uid === ctx.ownerUid) return { state: 'owner' }
  let authRecord = null
  try { authRecord = await ctx.auth.getUser(ctx.uid) } catch { authRecord = null }
  const out = await ctx.db.runTransaction(async (t) => {
    const member = dataOf(await t.get(memberRef(ctx, ctx.uid)))
    const invite = member && member.inviteId ? dataOf(await t.get(inviteRef(ctx, member.inviteId))) : null
    const d = core.decideRedeem({ uid: ctx.uid, ownerUid: ctx.ownerUid, token: ctx.token, member, invite, authRecord, now: ctx.now() })
    if (!d.ok) return d
    if (!d.idempotent) {
      t.set(memberRef(ctx, ctx.uid), core.transitionMember(member, 'active', ctx.now()))
      t.update(inviteRef(ctx, member.inviteId), { status: 'redeemed', redeemedAt: ctx.now(), updatedAt: ctx.now() })
    }
    return { ...d, inviteId: member.inviteId }
  })
  if (!out.ok) fail(out.error, { state: out.state })
  // the rules also require a VERIFIED address: the redemption is the proof, so Firebase records it (also repairs a
  // redemption whose verification step failed last time)
  if (!authRecord || authRecord.emailVerified !== true) await ctx.auth.updateUser(ctx.uid, { emailVerified: true })
  if (!out.idempotent) await audit(ctx, { action: 'redeem', targetUid: ctx.uid, inviteId: out.inviteId, result: out.proof })
  return { state: 'active', refreshToken: true, idempotent: out.idempotent === true }
}

// ---------- the handler ----------
function send(res, code, extra = {}) {
  return res.status(core.httpStatus(code)).json({ error: code, ...extra })
}

// deps (tests only): { db, auth, now, fetch, ownerUid, config: { webApiKey, appUrl }, identityBase, log }
async function handleMembers(req, res, deps = {}) {
  const log = deps.log || require('firebase-functions/logger')
  let action = null
  try {
    if (req.method !== 'POST') return send(res, 'method-not-allowed')
    const adminApp = deps.db && deps.auth ? null : require('./admin-app.js') // modular Admin SDK (SC-024)
    const auth = deps.auth || adminApp.auth()
    const db = deps.db || adminApp.db()
    const token = await verifyToken(req, auth)
    const v = core.validateRequest(req.body)
    if (!v.ok) return send(res, v.error)
    action = v.value.action
    const ownerUid = deps.ownerUid || policy.OWNER_UID
    const isOwner = token.uid === ownerUid
    const denied = core.authorise(action, isOwner)
    if (denied) return send(res, denied)
    const ctx = {
      db, auth, token, uid: token.uid, ownerUid, log,
      now: deps.now || (() => Date.now()),
      fetch: deps.fetch || globalThis.fetch,
      config: deps.config || readConfig(),
      identityBase: deps.identityBase || identityBase(),
    }
    const bucket = core.bucketFor(action)
    if (bucket) await consumeRate(ctx, bucket)
    let out
    switch (action) {
      case 'invite': out = await inviteAction(ctx, v.value.email); break
      case 'resend': out = await resendAction(ctx, v.value.inviteId); break
      case 'revokeInvite': out = await revokeInviteAction(ctx, v.value.inviteId); break
      case 'suspend': case 'reinstate': case 'revokeMember': out = await memberAction(ctx, action, v.value.uid); break
      case 'list': out = await listAction(ctx); break
      case 'copyLink': out = await copyLinkAction(ctx, v.value.inviteId); break
      case 'status': out = await statusAction(ctx); break
      case 'redeem': out = await redeemAction(ctx); break
      default: return send(res, 'bad-request')
    }
    log.info('members', { action, result: 'ok' })
    return res.json(out)
  } catch (e) {
    if (e instanceof MembersError) {
      log.info('members', { action, result: e.code })
      if (e.code === 'rate-limited' && e.extra.retryAfterSeconds) res.set('Retry-After', String(e.extra.retryAfterSeconds))
      return send(res, e.code, e.extra)
    }
    // codes only: an error message can carry an address or a uid
    log.error('members failed', { action, code: (e && typeof e.code === 'string' && e.code.slice(0, 60)) || null })
    return send(res, 'members-failed')
  }
}

// WEB_API_KEY (the project's public Web API key, used to ask Firebase to send its reset email) and APP_URL (the continue
// URL after the reset). Functions params (functions/.env.<project>, or answered at deploy); both may be empty: no key ->
// delivery 'not-sent' (the owner copies the link instead), no URL -> Firebase's default page. Declared at load time so a
// deploy knows them; read only inside a request.
const { defineString } = require('firebase-functions/params')
const WEB_API_KEY = defineString('WEB_API_KEY', { default: '' })
const APP_URL = defineString('APP_URL', { default: '' })
function readConfig() {
  return { webApiKey: String(WEB_API_KEY.value() || ''), appUrl: String(APP_URL.value() || '') }
}

module.exports = { handleMembers, MEMBERS_OPTS, MembersError, _internal: { hashKey, identityBase } }
