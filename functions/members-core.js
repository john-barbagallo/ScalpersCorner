// MEMBER MANAGEMENT — the PURE decisions of the `members` Function (functions/members.js): request validation, email
// normalisation, the member / invite state machine, rate-limit arithmetic, admission and list shaping, error -> HTTP
// status. No Firebase, no I/O, no clock (every function takes `now` in epoch ms). docs/cockpit2/V2_2_MEMBERS.md.
//
//   members/{uid}.status:      invited -> active <-> suspended;  invited | active | suspended -> revoked (terminal)
//   invites/{inviteId}.status: pending -> redeemed | revoked | superseded (each terminal)

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const INVITE_TTL_MS = 7 * DAY

// fixed windows; every window of a bucket must have room for the request to pass
const RATE_LIMITS = Object.freeze({
  owner: Object.freeze([Object.freeze({ name: 'h', ms: HOUR, max: 10 }), Object.freeze({ name: 'd', ms: DAY, max: 30 })]), // invite + resend + copyLink
  member: Object.freeze([Object.freeze({ name: 'h', ms: HOUR, max: 20 })]), // status + redeem, per uid
})

const OWNER_ACTIONS = Object.freeze(['invite', 'resend', 'revokeInvite', 'suspend', 'reinstate', 'revokeMember', 'list', 'copyLink'])
const INVITEE_ACTIONS = Object.freeze(['status', 'redeem'])
const RATE_LIMITED = Object.freeze({ invite: 'owner', resend: 'owner', copyLink: 'owner', status: 'member', redeem: 'member' })

const MEMBER_STATUSES = Object.freeze(['invited', 'active', 'suspended', 'revoked'])
const INVITE_STATUSES = Object.freeze(['pending', 'redeemed', 'revoked', 'superseded'])
const DELIVERY_STATES = Object.freeze(['accepted-by-firebase', 'not-sent', 'failed', 'owner-delivered'])

const INVITE_ID_RE = /^i-[0-9a-f]{32}$/
const UID_RE = /^[A-Za-z0-9_-]{1,128}$/
const MAX_EMAIL = 254
const MAX_LOCAL = 64

