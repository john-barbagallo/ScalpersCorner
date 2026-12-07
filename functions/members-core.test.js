// MEMBER MANAGEMENT — the pure decisions (members-core.js) and the handler's gate (members.js) in-process.
// SYNTHETIC uids / addresses only; no network, no Firebase.
import { describe, it, expect, vi } from 'vitest'
import { createRequire } from 'node:module'

const req = createRequire(import.meta.url)
const core = req('./members-core.js')
const { handleMembers } = req('./members.js')

const OWNER = 'synthetic-owner-uid'
const U = 'synthetic-member-uid'
const T0 = Date.parse('2026-11-07T12:00:00.000Z')
const IID = 'i-' + 'a'.repeat(32)
const member = (o = {}) => ({ ...core.newMember({ uid: U, emailLower: 'm@example.test', inviteId: IID, now: T0 }), ...o })
const invite = (o = {}) => ({ ...core.newInvite({ inviteId: IID, uid: U, emailLower: 'm@example.test', now: T0, tokensValidAfterAtCreate: T0 }), ...o })
const token = (o = {}) => ({ uid: U, email: 'm@example.test', email_verified: false, firebase: { sign_in_provider: 'password' }, ...o })
const authRec = (o = {}) => ({ uid: U, email: 'm@example.test', disabled: false, tokensValidAfterTime: new Date(T0 + 60000).toUTCString(), ...o })

describe('email normalisation', () => {
  it('trims and lower-cases a valid address', () => {
    expect(core.normaliseEmail('  Alice.Smith+tag@Example.TEST ')).toEqual({ ok: true, email: 'alice.smith+tag@example.test' })
  })
  it.each([
    ['', 'empty'], ['no-at-sign', 'no @'], ['a@b', 'no dot in domain'], ['@example.test', 'no local part'], ['a@@example.test', 'two @'],
    ['a b@example.test', 'space'], ['a@exa mple.test', 'space in domain'], ['"a"@example.test', 'quoted'], ['a@example.test\n', 'newline inside after trim? no'],
    ['Name <a@example.test>', 'display name'], ['a..b@example.test', 'double dot'], ['.a@example.test', 'leading dot'], ['a@-example.test', 'label starts with hyphen'],
    ['a@example.1', 'numeric TLD'], ['x'.repeat(65) + '@example.test', 'local part > 64'], ['a@' + 'b'.repeat(250) + '.test', 'over 254'],
  ])('refuses %j (%s)', (raw) => {
    const r = core.normaliseEmail(raw)
    if (raw === 'a@example.test\n') expect(r.ok).toBe(true) // a trailing newline is trimmed like any whitespace
    else expect(r).toEqual({ ok: false, error: 'bad-email' })
  })
  it('refuses a non-string and absurd input', () => {
    expect(core.normaliseEmail(null).ok).toBe(false)
    expect(core.normaliseEmail({ toString: () => 'a@example.test' }).ok).toBe(false)
    expect(core.normaliseEmail('a'.repeat(5000)).ok).toBe(false)
  })
})

describe('ids', () => {
  it('invite ids are i- + 32 hex', () => {
    const id = core.inviteIdFrom(Buffer.alloc(16, 0xab))
    expect(id).toBe('i-' + 'ab'.repeat(16))
    expect(core.INVITE_ID_RE.test(id)).toBe(true)
    expect(() => core.inviteIdFrom(Buffer.alloc(8))).toThrow()
  })
  it('uids are 28 letters and digits, uniform (bytes >= 248 skipped)', () => {
    const bytes = Buffer.from([...Array(10).fill(255), ...Array.from({ length: 40 }, (_, i) => i)])
    const uid = core.uidFrom(bytes)
    expect(uid).toMatch(/^[A-Za-z0-9]{28}$/)
    expect(uid.startsWith('ABCD')).toBe(true)
    expect(() => core.uidFrom(Buffer.alloc(30, 255))).toThrow()
  })
})

