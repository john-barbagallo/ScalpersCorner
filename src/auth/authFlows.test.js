// Sign-up / sign-in / reset journeys with an injected fake Firebase: no network, no real account, no email.
// The central property: nothing a visitor sees says whether an address has an account.
import { describe, it, expect, vi } from 'vitest'
import { signUp, signIn, requestReset, resendVerification, refreshVerification } from './authFlows.js'
import { signInMessage, signUpMessage, resetMessage, emailProblem, passwordProblem, MIN_PASSWORD } from './authMessages.js'
import { isAuthHeld, subscribeAuthHold } from './authHold.js'
import { probeAccess } from './access.js'

const err = (code) => Object.assign(new Error('x'), { code })
const AUTH = { name: 'fake-auth' }
function fakeApi(existing = new Set(['taken@example.com'])) {
  const calls = []
  const api = {
    createUserWithEmailAndPassword: vi.fn(async (_a, email) => {
      calls.push(['create', email])
      if (existing.has(email.toLowerCase())) throw err('auth/email-already-in-use')
      existing.add(email.toLowerCase())
      return { user: { email } }
    }),
    sendEmailVerification: vi.fn(async () => { calls.push(['verify']) }),
    sendPasswordResetEmail: vi.fn(async (_a, email) => { calls.push(['reset', email]); if (!existing.has(email.toLowerCase())) throw err('auth/user-not-found') }),
    signInWithEmailAndPassword: vi.fn(async (_a, email, pw) => { calls.push(['signin', email]); if (!existing.has(email.toLowerCase()) || pw !== 'right-password') throw err(existing.has(email.toLowerCase()) ? 'auth/wrong-password' : 'auth/user-not-found') }),
    signOut: vi.fn(async () => { calls.push(['signout']) }),
  }
  return { api, calls }
}

describe('no account enumeration', () => {
  it('sign-up: a registered address answers exactly as a new one', async () => {
    const { api, calls } = fakeApi()
    const fresh = await signUp(api, AUTH, 'new@example.com', 'long-enough-pw')
    const taken = await signUp(api, AUTH, 'taken@example.com', 'long-enough-pw')
    expect(fresh).toEqual({ ok: true })
    expect(taken).toEqual(fresh)
    // nothing extra is sent to the registered address (no verification, no reset)
    expect(calls.filter((c) => c[0] === 'verify')).toHaveLength(1)
    expect(calls.some((c) => c[0] === 'reset')).toBe(false)
  })
  it('sign-up: a failed verification email does not change the answer', async () => {
    const { api } = fakeApi()
    api.sendEmailVerification.mockRejectedValueOnce(err('auth/too-many-requests'))
    expect(await signUp(api, AUTH, 'n2@example.com', 'long-enough-pw')).toEqual({ ok: true })
  })
  it('sign-up: the new account is signed out again, so both cases end on the same screen', async () => {
    const { api, calls } = fakeApi()
    await signUp(api, AUTH, 'new3@example.com', 'long-enough-pw')
    expect(calls.map((c) => c[0])).toEqual(['create', 'verify', 'signout'])
  })
  it('sign-up holds the gate while it runs and always releases it', async () => {
    const { api } = fakeApi()
    const seen = []
    const off = subscribeAuthHold(() => seen.push(isAuthHeld()))
    await signUp(api, AUTH, 'new4@example.com', 'long-enough-pw')
    api.createUserWithEmailAndPassword.mockRejectedValueOnce(err('auth/network-request-failed'))
    await signUp(api, AUTH, 'new5@example.com', 'long-enough-pw')
    off()
    expect(seen).toEqual([true, false, true, false])
    expect(isAuthHeld()).toBe(false)
  })
  it('sign-in: a wrong password and an unknown address read the same', async () => {
    const { api } = fakeApi()
    const wrong = await signIn(api, AUTH, 'taken@example.com', 'nope')
    const unknown = await signIn(api, AUTH, 'nobody@example.com', 'nope')
    expect(wrong).toEqual(unknown)
    expect(wrong.message).toBe('Email or password is incorrect.')
    for (const c of ['auth/invalid-credential', 'auth/invalid-login-credentials', 'auth/wrong-password', 'auth/user-not-found', 'auth/user-disabled']) expect(signInMessage(c)).toBe(wrong.message)
  })
  it('reset: an unknown address answers exactly as a known one', async () => {
    const { api } = fakeApi()
    expect(await requestReset(api, AUTH, 'taken@example.com')).toEqual({ ok: true })
    expect(await requestReset(api, AUTH, 'nobody@example.com')).toEqual({ ok: true })
  })
  it('no message names an account as existing or missing', () => {
    const all = ['auth/user-not-found', 'auth/email-already-in-use', 'auth/wrong-password', 'auth/invalid-credential', 'x']
      .flatMap((c) => [signInMessage(c), signUpMessage(c), resetMessage(c)])
    for (const m of all) expect(m).not.toMatch(/no account|not found|already (in use|registered|exists)|does not exist|unknown (user|email)/i)
  })
})

