// The signed-out screens and the gate, with Firebase mocked: nothing signs in, nothing is sent.
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest'
import { render, cleanup, fireEvent, waitFor, act } from '@testing-library/react'

const fb = vi.hoisted(() => ({ listener: null, signOut: vi.fn(async () => {}) }))
vi.mock('../firebase.js', () => ({ auth: {}, db: {}, firebaseConfigured: true, firebaseProjectId: 'demo-x' }))
vi.mock('firebase/auth', () => ({
  signInWithEmailAndPassword: vi.fn(), createUserWithEmailAndPassword: vi.fn(), sendEmailVerification: vi.fn(async () => {}),
  sendPasswordResetEmail: vi.fn(), signOut: fb.signOut,
  onAuthStateChanged: (_a, cb) => { fb.listener = cb; cb(null); return () => {} },
}))
vi.mock('firebase/firestore', () => ({ doc: vi.fn(), getDocFromServer: vi.fn() }))
const { default: Login } = await import('./Login.jsx')
const { default: AuthGate } = await import('./AuthGate.jsx')
const { holdAuth } = await import('../auth/authHold.js')
const { SIGNUP_COPY } = await import('../auth/signupCopy.js')

afterEach(() => cleanup())
const fill = (r, email, pw) => {
  fireEvent.change(r.getByLabelText('Email'), { target: { value: email } })
  if (pw != null) fireEvent.change(r.getByLabelText(/^Password/), { target: { value: pw } })
}

describe('sign-in screen', () => {
  it('without the sign-up flag there is no way to create an account', () => {
    const r = render(<Login signup={null} />)
    expect(r.queryByRole('button', { name: /create an account/i })).toBeNull()
    expect(r.getByRole('button', { name: 'Forgot password?' })).toBeTruthy()
  })
  it('sign-up: a new address and a registered one end on the same words', async () => {
    const texts = []
    for (const outcome of [{ ok: true }, { ok: true }]) {
      const flows = { signIn: vi.fn(), requestReset: vi.fn(), signUp: vi.fn(async () => outcome) }
      const r = render(<Login signup={SIGNUP_COPY} flows={flows} />)
      fireEvent.click(r.getByRole('button', { name: /create an account/i }))
      fill(r, 'x@example.com', 'long-enough-pw')
      expect(r.getByLabelText(/^Password/).getAttribute('autocomplete')).toBe('new-password')
      fireEvent.click(r.getByRole('button', { name: 'Create account' }))
      await waitFor(() => r.getByTestId('auth-sent'))
      texts.push(r.getByTestId('auth-sent').textContent)
      cleanup()
    }
    expect(texts[0]).toBe(texts[1])
    expect(texts[0]).toMatch(/If this address can be used/)
  })
  it('a sign-in error is announced and tied to the fields', async () => {
    const flows = { signIn: vi.fn(async () => ({ ok: false, message: 'Email or password is incorrect.' })), signUp: vi.fn(), requestReset: vi.fn() }
    const r = render(<Login flows={flows} />)
    fill(r, 'x@example.com', 'whatever')
    fireEvent.click(r.getByRole('button', { name: 'Sign in' }))
    const alert = await waitFor(() => r.getByRole('alert'))
    expect(alert.textContent).toBe('Email or password is incorrect.')
    expect(r.getByLabelText('Email').getAttribute('aria-describedby')).toBe('auth-error')
  })
  it('forgot password: same answer, and the password is never kept between screens', async () => {
    const flows = { signIn: vi.fn(), signUp: vi.fn(), requestReset: vi.fn(async () => ({ ok: true })) }
    const r = render(<Login flows={flows} />)
    fill(r, 'x@example.com', 'secret-typed')
    fireEvent.click(r.getByRole('button', { name: 'Forgot password?' }))
    expect(r.queryByLabelText(/^Password/)).toBeNull()
    fireEvent.click(r.getByRole('button', { name: 'Send reset link' }))
    await waitFor(() => r.getByTestId('auth-sent'))
    expect(r.getByTestId('auth-sent').textContent).toMatch(/If an account uses this address/)
    fireEvent.click(r.getByRole('button', { name: 'Back to sign in' }))
    expect(r.getByLabelText(/^Password/).value).toBe('')
  })
})