describe('request validation + authorisation', () => {
  it('accepts each action with exactly its field', () => {
    expect(core.validateRequest({ action: 'invite', email: 'x' })).toEqual({ ok: true, value: { action: 'invite', email: 'x' } })
    for (const a of ['resend', 'revokeInvite', 'copyLink']) expect(core.validateRequest({ action: a, inviteId: IID }).ok).toBe(true)
    for (const a of ['suspend', 'reinstate', 'revokeMember']) expect(core.validateRequest({ action: a, uid: U }).ok).toBe(true)
    for (const a of ['list', 'status', 'redeem']) expect(core.validateRequest({ action: a, uid: 'ignored' })).toEqual({ ok: true, value: { action: a } })
  })
  it('refuses unknown actions, wrong shapes and malformed ids', () => {
    for (const b of [null, [], 'invite', {}, { action: 'delete' }, { action: 'invite' }, { action: 'invite', email: 3 }, { action: 'resend', inviteId: 'i-xyz' },
      { action: 'resend', inviteId: '../members/x' }, { action: 'suspend' }, { action: 'suspend', uid: 'a/b' }, { action: 'suspend', uid: '' }, { action: '__proto__' }]) {
      expect(core.validateRequest(b)).toEqual({ ok: false, error: 'bad-request' })
    }
  })
  it('every owner action is forbidden to anyone else; status and redeem are open to any signed-in account', () => {
    for (const a of core.OWNER_ACTIONS) { expect(core.authorise(a, false)).toBe('forbidden'); expect(core.authorise(a, true)).toBeNull() }
    for (const a of core.INVITEE_ACTIONS) { expect(core.authorise(a, false)).toBeNull(); expect(core.authorise(a, true)).toBeNull() }
    expect(core.authorise('nope', true)).toBe('forbidden')
  })
})

describe('rate limits', () => {
  const W = core.RATE_LIMITS.owner
  it('owner: 10 per hour, then refused until the window rolls', () => {
    let doc = null
    for (let i = 0; i < 10; i++) { const r = core.rateLimit(doc, T0 + i, W); expect(r.ok).toBe(true); doc = r.next }
    const no = core.rateLimit(doc, T0 + 11, W)
    expect(no.ok).toBe(false)
    expect(no.retryAfterMs).toBe(core.HOUR - 11)
    expect(no.next).toEqual(doc) // a refused request does not count
    expect(core.rateLimit(doc, T0 + core.HOUR, W).ok).toBe(true)
  })
  it('owner: 30 per day even when spread over hours', () => {
    let doc = null
    for (let i = 0; i < 30; i++) { const r = core.rateLimit(doc, T0 + Math.floor(i / 10) * core.HOUR + i, W); expect(r.ok).toBe(true); doc = r.next }
    const no = core.rateLimit(doc, T0 + 3 * core.HOUR + 100, W)
    expect(no.ok).toBe(false)
    expect(core.rateLimit(doc, T0 + core.DAY, W).ok).toBe(true)
  })
  it('member: 20 per hour', () => {
    let doc = null
    for (let i = 0; i < 20; i++) doc = core.rateLimit(doc, T0, core.RATE_LIMITS.member).next
    expect(core.rateLimit(doc, T0, core.RATE_LIMITS.member).ok).toBe(false)
  })
  it('a garbage or future-dated counter starts a fresh window instead of locking out forever', () => {
    expect(core.rateLimit({ h: { start: 'x', count: 999 } }, T0, W).ok).toBe(true)
    expect(core.rateLimit({ h: { start: T0 + core.DAY * 10, count: 999 }, d: { start: T0 + 1, count: 999 } }, T0, W).ok).toBe(true)
  })
  it('which actions are limited', () => {
    expect(['invite', 'resend', 'copyLink'].map(core.bucketFor)).toEqual(['owner', 'owner', 'owner'])
    expect(['status', 'redeem'].map(core.bucketFor)).toEqual(['member', 'member'])
    expect(['list', 'suspend', 'reinstate', 'revokeMember', 'revokeInvite'].map(core.bucketFor)).toEqual([null, null, null, null, null])
  })
})

