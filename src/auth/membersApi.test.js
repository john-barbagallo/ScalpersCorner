// The browser client of the members Function. fetch is a stub: nothing leaves the test.
import { describe, it, expect, vi } from 'vitest'
import { createMembersApi, membersUrl, memberErrorText, deliveryText, INVITEE_NOTICE } from './membersApi.js'

const jsonRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
const mk = (fetchImpl, o = {}) => createMembersApi({ getIdToken: vi.fn(async () => 'id-token-1'), apiBase: '/api', fetchImpl, ...o })

describe('URL', () => {
  it('apiBase wins; empty = off; omitted = the app\'s own mechanism (off in tests: no dev base)', () => {
    expect(membersUrl('/api')).toBe('/api/members')
    expect(membersUrl('http://127.0.0.1:5201/demo-x/us-central1/')).toBe('http://127.0.0.1:5201/demo-x/us-central1/members')
    expect(membersUrl('')).toBe('')
    expect(membersUrl(undefined)).toBe('')
  })
})

describe('calls', () => {
  it('POSTs { action, ...fields } with the ID token; the payload cannot override the action', async () => {
    const f = vi.fn(async () => jsonRes(200, { inviteId: 'i-1', status: 'pending', delivery: { state: 'accepted-by-firebase', at: 1 } }))
    const api = mk(f)
    const r = await api.invite('a@example.test')
    expect(r).toEqual({ ok: true, status: 200, data: { inviteId: 'i-1', status: 'pending', delivery: { state: 'accepted-by-firebase', at: 1 } } })
    const [url, init] = f.mock.calls[0]
    expect(url).toBe('/api/members')
    expect(init.method).toBe('POST')
    expect(init.headers.Authorization).toBe('Bearer id-token-1')
    expect(JSON.parse(init.body)).toEqual({ email: 'a@example.test', action: 'invite' })
    for (const [fn, arg, want] of [['resend', 'i-2', { action: 'resend', inviteId: 'i-2' }], ['revokeInvite', 'i-3', { action: 'revokeInvite', inviteId: 'i-3' }], ['copyLink', 'i-4', { action: 'copyLink', inviteId: 'i-4' }],
      ['suspend', 'u1', { action: 'suspend', uid: 'u1' }], ['reinstate', 'u1', { action: 'reinstate', uid: 'u1' }], ['revokeMember', 'u1', { action: 'revokeMember', uid: 'u1' }], ['list', undefined, { action: 'list' }], ['status', undefined, { action: 'status' }], ['redeem', undefined, { action: 'redeem' }]]) {
      f.mockClear()
      await api[fn](arg)
      expect(JSON.parse(f.mock.calls[0][1].body)).toEqual(want)
    }
  })
  it('errors resolve with the Function\'s code and state, never throw', async () => {
    expect(await mk(async () => jsonRes(403, { error: 'forbidden' })).list()).toEqual({ ok: false, status: 403, error: 'forbidden', state: null })
    expect(await mk(async () => jsonRes(409, { error: 'invite-expired', state: 'expired' })).redeem()).toEqual({ ok: false, status: 409, error: 'invite-expired', state: 'expired' })
    expect(await mk(async () => jsonRes(404, null)).status()).toMatchObject({ ok: false, error: 'http-404' })
    expect(await mk(async () => { throw new TypeError('Failed to fetch') }).status()).toMatchObject({ ok: false, status: 0, error: 'network' })
  })
  it('a 200 that is not the Function\'s JSON (the app page through the catch-all) is not success', async () => {
    expect(await mk(async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('html') } })).status()).toMatchObject({ ok: false, error: 'bad-response' })
    expect(await mk(async () => jsonRes(200, ['x'])).status()).toMatchObject({ ok: false, error: 'bad-response' })
  })
  it('no URL -> unconfigured without a request; no token -> no request', async () => {
    const f = vi.fn()
    expect(await mk(f, { apiBase: '' }).status()).toMatchObject({ ok: false, error: 'unconfigured' })
    expect(await mk(f, { getIdToken: async () => null }).status()).toMatchObject({ ok: false, error: 'no-token' })
    expect(await mk(f, { getIdToken: async () => { throw Object.assign(new Error('x'), { code: 'auth/user-disabled' }) } }).status()).toMatchObject({ ok: false, error: 'account-disabled' })
    expect(f).not.toHaveBeenCalled()
  })
})

describe('words', () => {
  it('delivery: Firebase ACCEPTED the email — never "delivered"', () => {
    const fmt = (ms) => 'T' + ms
    expect(deliveryText({ state: 'accepted-by-firebase', at: 5 }, fmt)).toBe('Firebase accepted the email for sending at T5')
    expect(deliveryText({ state: 'not-sent', at: 5 }, fmt)).toBe('Not sent — copy the link and send it yourself')
    expect(deliveryText({ state: 'failed', at: 5 }, fmt)).toBe('Sending failed')
    expect(deliveryText(null, fmt)).toBe('Not sent — copy the link and send it yourself')
    for (const s of ['accepted-by-firebase', 'not-sent', 'failed', 'owner-delivered']) expect(deliveryText({ state: s, at: 1 }, fmt)).not.toMatch(/deliver/i)
  })
  it('every owner-facing error has plain words, none of them internal codes', () => {
    for (const c of ['bad-email', 'self-invite', 'already-member', 'member-suspended', 'member-revoked', 'account-exists', 'invite-expired', 'invite-revoked', 'rate-limited', 'forbidden', 'network', 'whatever']) {
      const t = memberErrorText(c)
      expect(t.length).toBeGreaterThan(10)
      expect(t).not.toMatch(/-[a-z]+-|uid|token|Firestore/)
    }
  })
  it('invitee notices carry no Firebase jargon and nobody else\'s information', () => {
    for (const n of Object.values(INVITEE_NOTICE)) expect(n.title + ' ' + n.text).not.toMatch(/Firebase|token|uid|Firestore|@/)
    expect(INVITEE_NOTICE.expired.text).toBe('This invitation has expired. Ask the person who invited you to send a new one.')
  })
})