// -> { ok: true, email } (trimmed, lower-cased) | { ok: false, error: 'bad-email' }
function normaliseEmail(raw) {
  if (typeof raw !== 'string' || raw.length > 1024) return { ok: false, error: 'bad-email' }
  const email = raw.trim().toLowerCase()
  if (!email || email.length > MAX_EMAIL) return { ok: false, error: 'bad-email' }
  // whitespace, control characters and the characters that only appear in quoted / display-name forms
  if (/[\s\x00-\x1f\x7f"(),:;<>[\\\]]/.test(email)) return { ok: false, error: 'bad-email' }
  const at = email.lastIndexOf('@')
  if (at <= 0 || email.indexOf('@') !== at) return { ok: false, error: 'bad-email' }
  const local = email.slice(0, at), domain = email.slice(at + 1)
  if (local.length > MAX_LOCAL || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return { ok: false, error: 'bad-email' }
  if (domain.length > 253 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(domain)) return { ok: false, error: 'bad-email' }
  if (!/^[a-z][a-z0-9-]*[a-z0-9]$/.test(domain.slice(domain.lastIndexOf('.') + 1))) return { ok: false, error: 'bad-email' }
  return { ok: true, email }
}

// 'i-' + 32 lower-case hex from 16 random bytes (the caller supplies them: crypto.randomBytes(16))
function inviteIdFrom(bytes) {
  if (!bytes || bytes.length !== 16) throw new Error('16 random bytes required')
  return 'i-' + Buffer.from(bytes).toString('hex')
}
// a Firebase-style uid (28 letters and digits) from random bytes; rejection sampling keeps every letter equally likely
const UID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
function uidFrom(bytes) {
  let out = ''
  for (const b of bytes) {
    if (b >= 248) continue // 248 = 4 * 62
    out += UID_ALPHABET[b % 62]
    if (out.length === 28) return out
  }
  throw new Error('not enough random bytes for a uid')
}

// -> { ok: true, value: { action, email?, inviteId?, uid? } } | { ok: false, error: 'bad-request' }
function validateRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'bad-request' }
  const { action } = body
  if (!OWNER_ACTIONS.includes(action) && !INVITEE_ACTIONS.includes(action)) return { ok: false, error: 'bad-request' }
  if (action === 'invite') {
    if (typeof body.email !== 'string') return { ok: false, error: 'bad-request' }
    return { ok: true, value: { action, email: body.email } }
  }
  if (['resend', 'revokeInvite', 'copyLink'].includes(action)) {
    if (typeof body.inviteId !== 'string' || !INVITE_ID_RE.test(body.inviteId)) return { ok: false, error: 'bad-request' }
    return { ok: true, value: { action, inviteId: body.inviteId } }
  }
  if (['suspend', 'reinstate', 'revokeMember'].includes(action)) {
    if (typeof body.uid !== 'string' || !UID_RE.test(body.uid)) return { ok: false, error: 'bad-request' }
    return { ok: true, value: { action, uid: body.uid } }
  }
  return { ok: true, value: { action } } // list, status, redeem: nothing else is read from the body
}

// may this caller run this action? -> null (yes) | 'forbidden'
function authorise(action, isOwner) {
  if (OWNER_ACTIONS.includes(action)) return isOwner ? null : 'forbidden'
  if (INVITEE_ACTIONS.includes(action)) return null
  return 'forbidden'
}

// ---------- rate limits ----------
// doc: { [windowName]: { start, count } } | null. -> { ok, next (the document to store), retryAfterMs }
function rateLimit(doc, now, windows) {
  const next = {}
  let ok = true, retryAfterMs = 0
  for (const w of windows) {
    const prev = doc && doc[w.name]
    const live = prev && Number.isFinite(prev.start) && now >= prev.start && now - prev.start < w.ms
    const cur = live ? { start: prev.start, count: Math.max(0, Number(prev.count) || 0) } : { start: now, count: 0 }
    if (cur.count >= w.max) { ok = false; retryAfterMs = Math.max(retryAfterMs, cur.start + w.ms - now) }
    next[w.name] = cur
  }
  if (ok) for (const w of windows) next[w.name] = { start: next[w.name].start, count: next[w.name].count + 1 }
  return { ok, next, retryAfterMs }
}
const bucketFor = (action) => RATE_LIMITED[action] || null

// ---------- invites ----------
const isExpired = (invite, now) => !invite || !Number.isFinite(invite.expiresAt) || now >= invite.expiresAt

function newInvite({ inviteId, uid, emailLower, now, tokensValidAfterAtCreate = null }) {
  return {
    inviteId, uid, emailLower, status: 'pending', createdAt: now, expiresAt: now + INVITE_TTL_MS, redeemedAt: null,
    tokensValidAfterAtCreate, delivery: { state: 'not-sent', at: null, detail: null }, resendCount: 0, updatedAt: now,
  }
}
function newMember({ uid, emailLower, inviteId, now }) {
  return { uid, emailLower, status: 'invited', inviteId, createdAt: now, activatedAt: null, suspendedAt: null, revokedAt: null, updatedAt: now, revision: 1 }
}

// a WITHDRAWN invitation: revoked before it was ever redeemed (never active). Only this kind of revoked record may be
// re-opened by a new invite; access ended after activation stays terminal.
const isWithdrawnInvite = (member) => Boolean(member) && member.status === 'revoked' && (member.activatedAt == null)

// invite {email} for an address that already has an Auth account.
// -> { ok: true, then: 'resend' | 'reopen' } | { ok: false, error }
function decideExistingAccount({ member, authUid, ownerUid }) {
  if (authUid === ownerUid) return { ok: false, error: 'self-invite' }
  if (!member) return { ok: false, error: 'account-exists' } // never take over an account that no invite created
  if (member.status === 'invited') return { ok: true, then: 'resend' }
  if (member.status === 'active') return { ok: false, error: 'already-member' }
  if (member.status === 'suspended') return { ok: false, error: 'member-suspended' }
  if (isWithdrawnInvite(member)) return { ok: true, then: 'reopen' }
  if (member.status === 'revoked') return { ok: false, error: 'member-revoked' }
  return { ok: false, error: 'account-exists' }
}

// the member record after a re-opened invitation: invited again, the new invite, history stamps kept
function reopenMember(member, inviteId, now) {
  return { ...member, status: 'invited', inviteId, updatedAt: now, revision: (Number(member.revision) || 0) + 1, reopenedAt: now }
}

const terminalInviteError = (invite) => (invite.status === 'revoked' ? 'invite-revoked' : invite.status === 'redeemed' ? 'invite-redeemed' : invite.status === 'superseded' ? 'invite-superseded' : invite.status !== 'pending' ? 'not-found' : null)

// resend {inviteId}. -> { ok: true, then: 'send' | 'reissue' } | { ok: false, error }
function decideResend({ invite, member, now }) {
  if (!invite) return { ok: false, error: 'not-found' }
  const t = terminalInviteError(invite)
  if (t) return { ok: false, error: t }
  if (!member || member.uid !== invite.uid || member.inviteId !== invite.inviteId) return { ok: false, error: 'not-found' }
  if (member.status !== 'invited') return { ok: false, error: member.status === 'revoked' ? 'member-revoked' : member.status === 'suspended' ? 'member-suspended' : 'already-member' }
  return { ok: true, then: isExpired(invite, now) ? 'reissue' : 'send' }
}

// revokeInvite {inviteId}. -> { ok: true } | { ok: false, error }
function decideRevokeInvite({ invite, member }) {
  if (!invite) return { ok: false, error: 'not-found' }
  const t = terminalInviteError(invite)
  if (t) return { ok: false, error: t }
  if (!member || member.uid !== invite.uid) return { ok: false, error: 'not-found' }
  if (member.status !== 'invited') return { ok: false, error: member.status === 'revoked' ? 'member-revoked' : 'already-member' }
  return { ok: true }
}

// copyLink {inviteId}: only for a live pending invite. -> { ok: true } | { ok: false, error }
function decideCopyLink({ invite, member, now }) {
  const r = decideResend({ invite, member, now })
  if (!r.ok) return r
  if (r.then === 'reissue') return { ok: false, error: 'invite-expired' }
  return { ok: true }
}

// suspend | reinstate | revokeMember {uid}. -> { ok: true, status, auth: { disabled, revokeTokens } } | { ok: false, error }
function decideMemberAction(action, { member, targetUid, ownerUid }) {
  if (targetUid === ownerUid) return { ok: false, error: 'owner-target' }
  if (!member) return { ok: false, error: 'not-found' }
  const s = member.status
  if (s === 'revoked') return { ok: false, error: 'member-revoked' }
  if (action === 'suspend') {
    if (s !== 'active') return { ok: false, error: s === 'suspended' ? 'member-suspended' : 'not-active' }
    return { ok: true, status: 'suspended', auth: { disabled: true, revokeTokens: true } }
  }
  if (action === 'reinstate') {
    if (s !== 'suspended') return { ok: false, error: 'not-suspended' }
    return { ok: true, status: 'active', auth: { disabled: false, revokeTokens: false } }
  }
  if (action === 'revokeMember') return { ok: true, status: 'revoked', auth: { disabled: true, revokeTokens: true } }
  return { ok: false, error: 'bad-request' }
}

// IDEMPOTENT REPAIR (records first, then Auth — security review L2): the record is already in the action's target state,
// so only the Auth step is (re)applied. -> null | { status, auth }. reinstate on an ACTIVE member re-enables; suspend on a
// SUSPENDED one and revokeMember on a REVOKED one re-disable. Never for the owner.
const TARGET = Object.freeze({ suspend: 'suspended', reinstate: 'active', revokeMember: 'revoked' })
const AUTH_FOR = Object.freeze({ suspended: { disabled: true, revokeTokens: true }, active: { disabled: false, revokeTokens: false }, revoked: { disabled: true, revokeTokens: true } })
function memberRepair(action, { member, targetUid, ownerUid }) {
  if (targetUid === ownerUid || !member || !TARGET[action]) return null
  if (member.status !== TARGET[action]) return null
  return { status: member.status, auth: AUTH_FOR[member.status] }
}
// revokeInvite retried: invite AND member already revoked -> re-apply the Auth step only
const isRevokedInviteRepair = ({ invite, member }) => Boolean(invite && member && invite.status === 'revoked' && member.status === 'revoked' && member.uid === invite.uid && member.inviteId === invite.inviteId)

// a member document after a transition (revision + 1, the matching time stamp)
function transitionMember(member, status, now) {
  const out = { ...member, status, updatedAt: now, revision: (Number(member.revision) || 0) + 1 }
  if (status === 'active' && member.status === 'invited') out.activatedAt = now
  if (status === 'suspended') out.suspendedAt = now
  if (status === 'revoked') out.revokedAt = now
  return out
}

// ---------- invitee side ----------
// status: the caller's OWN state. -> 'owner' | 'active' | 'invited' | 'expired' | 'suspended' | 'revoked' | 'none'
function memberState({ uid, ownerUid, member, invite, now }) {
  if (uid === ownerUid) return 'owner'
  if (!member || member.uid !== uid) return 'none'
  if (member.status === 'active') return 'active'
  if (member.status === 'suspended') return 'suspended'
  if (member.status === 'revoked') return 'revoked'
  if (member.status !== 'invited') return 'none'
  if (!invite || invite.uid !== uid || invite.inviteId !== member.inviteId) return 'none'
  if (invite.status === 'revoked') return 'revoked'
  if (invite.status !== 'pending') return 'none'
  return isExpired(invite, now) ? 'expired' : 'invited'
}

const msOf = (v) => {
  if (v == null || v === '') return null
  const n = typeof v === 'number' ? v : Date.parse(v)
  return Number.isFinite(n) ? n : null
}

// redeem: the transaction's decision.
//   token: the decoded ID token (uid, email, email_verified, firebase.sign_in_provider)
//   authRecord: the Auth record { tokensValidAfterTime (UTC string or ms), disabled, email }
// -> { ok: true, idempotent?, proof? } | { ok: false, state, error }
function decideRedeem({ uid, ownerUid, token, member, invite, authRecord, now }) {
  const state = memberState({ uid, ownerUid, member, invite, now })
  if (state === 'owner') return { ok: false, state, error: 'redeem-refused' }
  if (state === 'active') return { ok: true, idempotent: true }
  if (state !== 'invited') return { ok: false, state, error: state === 'none' ? 'redeem-refused' : 'invite-' + state }
  const provider = token && token.firebase && token.firebase.sign_in_provider
  if (provider !== 'password') return { ok: false, state, error: 'redeem-refused' }
  const tokenEmail = typeof (token && token.email) === 'string' ? token.email.trim().toLowerCase() : ''
  if (!tokenEmail || tokenEmail !== invite.emailLower || tokenEmail !== member.emailLower) return { ok: false, state, error: 'redeem-refused' }
  if (!authRecord || authRecord.disabled) return { ok: false, state, error: 'redeem-refused' }
  if (typeof authRecord.email !== 'string' || authRecord.email.toLowerCase() !== invite.emailLower) return { ok: false, state, error: 'redeem-refused' }
  // proof that the invitee controls the address: Firebase verified it, or the random password (set at invite time, never
  // returned or stored) was replaced after the invite was created — only possible through a reset link sent to that address
  const verified = token.email_verified === true
  const after = msOf(authRecord.tokensValidAfterTime)
  const atCreate = msOf(invite.tokensValidAfterAtCreate)
  const passwordReplaced = after != null && atCreate != null && after > atCreate
  if (!verified && !passwordReplaced) return { ok: false, state, error: 'unproven' }
  return { ok: true, proof: verified ? 'email-verified' : 'password-replaced' }
}

// ---------- owner list ----------
function admissionState(authUser) {
  if (!authUser || authUser.disabled) return 'disabled'
  return authUser.emailVerified ? 'verified' : 'pending verification'
}
// one row per member (its current invite joined), newest first
function listRows({ members, invites, authUsers, now }) {
  const inv = new Map(invites.map((i) => [i.inviteId, i]))
  const au = new Map(authUsers.filter(Boolean).map((u) => [u.uid, u]))
  return members
    .map((m) => {
      const i = inv.get(m.inviteId) || null
      const u = au.get(m.uid) || null
      return {
        uid: m.uid,
        email: m.emailLower,
        status: m.status,
        // security review L3: the address the account signs in with NOW (an invitee can change it), flagged when it is not
        // the invited one
        authEmail: u && typeof u.email === 'string' ? u.email.toLowerCase() : null,
        emailChanged: Boolean(u && typeof u.email === 'string' && u.email.toLowerCase() !== m.emailLower),
        admission: admissionState(u),
        createdAt: m.createdAt ?? null,
        activatedAt: m.activatedAt ?? null,
        suspendedAt: m.suspendedAt ?? null,
        revokedAt: m.revokedAt ?? null,
        lastSignIn: msOf(u && u.metadata && u.metadata.lastSignInTime),
        invite: i ? {
          inviteId: i.inviteId,
          status: i.status,
          expiresAt: i.expiresAt ?? null,
          expired: i.status === 'pending' && isExpired(i, now),
          delivery: { state: (i.delivery && i.delivery.state) || 'not-sent', at: (i.delivery && i.delivery.at) ?? null },
          resendCount: i.resendCount || 0,
        } : null,
      }
    })
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
}

// ---------- delivery ----------
// the provider's answer -> delivery state. ONLY an HTTP 200 means Firebase ACCEPTED the email for sending (never "delivered").
function deliveryFrom({ keyPresent, status, at }) {
  if (!keyPresent) return { state: 'not-sent', at, detail: 'no-api-key' }
  if (status === 200) return { state: 'accepted-by-firebase', at, detail: null }
  return { state: 'failed', at, detail: status ? 'http-' + status : 'network' }
}

// ---------- errors ----------
const STATUS = Object.freeze({
  'bad-request': 400, 'bad-email': 400, 'self-invite': 400, 'owner-target': 400,
  unauthorized: 401,
  forbidden: 403, 'redeem-refused': 403, unproven: 403,
  'not-found': 404,
  'method-not-allowed': 405,
  'already-member': 409, 'member-suspended': 409, 'member-revoked': 409, 'account-exists': 409, 'invite-revoked': 409,
  'invite-redeemed': 409, 'invite-superseded': 409, 'invite-expired': 409, 'not-active': 409, 'not-suspended': 409, conflict: 409,
  'rate-limited': 429,
  'members-failed': 500, 'invite-failed': 502,
})
const httpStatus = (code) => STATUS[code] || 500

module.exports = {
  HOUR, DAY, INVITE_TTL_MS, RATE_LIMITS, OWNER_ACTIONS, INVITEE_ACTIONS, RATE_LIMITED, MEMBER_STATUSES, INVITE_STATUSES, DELIVERY_STATES,
  INVITE_ID_RE, normaliseEmail, inviteIdFrom, uidFrom, validateRequest, authorise, rateLimit, bucketFor, isExpired, newInvite, newMember,
  memberRepair, isRevokedInviteRepair, decideExistingAccount, isWithdrawnInvite, reopenMember, decideResend, decideRevokeInvite, decideCopyLink, decideMemberAction, transitionMember, memberState, decideRedeem,
  admissionState, listRows, deliveryFrom, httpStatus, msOf,
}