describe('invite for an address that already has an account', () => {
  it('owner -> self-invite; no member record -> account-exists (never taken over)', () => {
    expect(core.decideExistingAccount({ member: null, authUid: OWNER, ownerUid: OWNER })).toEqual({ ok: false, error: 'self-invite' })
    expect(core.decideExistingAccount({ member: null, authUid: U, ownerUid: OWNER })).toEqual({ ok: false, error: 'account-exists' })
  })
  it('invited -> resend; active / suspended / revoked -> refused with its own code', () => {
    expect(core.decideExistingAccount({ member: member(), authUid: U, ownerUid: OWNER })).toEqual({ ok: true, then: 'resend' })
    expect(core.decideExistingAccount({ member: member({ status: 'active' }), authUid: U, ownerUid: OWNER }).error).toBe('already-member')
    expect(core.decideExistingAccount({ member: member({ status: 'suspended' }), authUid: U, ownerUid: OWNER }).error).toBe('member-suspended')
    expect(core.decideExistingAccount({ member: member({ status: 'revoked', activatedAt: T0 + 5 }), authUid: U, ownerUid: OWNER }).error).toBe('member-revoked')
  })
  it('a WITHDRAWN invitation (revoked, never activated) is re-opened; access ended after activation stays terminal', () => {
    expect(core.decideExistingAccount({ member: member({ status: 'revoked', revokedAt: T0 + 1 }), authUid: U, ownerUid: OWNER })).toEqual({ ok: true, then: 'reopen' })
    expect(core.isWithdrawnInvite(member({ status: 'revoked', activatedAt: null }))).toBe(true)
    expect(core.isWithdrawnInvite(member({ status: 'revoked', activatedAt: T0 }))).toBe(false)
    expect(core.isWithdrawnInvite(member({ status: 'invited' }))).toBe(false)
    expect(core.isWithdrawnInvite(null)).toBe(false)
    // suspend / reinstate / revokeMember never re-open it: only a new invite does
    expect(core.decideMemberAction('reinstate', { member: member({ status: 'revoked' }), targetUid: U, ownerUid: OWNER }).error).toBe('member-revoked')
  })
  it('reopenMember: invited again with the new invite, revision forward, history kept', () => {
    const m = core.reopenMember(member({ status: 'revoked', revokedAt: T0 + 1, revision: 2 }), 'i-' + 'd'.repeat(32), T0 + 9)
    expect(m).toMatchObject({ status: 'invited', inviteId: 'i-' + 'd'.repeat(32), revision: 3, updatedAt: T0 + 9, reopenedAt: T0 + 9, revokedAt: T0 + 1, activatedAt: null })
  })
})

describe('resend / revoke invite / copy link', () => {
  it('pending + live -> send; pending + expired -> reissue (exactly at expiry counts as expired)', () => {
    expect(core.decideResend({ invite: invite(), member: member(), now: T0 + 1 })).toEqual({ ok: true, then: 'send' })
    expect(core.decideResend({ invite: invite(), member: member(), now: T0 + core.INVITE_TTL_MS })).toEqual({ ok: true, then: 'reissue' })
  })
  it('terminal invites are refused', () => {
    for (const [s, e] of [['revoked', 'invite-revoked'], ['redeemed', 'invite-redeemed'], ['superseded', 'invite-superseded'], ['weird', 'not-found']]) {
      expect(core.decideResend({ invite: invite({ status: s }), member: member(), now: T0 }).error).toBe(e)
      expect(core.decideRevokeInvite({ invite: invite({ status: s }), member: member() }).error).toBe(e)
    }
    expect(core.decideResend({ invite: null, member: null, now: T0 }).error).toBe('not-found')
  })
  it('an invite that is not the member\'s current one is not found (a superseded id cannot be resent by guessing)', () => {
    expect(core.decideResend({ invite: invite(), member: member({ inviteId: 'i-' + 'b'.repeat(32) }), now: T0 }).error).toBe('not-found')
    expect(core.decideResend({ invite: invite(), member: member({ uid: 'other' }), now: T0 }).error).toBe('not-found')
  })
  it('a member who is no longer invited cannot be resent to', () => {
    expect(core.decideResend({ invite: invite(), member: member({ status: 'active' }), now: T0 }).error).toBe('already-member')
    expect(core.decideResend({ invite: invite(), member: member({ status: 'revoked' }), now: T0 }).error).toBe('member-revoked')
  })
  it('revokeInvite: pending + invited -> ok', () => {
    expect(core.decideRevokeInvite({ invite: invite(), member: member() })).toEqual({ ok: true })
    expect(core.decideRevokeInvite({ invite: invite(), member: member({ status: 'active' }) }).error).toBe('already-member')
  })
  it('copyLink only for a live pending invite', () => {
    expect(core.decideCopyLink({ invite: invite(), member: member(), now: T0 })).toEqual({ ok: true })
    expect(core.decideCopyLink({ invite: invite(), member: member(), now: T0 + core.INVITE_TTL_MS }).error).toBe('invite-expired')
    expect(core.decideCopyLink({ invite: invite({ status: 'revoked' }), member: member(), now: T0 }).error).toBe('invite-revoked')
  })
})