describe('the gate opens only what the backend admits', () => {
  beforeEach(() => { fb.listener = null })
  const user = (o = {}) => ({ uid: 'synthetic-u1', email: 'u1@example.com', emailVerified: false, reload: vi.fn(async () => {}), getIdToken: vi.fn(async () => 't'), ...o })
  const gate = (probe, ownerProbe = vi.fn(async () => 'denied')) => render(<AuthGate probe={probe} ownerProbe={ownerProbe}>{({ user: u, owner }) => <div data-testid="app">app for {u.uid}{owner ? ' (owner)' : ''}</div>}</AuthGate>)

  it('signed out: the sign-in screen', () => { expect(gate(vi.fn()).getByTestId('auth-signin')).toBeTruthy() })
  it('admitted: the app', async () => {
    const r = gate(vi.fn(async () => 'admitted'))
    act(() => fb.listener(user({ emailVerified: true })))
    await waitFor(() => r.getByTestId('app'))
  })
  it('the owner is admitted even unverified (the backend says so)', async () => {
    const r = gate(vi.fn(async () => 'admitted'))
    act(() => fb.listener(user()))
    await waitFor(() => r.getByTestId('app'))
  })
  it('refused and unverified: verify your email; continue asks the backend again', async () => {
    const probe = vi.fn(async () => 'denied')
    const r = gate(probe)
    const u = user()
    act(() => fb.listener(u))
    await waitFor(() => r.getByTestId('auth-verify'))
    expect(r.queryByTestId('app')).toBeNull()
    fireEvent.click(r.getByRole('button', { name: 'I have verified, continue' }))
    await waitFor(() => r.getByRole('alert'))
    expect(r.getByRole('alert').textContent).toMatch(/not verified yet/)
    u.reload = vi.fn(async () => { u.emailVerified = true })
    probe.mockResolvedValueOnce('admitted')
    fireEvent.click(r.getByRole('button', { name: 'I have verified, continue' }))
    await waitFor(() => r.getByTestId('app'))
    expect(u.getIdToken).toHaveBeenCalledWith(true)
  })
  it('each gate screen puts focus on its heading when it appears (final review LOW-2)', async () => {
    localStorage.clear()
    for (const [res, id, verified] of [['denied', 'auth-verify', false], ['denied', 'auth-pending', true], ['unknown', 'auth-unreachable', false]]) {
      const r = gate(vi.fn(async () => res))
      act(() => fb.listener(user({ uid: 'synthetic-focus-' + id, emailVerified: verified })))
      await waitFor(() => r.getByTestId(id))
      // the heading is focused by an effect React runs just after the screen appears (a separate scheduler task): wait
      // for that focus, still within the async ceiling, instead of assuming it already happened (under full-suite load
      // the effect ran after the screen showed and this assertion read <body>)
      await waitFor(() => expect(document.activeElement).toBe(r.getByTestId(id).querySelector('h1')))
      cleanup()
    }
  })
  it('refused and verified: not open yet, never the app', async () => {
    const r = gate(vi.fn(async () => 'denied'))
    act(() => fb.listener(user({ emailVerified: true })))
    await waitFor(() => r.getByTestId('auth-pending'))
    expect(r.queryByTestId('app')).toBeNull()
    fireEvent.click(r.getByRole('button', { name: 'Sign out' }))
    expect(fb.signOut).toHaveBeenCalled()
  })
  it('backend unreachable, account never admitted on this device: no app, a retry (review M2)', async () => {
    localStorage.clear()
    const probe = vi.fn(async () => 'unknown')
    const r = gate(probe)
    act(() => fb.listener(user({ uid: 'synthetic-new', emailVerified: false })))
    await waitFor(() => r.getByTestId('auth-unreachable'))
    expect(r.queryByTestId('app')).toBeNull()
    probe.mockResolvedValueOnce('denied')
    fireEvent.click(r.getByRole('button', { name: 'Try again' }))
    await waitFor(() => r.getByTestId('auth-verify'))
  })
  it('backend unreachable, account admitted here before: the app opens; a later refusal forgets it', async () => {
    localStorage.clear()
    const probe = vi.fn(async () => 'admitted')
    const r = gate(probe)
    act(() => fb.listener(user({ uid: 'synthetic-known', emailVerified: true })))
    await waitFor(() => r.getByTestId('app'))
    const keys = Object.keys(localStorage)
    expect(keys).toHaveLength(1)
    expect(keys[0]).toMatch(/^tc-admitted-u-[0-9a-f]{32}$/) // the scope digest, never the uid
    cleanup()
    const r2 = gate(vi.fn(async () => 'unknown'))
    act(() => fb.listener(user({ uid: 'synthetic-known', emailVerified: true })))
    await waitFor(() => r2.getByTestId('app'))
    cleanup()
    const r3 = gate(vi.fn(async () => 'denied'))
    act(() => fb.listener(user({ uid: 'synthetic-known', emailVerified: true })))
    await waitFor(() => r3.getByTestId('auth-pending'))
    expect(Object.keys(localStorage)).toHaveLength(0)
  })
  it('while sign-up runs, the brief sign-in of the new account shows nothing of the app', async () => {
    const probe = vi.fn(async () => 'admitted')
    const r = gate(probe)
    let release
    act(() => { release = holdAuth() })
    act(() => fb.listener(user({ emailVerified: true })))
    expect(r.getByTestId('auth-signin')).toBeTruthy()
    expect(probe).not.toHaveBeenCalled()
    act(() => { fb.listener(null); release() })
    expect(r.getByTestId('auth-signin')).toBeTruthy()
  })
  it('owner: only when the backend proves it, and only for an admitted account (legacy Lab copy)', async () => {
    localStorage.clear()
    const r = gate(vi.fn(async () => 'admitted'), vi.fn(async () => 'admitted'))
    act(() => fb.listener(user({ uid: 'synthetic-owner', emailVerified: true })))
    await waitFor(() => r.getByText('app for synthetic-owner (owner)'))
    cleanup()
    const own2 = vi.fn(async () => 'admitted')
    const r2 = gate(vi.fn(async () => 'unknown'), own2) // offline start of a known account: the app, but never "owner"
    act(() => fb.listener(user({ uid: 'synthetic-owner', emailVerified: true })))
    await waitFor(() => r2.getByText('app for synthetic-owner'))
    expect(own2).not.toHaveBeenCalled()
    cleanup()
    const r3 = gate(vi.fn(async () => 'admitted'), vi.fn(async () => 'unknown'))
    act(() => fb.listener(user({ uid: 'synthetic-member', emailVerified: true })))
    await waitFor(() => r3.getByText('app for synthetic-member'))
  })
  it('V2.2.1: while the owner proof is still being asked, the app (and so any owner-only shortcut) is not shown; a refused proof -> not owner', async () => {
    localStorage.clear()
    let answer
    const pending = vi.fn(() => new Promise((res) => { answer = res }))
    const r = gate(vi.fn(async () => 'admitted'), pending)
    act(() => fb.listener(user({ uid: 'synthetic-owner', emailVerified: true })))
    await waitFor(() => expect(pending).toHaveBeenCalled())
    expect(r.queryByTestId('app')).toBeNull()
    expect(r.getByText(/Opening your workspace/)).toBeTruthy()
    await act(async () => { answer('denied') })
    await waitFor(() => r.getByText('app for synthetic-owner'))
    expect(r.queryByText(/\(owner\)/)).toBeNull()
  })
  it('a different account replaces the first: never the first one\'s app', async () => {
    const r = gate(vi.fn(async () => 'admitted'))
    act(() => fb.listener(user({ uid: 'synthetic-a', emailVerified: true })))
    await waitFor(() => r.getByText('app for synthetic-a'))
    act(() => fb.listener(user({ uid: 'synthetic-b', emailVerified: true })))
    expect(r.queryByText('app for synthetic-a')).toBeNull()
    await waitFor(() => r.getByText('app for synthetic-b'))
  })
})