describe('inputs and service errors are said plainly', () => {
  it('validates before calling Firebase', async () => {
    const { api } = fakeApi()
    expect((await signUp(api, AUTH, 'not-an-email', 'long-enough-pw')).message).toBe('That email address is not valid.')
    expect((await signUp(api, AUTH, 'a@b.co', 'short')).message).toBe(`Use at least ${MIN_PASSWORD} characters.`)
    expect((await signIn(api, AUTH, '', 'x')).message).toBe('Enter your email address.')
    expect((await signIn(api, AUTH, 'a@b.co', '')).message).toBe('Enter your password.')
    expect((await requestReset(api, AUTH, 'bad')).ok).toBe(false)
    expect(api.createUserWithEmailAndPassword).not.toHaveBeenCalled()
    expect(api.signInWithEmailAndPassword).not.toHaveBeenCalled()
  })
  it('password rules: length only, never the address', () => {
    expect(passwordProblem('a'.repeat(MIN_PASSWORD))).toBeNull()
    expect(passwordProblem('a'.repeat(129))).toMatch(/at most/)
    expect(passwordProblem('Me@Example.com', 'me@example.com')).toMatch(/cannot be your email/)
    expect(emailProblem(' me@example.com ')).toBeNull()
  })
  it('service errors', async () => {
    const { api } = fakeApi()
    api.createUserWithEmailAndPassword.mockRejectedValueOnce(err('auth/admin-restricted-operation'))
    expect((await signUp(api, AUTH, 'z@example.com', 'long-enough-pw')).message).toBe('New accounts are not open right now.')
    api.signInWithEmailAndPassword.mockRejectedValueOnce(err('auth/network-request-failed'))
    expect((await signIn(api, AUTH, 'taken@example.com', 'right-password')).message).toMatch(/Could not reach/)
    api.sendPasswordResetEmail.mockRejectedValueOnce(err('auth/too-many-requests'))
    expect((await requestReset(api, AUTH, 'taken@example.com')).message).toMatch(/Too many attempts/)
  })
  it('trims the address it sends', async () => {
    const { api } = fakeApi()
    await signIn(api, AUTH, '  taken@example.com ', 'right-password')
    expect(api.signInWithEmailAndPassword).toHaveBeenCalledWith(AUTH, 'taken@example.com', 'right-password')
  })
})

describe('verification', () => {
  it('resend reports a rate limit plainly', async () => {
    const { api } = fakeApi()
    api.sendEmailVerification.mockRejectedValueOnce(err('auth/too-many-requests'))
    expect((await resendVerification(api, {})).message).toMatch(/a moment ago/)
    expect(await resendVerification(api, {})).toEqual({ ok: true })
  })
  it('continue: reloads, and refreshes the token only once verified (the rules read the token)', async () => {
    const u = { emailVerified: false, reload: vi.fn(async () => {}), getIdToken: vi.fn(async () => 't') }
    expect(await refreshVerification(u)).toEqual({ ok: true, verified: false })
    expect(u.getIdToken).not.toHaveBeenCalled()
    u.reload = vi.fn(async () => { u.emailVerified = true })
    expect(await refreshVerification(u)).toEqual({ ok: true, verified: true })
    expect(u.getIdToken).toHaveBeenCalledWith(true)
  })
})

describe('access probe (the backend decides)', () => {
  it('admitted, denied, unknown', async () => {
    expect(await probeAccess(async () => ({ exists: () => false }))).toBe('admitted')
    expect(await probeAccess(async () => { throw err('permission-denied') })).toBe('denied')
    expect(await probeAccess(async () => { throw err('unavailable') })).toBe('unknown')
    expect(await probeAccess(() => new Promise(() => {}), { timeoutMs: 10 })).toBe('unknown')
  })
})