describe('suspend / reinstate / revoke access', () => {
  const act = (a, m, target = U) => core.decideMemberAction(a, { member: m, targetUid: target, ownerUid: OWNER })
  it('never on the owner', () => {
    for (const a of ['suspend', 'reinstate', 'revokeMember']) expect(act(a, member({ uid: OWNER, status: 'active' }), OWNER).error).toBe('owner-target')
  })
  it('active -> suspended (disable + revoke tokens); suspended -> active (enable)', () => {
    expect(act('suspend', member({ status: 'active' }))).toEqual({ ok: true, status: 'suspended', auth: { disabled: true, revokeTokens: true } })
    expect(act('reinstate', member({ status: 'suspended' }))).toEqual({ ok: true, status: 'active', auth: { disabled: false, revokeTokens: false } })
  })
  it('wrong starting states are refused', () => {
    expect(act('suspend', member()).error).toBe('not-active')
    expect(act('suspend', member({ status: 'suspended' })).error).toBe('member-suspended')
    expect(act('reinstate', member({ status: 'active' })).error).toBe('not-suspended')
    expect(act('reinstate', member()).error).toBe('not-suspended')
    expect(act('suspend', null).error).toBe('not-found')
  })
  it('revoked is terminal: from invited, active or suspended; nothing after', () => {
    for (const s of ['invited', 'active', 'suspended']) expect(act('revokeMember', member({ status: s })).status).toBe('revoked')
    for (const a of ['suspend', 'reinstate', 'revokeMember']) expect(act(a, member({ status: 'revoked' })).error).toBe('member-revoked')
  })
  it('transitions stamp the time and move the revision forward', () => {
    const a = core.transitionMember(member(), 'active', T0 + 5)
    expect(a).toMatchObject({ status: 'active', activatedAt: T0 + 5, revision: 2, updatedAt: T0 + 5 })
    const s = core.transitionMember(a, 'suspended', T0 + 6)
    expect(s).toMatchObject({ status: 'suspended', suspendedAt: T0 + 6, activatedAt: T0 + 5, revision: 3 })
    const back = core.transitionMember(s, 'active', T0 + 7)
    expect(back.activatedAt).toBe(T0 + 5) // reinstating is not a new activation
    expect(core.transitionMember(back, 'revoked', T0 + 8)).toMatchObject({ revokedAt: T0 + 8, revision: 5 })
  })
})