// V2.2 invite-only onboarding: a refused account asks the members Function for its OWN state (docs/cockpit2/V2_2_MEMBERS.md)
describe('the gate redeems an open invitation and explains the others', () => {
  beforeEach(() => { fb.listener = null; localStorage.clear() })
  const user = (o = {}) => ({ uid: 'synthetic-invitee', email: 'invitee@example.com', emailVerified: false, reload: vi.fn(async () => {}), getIdToken: vi.fn(async () => 't'), ...o })
  const api = (o = {}) => ({ status: vi.fn(async () => ({ ok: true, status: 200, data: { state: 'none' } })), redeem: vi.fn(async () => ({ ok: true, status: 200, data: { state: 'active', refreshToken: true } })), ...o })
  const gate = (probe, m) => render(<AuthGate probe={probe} ownerProbe={vi.fn(async () => 'denied')} membership={() => m}>{({ user: u }) => <div data-testid="app">app for {u.uid}</div>}</AuthGate>)

  it('invited: redeem, force-refresh the ID token, ask the backend again -> the app', async () => {
    const probe = vi.fn().mockResolvedValueOnce('denied').mockResolvedValueOnce('admitted')
    const m = api({ status: vi.fn(async () => ({ ok: true, status: 200, data: { state: 'invited' } })) })
    const u = user()
    const r = gate(probe, m)
    act(() => fb.listener(u))
    await waitFor(() => r.getByTestId('app'))
    expect(m.redeem).toHaveBeenCalledTimes(1)
    expect(u.getIdToken).toHaveBeenCalledWith(true)
    expect(probe).toHaveBeenCalledTimes(2)
    // the redeem came before the refresh, and the refresh before the second probe
    expect(m.redeem.mock.invocationCallOrder[0]).toBeLessThan(u.getIdToken.mock.invocationCallOrder[0])
    expect(u.getIdToken.mock.invocationCallOrder[0]).toBeLessThan(probe.mock.invocationCallOrder[1])
  })
  it('already active (redeemed on another device): refresh and ask again, no second redeem', async () => {
    const probe = vi.fn().mockResolvedValueOnce('denied').mockResolvedValueOnce('admitted')
    const m = api({ status: vi.fn(async () => ({ ok: true, status: 200, data: { state: 'active' } })) })
    const r = gate(probe, m)
    act(() => fb.listener(user({ emailVerified: true })))
    await waitFor(() => r.getByTestId('app'))
    expect(m.redeem).not.toHaveBeenCalled()
  })
  for (const [state, title, words] of [
    ['expired', 'This invitation has expired', /Ask the person who invited you to send a new one/],
    ['suspended', 'Your access is paused', /paused/],
    ['revoked', 'Your access has ended', /withdrawn/],
  ]) {
    it(`${state}: its own plain screen, never the app, nothing about anyone else`, async () => {
      const m = api({ status: vi.fn(async () => ({ ok: true, status: 200, data: { state } })) })
      const r = gate(vi.fn(async () => 'denied'), m)
      act(() => fb.listener(user()))
      await waitFor(() => r.getByTestId('auth-member-' + state))
      expect(r.getByRole('heading', { level: 1 }).textContent).toBe(title)
      await waitFor(() => expect(document.activeElement).toBe(r.getByRole('heading', { level: 1 }))) // focus lands in an effect after the screen appears (see the focus test above)
      expect(r.getByRole('alert').textContent).toMatch(words)
      expect(r.container.textContent).not.toMatch(/Firebase|token|uid|invite-|@/)
      expect(m.redeem).not.toHaveBeenCalled()
      expect(r.queryByTestId('app')).toBeNull()
      fireEvent.click(r.getByRole('button', { name: 'Sign out' }))
      expect(fb.signOut).toHaveBeenCalled()
    })
  }
  it('redeem answers expired (the clock ran out between the two calls) -> the expired screen', async () => {
    const m = api({ status: vi.fn(async () => ({ ok: true, status: 200, data: { state: 'invited' } })), redeem: vi.fn(async () => ({ ok: false, status: 409, error: 'invite-expired', state: 'expired' })) })
    const r = gate(vi.fn(async () => 'denied'), m)
    act(() => fb.listener(user()))
    await waitFor(() => r.getByTestId('auth-member-expired'))
  })
  it('unproven (the password was not set through the emailed link): how to fix it, and a retry that asks again', async () => {
    const probe = vi.fn(async () => 'denied')
    const m = api({ status: vi.fn(async () => ({ ok: true, status: 200, data: { state: 'invited' } })), redeem: vi.fn(async () => ({ ok: false, status: 403, error: 'unproven', state: 'invited' })) })
    const r = gate(probe, m)
    act(() => fb.listener(user()))
    await waitFor(() => r.getByTestId('auth-member-unproven'))
    expect(r.getByRole('alert').textContent).toMatch(/Forgot password/)
    m.redeem.mockResolvedValueOnce({ ok: true, status: 200, data: { state: 'active' } })
    probe.mockResolvedValueOnce('denied').mockResolvedValueOnce('admitted')
    fireEvent.click(r.getByRole('button', { name: 'Try again' }))
    await waitFor(() => r.getByTestId('app'))
  })
  it('a disabled account (the token cannot be refreshed, or the Function says 401) -> "not active"', async () => {
    for (const st of [{ ok: false, status: 0, error: 'account-disabled' }, { ok: false, status: 401, error: 'unauthorized' }]) {
      const r = gate(vi.fn(async () => 'denied'), api({ status: vi.fn(async () => st) }))
      act(() => fb.listener(user()))
      await waitFor(() => r.getByTestId('auth-member-inactive'))
      cleanup()
    }
  })
  it('not an invitee, or the members service unavailable (old Functions, offline, unconfigured): the V2.1 screens, unchanged', async () => {
    for (const st of [{ ok: true, status: 200, data: { state: 'none' } }, { ok: false, status: 404, error: 'http-404' }, { ok: false, status: 0, error: 'network' }, { ok: false, status: 0, error: 'unconfigured' }, { ok: false, status: 200, error: 'bad-response' }]) {
      const r = gate(vi.fn(async () => 'denied'), api({ status: vi.fn(async () => st) }))
      act(() => fb.listener(user({ emailVerified: true })))
      await waitFor(() => r.getByTestId('auth-pending'))
      cleanup()
      const r2 = gate(vi.fn(async () => 'denied'), api({ status: vi.fn(async () => st) }))
      act(() => fb.listener(user({ emailVerified: false })))
      await waitFor(() => r2.getByTestId('auth-verify'))
      cleanup()
    }
  })
  it('an admitted account (the owner, an active member) never calls the members service', async () => {
    const m = api()
    const r = gate(vi.fn(async () => 'admitted'), m)
    act(() => fb.listener(user({ emailVerified: true })))
    await waitFor(() => r.getByTestId('app'))
    expect(m.status).not.toHaveBeenCalled()
  })
  it('a member service that throws is treated as unavailable (never the app)', async () => {
    const r = gate(vi.fn(async () => 'denied'), api({ status: vi.fn(async () => { throw new Error('boom') }) }))
    act(() => fb.listener(user({ emailVerified: true })))
    await waitFor(() => r.getByTestId('auth-pending'))
  })
})