describe('security review L2: idempotent Auth repair (records first, then Auth)', () => {
  const rep = (a, m, target = U) => core.memberRepair(a, { member: m, targetUid: target, ownerUid: OWNER })
  it('the record already in the target state -> only the Auth step is re-applied', () => {
    expect(rep('suspend', member({ status: 'suspended' }))).toEqual({ status: 'suspended', auth: { disabled: true, revokeTokens: true } })
    expect(rep('reinstate', member({ status: 'active' }))).toEqual({ status: 'active', auth: { disabled: false, revokeTokens: false } })
    expect(rep('revokeMember', member({ status: 'revoked' }))).toEqual({ status: 'revoked', auth: { disabled: true, revokeTokens: true } })
  })
  it('never for another state, the owner, or no record (the normal decision applies)', () => {
    expect(rep('suspend', member({ status: 'active' }))).toBeNull()
    expect(rep('reinstate', member({ status: 'revoked' }))).toBeNull() // a revoked member is never re-enabled by reinstate
    expect(rep('reinstate', member({ status: 'suspended' }))).toBeNull()
    expect(rep('suspend', member({ uid: OWNER, status: 'suspended' }), OWNER)).toBeNull()
    expect(rep('suspend', null)).toBeNull()
  })
  it('revokeInvite repair only when invite AND its member are both revoked', () => {
    expect(core.isRevokedInviteRepair({ invite: invite({ status: 'revoked' }), member: member({ status: 'revoked' }) })).toBe(true)
    expect(core.isRevokedInviteRepair({ invite: invite({ status: 'revoked' }), member: member({ status: 'invited', inviteId: 'i-' + 'e'.repeat(32) }) })).toBe(false) // re-opened since
    expect(core.isRevokedInviteRepair({ invite: invite({ status: 'redeemed' }), member: member({ status: 'active' }) })).toBe(false)
    expect(core.isRevokedInviteRepair({ invite: invite(), member: member() })).toBe(false)
  })
  it('a redeem that won the race: withdrawing the (now redeemed) invite is refused with invite-redeemed', () => {
    expect(core.decideRevokeInvite({ invite: invite({ status: 'redeemed' }), member: member({ status: 'active' }) })).toEqual({ ok: false, error: 'invite-redeemed' })
  })
})

describe('status (own state only)', () => {
  const st = (o) => core.memberState({ uid: U, ownerUid: OWNER, now: T0 + 1, ...o })
  it('each state', () => {
    expect(core.memberState({ uid: OWNER, ownerUid: OWNER })).toBe('owner')
    expect(st({ member: null })).toBe('none')
    expect(st({ member: member(), invite: invite() })).toBe('invited')
    expect(st({ member: member(), invite: invite(), now: T0 + core.INVITE_TTL_MS })).toBe('expired')
    expect(st({ member: member(), invite: invite({ status: 'revoked' }) })).toBe('revoked')
    expect(st({ member: member({ status: 'active' }) })).toBe('active')
    expect(st({ member: member({ status: 'suspended' }) })).toBe('suspended')
    expect(st({ member: member({ status: 'revoked' }) })).toBe('revoked')
  })
  it('a record or invite for another uid reads as none', () => {
    expect(st({ member: member({ uid: 'x' }), invite: invite() })).toBe('none')
    expect(st({ member: member(), invite: invite({ uid: 'x' }) })).toBe('none')
    expect(st({ member: member(), invite: null })).toBe('none')
  })
})

describe('redeem', () => {
  const rd = (o = {}) => core.decideRedeem({ uid: U, ownerUid: OWNER, token: token(), member: member(), invite: invite(), authRecord: authRec(), now: T0 + 1000, ...o })
  it('proof by a verified address', () => {
    expect(rd({ token: token({ email_verified: true }), authRecord: authRec({ tokensValidAfterTime: new Date(T0).toUTCString() }) })).toEqual({ ok: true, proof: 'email-verified' })
  })
  it('proof by the random password having been replaced after the invite (tokensValidAfterTime moved on)', () => {
    expect(rd()).toEqual({ ok: true, proof: 'password-replaced' })
  })
  it('no proof: unverified and the password never replaced (or the time unknown) -> unproven', () => {
    expect(rd({ authRecord: authRec({ tokensValidAfterTime: new Date(T0).toUTCString() }) }).error).toBe('unproven')
    expect(rd({ authRecord: authRec({ tokensValidAfterTime: null }) }).error).toBe('unproven')
    expect(rd({ invite: invite({ tokensValidAfterAtCreate: null }) }).error).toBe('unproven')
  })
  it('the token must be a password sign-in for the invited address (case-insensitive)', () => {
    expect(rd({ token: token({ email: 'M@Example.Test' }) }).ok).toBe(true)
    expect(rd({ token: token({ email: 'other@example.test' }) })).toMatchObject({ ok: false, error: 'redeem-refused' })
    expect(rd({ token: token({ email: undefined }) }).error).toBe('redeem-refused')
    expect(rd({ token: token({ firebase: { sign_in_provider: 'custom' } }) }).error).toBe('redeem-refused')
    expect(rd({ token: token({ firebase: { sign_in_provider: 'anonymous' } }) }).error).toBe('redeem-refused')
  })
  it('the Auth record must be enabled and still carry the invited address', () => {
    expect(rd({ authRecord: authRec({ disabled: true }) }).error).toBe('redeem-refused')
    expect(rd({ authRecord: authRec({ email: 'changed@example.test' }) }).error).toBe('redeem-refused')
    expect(rd({ authRecord: null }).error).toBe('redeem-refused')
  })
  it('another uid has no record -> refused; the owner never redeems', () => {
    expect(rd({ uid: 'someone-else' })).toMatchObject({ ok: false, state: 'none', error: 'redeem-refused' })
    expect(rd({ uid: OWNER })).toMatchObject({ ok: false, error: 'redeem-refused' })
  })
  it('single use: once active, a second redeem is idempotent; expired / revoked / suspended say so', () => {
    expect(rd({ member: member({ status: 'active' }), invite: invite({ status: 'redeemed' }) })).toEqual({ ok: true, idempotent: true })
    expect(rd({ now: T0 + core.INVITE_TTL_MS })).toMatchObject({ ok: false, state: 'expired', error: 'invite-expired' })
    expect(rd({ invite: invite({ status: 'revoked' }) })).toMatchObject({ ok: false, state: 'revoked', error: 'invite-revoked' })
    expect(rd({ member: member({ status: 'suspended' }) })).toMatchObject({ ok: false, state: 'suspended' })
    expect(rd({ member: member({ status: 'revoked' }) })).toMatchObject({ ok: false, state: 'revoked' })
    expect(rd({ invite: invite({ status: 'superseded' }) })).toMatchObject({ ok: false, state: 'none' })
  })
})

describe('owner list + delivery', () => {
  it('admission state', () => {
    expect(core.admissionState(null)).toBe('disabled')
    expect(core.admissionState({ disabled: true, emailVerified: true })).toBe('disabled')
    expect(core.admissionState({ disabled: false, emailVerified: true })).toBe('verified')
    expect(core.admissionState({ disabled: false, emailVerified: false })).toBe('pending verification')
  })
  it('rows join member, current invite and Auth record, newest first; no other field', () => {
    const m1 = member(), m2 = { ...member({ uid: 'u2', inviteId: 'i-' + 'c'.repeat(32), emailLower: 'b@example.test', status: 'active' }), createdAt: T0 + 10 }
    const i1 = invite({ delivery: { state: 'accepted-by-firebase', at: T0 + 2, detail: null } })
    const rows = core.listRows({ members: [m1, m2], invites: [i1], authUsers: [{ uid: U, disabled: false, emailVerified: false, metadata: { lastSignInTime: null } }, { uid: 'u2', disabled: false, emailVerified: true, metadata: { lastSignInTime: new Date(T0 + 20).toUTCString() } }], now: T0 + core.INVITE_TTL_MS + 1 })
    expect(rows.map((r) => r.uid)).toEqual(['u2', U])
    expect(rows[1]).toEqual({ uid: U, email: 'm@example.test', status: 'invited', authEmail: null, emailChanged: false, admission: 'pending verification', createdAt: T0, activatedAt: null, suspendedAt: null, revokedAt: null, lastSignIn: null,
      invite: { inviteId: IID, status: 'pending', expiresAt: T0 + core.INVITE_TTL_MS, expired: true, delivery: { state: 'accepted-by-firebase', at: T0 + 2 }, resendCount: 0 } })
    expect(rows[0]).toMatchObject({ admission: 'verified', invite: null, lastSignIn: Math.floor((T0 + 20) / 1000) * 1000 })
  })
  it("security review L3: the Auth record's CURRENT address is shown and flagged when it is not the invited one", () => {
    const rows = core.listRows({ members: [member(), { ...member({ uid: 'u3', inviteId: null }), createdAt: T0 - 1 }, { ...member({ uid: 'u4', inviteId: null }), createdAt: T0 - 2 }], invites: [],
      authUsers: [{ uid: U, email: 'M@example.test', disabled: false }, { uid: 'u3', email: 'moved@example.test', disabled: false }], now: T0 })
    expect(rows.map((r) => [r.uid, r.authEmail, r.emailChanged])).toEqual([[U, 'm@example.test', false], ['u3', 'moved@example.test', true], ['u4', null, false]])
  })
  it('delivery: ONLY an HTTP 200 is "accepted-by-firebase"; no key -> not-sent; anything else -> failed', () => {
    expect(core.deliveryFrom({ keyPresent: false, status: 200, at: 1 })).toEqual({ state: 'not-sent', at: 1, detail: 'no-api-key' })
    expect(core.deliveryFrom({ keyPresent: true, status: 200, at: 1 })).toEqual({ state: 'accepted-by-firebase', at: 1, detail: null })
    for (const s of [201, 204, 400, 403, 500]) expect(core.deliveryFrom({ keyPresent: true, status: s, at: 1 }).state).toBe('failed')
    expect(core.deliveryFrom({ keyPresent: true, status: 0, at: 1 })).toEqual({ state: 'failed', at: 1, detail: 'network' })
  })
  it('HTTP statuses', () => {
    expect([core.httpStatus('forbidden'), core.httpStatus('unauthorized'), core.httpStatus('rate-limited'), core.httpStatus('self-invite'), core.httpStatus('account-exists'), core.httpStatus('???')]).toEqual([403, 401, 429, 400, 409, 500])
  })
})

// ---------- the handler's gate, with fakes (no Firebase) ----------
const resObj = () => ({ code: 200, body: null, headers: {}, status(c) { this.code = c; return this }, json(b) { this.body = b; return this }, set(k, v) { this.headers[k] = v } })
const untouchable = new Proxy({}, { get() { throw new Error('Firestore must not be touched') } })
const fakeAuth = (uidFor) => ({ verifyIdToken: vi.fn(async (t, checkRevoked) => { if (checkRevoked !== true) throw new Error('checkRevoked must be true'); const u = uidFor(t); if (!u) throw Object.assign(new Error('bad'), { code: 'auth/argument-error' }); return { uid: u, email: u + '@example.test', firebase: { sign_in_provider: 'password' } } }) })
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
const call = async (body, { auth = fakeAuth((t) => ({ owner: OWNER, member: U })[t]), tokenName = 'member', method = 'POST' } = {}) => {
  const res = resObj()
  await handleMembers({ method, headers: tokenName ? { authorization: 'Bearer ' + tokenName } : {}, body }, res, { db: untouchable, auth, ownerUid: OWNER, log, config: { webApiKey: '', appUrl: '' } })
  return res
}

describe('handler gate (in-process)', () => {
  it('GET -> 405; no / bad token -> 401; checkRevoked is always requested', async () => {
    expect((await call({ action: 'list' }, { method: 'GET' })).code).toBe(405)
    expect((await call({ action: 'list' }, { tokenName: null })).code).toBe(401)
    const r = await call({ action: 'list' }, { tokenName: 'garbage' })
    expect(r).toMatchObject({ code: 401, body: { error: 'unauthorized' } })
  })
  it('a non-owner gets 403 for every owner action, before any database access', async () => {
    const bodies = { invite: { email: 'x@example.test' }, resend: { inviteId: IID }, revokeInvite: { inviteId: IID }, copyLink: { inviteId: IID }, suspend: { uid: U }, reinstate: { uid: U }, revokeMember: { uid: U }, list: {} }
    for (const a of core.OWNER_ACTIONS) {
      const r = await call({ action: a, ...bodies[a] })
      expect(r, a).toMatchObject({ code: 403, body: { error: 'forbidden' } })
    }
  })
  it('a malformed body -> 400 before any database access', async () => {
    expect((await call({ action: 'suspend', uid: '../x' }, { tokenName: 'owner' })).code).toBe(400)
    expect((await call('nonsense', { tokenName: 'owner' })).code).toBe(400)
  })
  it('logs carry action and code only', async () => {
    await call({ action: 'list' })
    for (const m of [...log.info.mock.calls, ...log.warn.mock.calls, ...log.error.mock.calls]) {
      expect(JSON.stringify(m)).not.toMatch(/example\.test|synthetic-member-uid|synthetic-owner-uid|Bearer/)
    }
  })
})
