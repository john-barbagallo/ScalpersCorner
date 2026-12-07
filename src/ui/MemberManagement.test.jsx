// The owner's Member Management panel, with the members Function stubbed (nothing is sent). Synthetic addresses only.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import MemberManagement from './MemberManagement.jsx'

afterEach(() => cleanup())
const T = Date.parse('2026-11-07T12:00:00Z')
const row = (o = {}) => ({ uid: 'u-' + (o.email || 'x'), email: 'x@example.test', status: 'invited', admission: 'pending verification', createdAt: T, activatedAt: null, suspendedAt: null, revokedAt: null, lastSignIn: null,
  invite: { inviteId: 'i-' + 'a'.repeat(32), status: 'pending', expiresAt: T + 7 * 86400000, expired: false, delivery: { state: 'accepted-by-firebase', at: T }, resendCount: 0 }, ...o })
const ok = (data) => ({ ok: true, status: 200, data })
const fail = (error, status = 409) => ({ ok: false, status, error, state: null })
function stubApi(rows) {
  let current = rows
  return {
    setRows: (r) => { current = r },
    list: vi.fn(async () => ok({ members: current })),
    invite: vi.fn(async () => ok({ inviteId: 'i-new', status: 'pending', delivery: { state: 'accepted-by-firebase', at: T } })),
    resend: vi.fn(async () => ok({ inviteId: 'i-x', status: 'pending', delivery: { state: 'accepted-by-firebase', at: T }, resent: true })),
    revokeInvite: vi.fn(async () => ok({ status: 'revoked' })),
    copyLink: vi.fn(async () => ok({ link: 'http://127.0.0.1/__/auth/action?mode=resetPassword&oobCode=SYNTHETIC', ownerDelivered: true, delivery: { state: 'owner-delivered', at: T } })),
    suspend: vi.fn(async () => ok({ status: 'suspended' })),
    reinstate: vi.fn(async () => ok({ status: 'active' })),
    revokeMember: vi.fn(async () => ok({ status: 'revoked' })),
  }
}

describe('Member Management (owner)', () => {
  it('lists pending invitations, members and ended access, each with its facts', async () => {
    const api = stubApi([
      row({ email: 'p@example.test' }),
      row({ email: 'n@example.test', invite: { ...row().invite, delivery: { state: 'not-sent', at: null } } }),
      row({ email: 'f@example.test', invite: { ...row().invite, delivery: { state: 'failed', at: T } } }),
      row({ email: 'e@example.test', invite: { ...row().invite, expired: true } }),
      row({ email: 'a@example.test', status: 'active', admission: 'verified', activatedAt: T, lastSignIn: T, invite: { ...row().invite, status: 'redeemed' } }),
      row({ email: 's@example.test', status: 'suspended', admission: 'disabled', activatedAt: T }),
      row({ email: 'r@example.test', status: 'revoked', revokedAt: T }),
    ])
    const r = render(<MemberManagement api={api} />)
    await waitFor(() => expect(r.getAllByTestId('mm-pending')).toHaveLength(4))
    const delivery = r.getAllByTestId('mm-delivery').map((d) => d.textContent)
    expect(delivery[0]).toMatch(/^Firebase accepted the email for sending at /)
    expect(delivery[1]).toBe('Not sent — copy the link and send it yourself')
    expect(delivery[2]).toBe('Sending failed')
    expect(r.container.textContent).not.toMatch(/delivered/i)
    const [p, n, f, e] = r.getAllByTestId('mm-pending')
    expect(within(p).queryByRole('button', { name: /Copy the invitation link/ })).toBeNull() // only when not sent / failed
    expect(within(n).getByRole('button', { name: 'Copy the invitation link for n@example.test' })).toBeTruthy()
    expect(within(f).getByRole('button', { name: 'Copy the invitation link for f@example.test' })).toBeTruthy()
    expect(within(e).getByText('Expired', { selector: '.mm-badge' })).toBeTruthy()
    expect(within(e).getByRole('button', { name: 'Send a new invitation to e@example.test' })).toBeTruthy()
    const members = r.getAllByTestId('mm-member')
    expect(members).toHaveLength(2)
    expect(within(members[0]).getByText('Email verified')).toBeTruthy()
    expect(within(members[0]).getByRole('button', { name: 'Suspend a@example.test' })).toBeTruthy()
    expect(within(members[1]).getByRole('button', { name: 'Reinstate s@example.test' })).toBeTruthy()
    expect(within(members[1]).getByText('Sign-in disabled')).toBeTruthy()
    expect(r.getAllByTestId('mm-ended')).toHaveLength(1)
  })
  it('invite: the address is sent, the outcome says what Firebase accepted, the list reloads', async () => {
    const api = stubApi([])
    const r = render(<MemberManagement api={api} />)
    await waitFor(() => r.getByText('No pending invitations.'))
    fireEvent.change(r.getByLabelText('Email address to invite'), { target: { value: '  New@Example.test ' } })
    fireEvent.click(r.getByRole('button', { name: 'Send invitation' }))
    const st = await waitFor(() => r.getByRole('status'))
    expect(api.invite).toHaveBeenCalledWith('New@Example.test')
    expect(st.textContent).toMatch(/Invitation to new@example\.test created\. Firebase accepted the email for sending at /)
    expect(r.getByLabelText('Email address to invite').value).toBe('')
    expect(api.list).toHaveBeenCalledTimes(2)
  })
  it('invite refusals are announced in plain words, tied to the field', async () => {
    const api = stubApi([])
    const r = render(<MemberManagement api={api} />)
    await waitFor(() => r.getByText('No pending invitations.'))
    for (const [code, words] of [['self-invite', 'That is your own address.'], ['account-exists', /already exists and was not created by an invitation/], ['rate-limited', /Too many invitations/], ['bad-email', 'That email address is not valid.']]) {
      api.invite.mockResolvedValueOnce(fail(code, 400))
      fireEvent.change(r.getByLabelText('Email address to invite'), { target: { value: 'x@example.test' } })
      fireEvent.click(r.getByRole('button', { name: 'Send invitation' }))
      await waitFor(() => expect(r.getByRole('alert').textContent).toMatch(words))
      expect(r.getByLabelText('Email address to invite').getAttribute('aria-describedby')).toBe('mm-msg')
      expect(r.getByLabelText('Email address to invite').value).toBe('x@example.test') // kept to correct
    }
    fireEvent.change(r.getByLabelText('Email address to invite'), { target: { value: '   ' } })
    fireEvent.click(r.getByRole('button', { name: 'Send invitation' }))
    await waitFor(() => expect(r.getByRole('alert').textContent).toBe('Enter the email address to invite.'))
  })
  it('resend and send-new call the Function with the invite id', async () => {
    const api = stubApi([row({ email: 'p@example.test' })])
    const r = render(<MemberManagement api={api} />)
    fireEvent.click(await waitFor(() => r.getByRole('button', { name: 'Resend the invitation to p@example.test' })))
    await waitFor(() => expect(r.getByRole('status').textContent).toMatch(/sent again/))
    expect(api.resend).toHaveBeenCalledWith('i-' + 'a'.repeat(32))
  })
  it('copy link: shown to the owner with a warning, recorded as owner-delivered', async () => {
    const api = stubApi([row({ email: 'n@example.test', invite: { ...row().invite, delivery: { state: 'not-sent', at: null } } })])
    const r = render(<MemberManagement api={api} />)
    fireEvent.click(await waitFor(() => r.getByRole('button', { name: 'Copy the invitation link for n@example.test' })))
    const box = await waitFor(() => r.getByTestId('mm-link'))
    expect(within(box).getByLabelText('Invitation link').value).toMatch(/oobCode=SYNTHETIC/)
    expect(box.textContent).toMatch(/share it only with them/)
    Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => {}) } })
    fireEvent.click(within(box).getByRole('button', { name: 'Copy link' }))
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringMatching(/oobCode=SYNTHETIC/)))
  })
  for (const [label, action, confirmVerb, rowOver, done] of [
    ['Withdraw the invitation to p@example.test', 'revokeInvite', 'Withdraw invitation', { email: 'p@example.test' }, /withdrawn/],
    ['Suspend a@example.test', 'suspend', 'Suspend', { email: 'a@example.test', status: 'active' }, /is suspended/],
    ['Reinstate s@example.test', 'reinstate', 'Reinstate', { email: 's@example.test', status: 'suspended' }, /active again/],
    ['End access for a@example.test', 'revokeMember', 'End access', { email: 'a@example.test', status: 'active' }, /has ended/],
  ]) {
    it(`${action}: a confirm step first (focused, cancellable), then the Function`, async () => {
      const target = row(rowOver)
      const api = stubApi([target])
      const r = render(<MemberManagement api={api} />)
      fireEvent.click(await waitFor(() => r.getByRole('button', { name: label })))
      const group = r.getByRole('group')
      expect(document.activeElement).toBe(group.querySelector('p'))
      expect(group.textContent).toMatch(rowOver.email)
      fireEvent.click(within(group).getByRole('button', { name: 'Cancel' }))
      expect(api[action]).not.toHaveBeenCalled()
      expect(r.queryByRole('group')).toBeNull()
      fireEvent.click(r.getByRole('button', { name: label }))
      fireEvent.click(within(r.getByRole('group')).getByRole('button', { name: confirmVerb }))
      await waitFor(() => expect(r.getByRole('status').textContent).toMatch(done))
      expect(api[action]).toHaveBeenCalledWith(action === 'revokeInvite' ? target.invite.inviteId : target.uid)
    })
  }
  it('the end-access confirm says it cannot be undone and that data is kept', async () => {
    const api = stubApi([row({ email: 'a@example.test', status: 'active' })])
    const r = render(<MemberManagement api={api} />)
    fireEvent.click(await waitFor(() => r.getByRole('button', { name: 'End access for a@example.test' })))
    expect(r.getByRole('group').textContent).toMatch(/cannot be undone.*data is kept/)
  })
  it('a refused action (e.g. not the owner) is announced; the list is not changed', async () => {
    const api = stubApi([row({ email: 'a@example.test', status: 'active' })])
    api.suspend.mockResolvedValueOnce(fail('forbidden', 403))
    const r = render(<MemberManagement api={api} />)
    fireEvent.click(await waitFor(() => r.getByRole('button', { name: 'Suspend a@example.test' })))
    fireEvent.click(within(r.getByRole('group')).getByRole('button', { name: 'Suspend' }))
    await waitFor(() => expect(r.getByRole('alert').textContent).toBe('Only the owner can manage members.'))
  })
  it('the list cannot be loaded: a plain error and a retry', async () => {
    const api = stubApi([])
    api.list.mockResolvedValueOnce(fail('network', 0))
    const r = render(<MemberManagement api={api} />)
    await waitFor(() => expect(r.getByRole('alert').textContent).toMatch(/Could not reach Scalpers Corner/))
    fireEvent.click(within(r.getByRole('alert')).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(r.queryByRole('alert')).toBeNull())
  })
  it('builds its own client from getIdToken + apiBase when none is injected', async () => {
    const f = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ members: [] }) }))
    const real = globalThis.fetch
    globalThis.fetch = f
    try {
      const getIdToken = vi.fn(async () => 'synthetic-token')
      const r = render(<MemberManagement getIdToken={getIdToken} apiBase="/api" />)
      await waitFor(() => r.getByText('No members yet.'))
      expect(f.mock.calls[0][0]).toBe('/api/members')
      expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer synthetic-token')
    } finally { globalThis.fetch = real }
  })
})

describe('Member Management: re-opening a withdrawn invitation', () => {
  it('a withdrawn invitation (never joined) offers "Invite again"; access ended after joining does not', async () => {
    const api = stubApi([
      row({ email: 'w@example.test', status: 'revoked', revokedAt: T, activatedAt: null }),
      row({ email: 'g@example.test', status: 'revoked', revokedAt: T, activatedAt: T - 1000 }),
    ])
    api.invite.mockResolvedValueOnce(ok({ inviteId: 'i-re', status: 'pending', delivery: { state: 'accepted-by-firebase', at: T }, reopened: true }))
    const r = render(<MemberManagement api={api} />)
    const ended = await waitFor(() => r.getAllByTestId('mm-ended'))
    expect(within(ended[0]).getByText(/Invitation withdrawn/)).toBeTruthy()
    expect(within(ended[1]).getByText(/Access ended/)).toBeTruthy()
    expect(within(ended[1]).queryByRole('button')).toBeNull()
    fireEvent.click(within(ended[0]).getByRole('button', { name: 'Invite w@example.test again' }))
    await waitFor(() => expect(r.getByRole('status').textContent).toMatch(/Invitation to w@example\.test re-opened with a new link\. Firebase accepted the email for sending at /))
    expect(api.invite).toHaveBeenCalledWith('w@example.test')
  })
  it('the withdraw confirm says the address can be invited again', async () => {
    const api = stubApi([row({ email: 'p@example.test' })])
    const r = render(<MemberManagement api={api} />)
    fireEvent.click(await waitFor(() => r.getByRole('button', { name: 'Withdraw the invitation to p@example.test' })))
    expect(r.getByRole('group').textContent).toMatch(/You can invite this address again later/)
  })
})

describe('Member Management: security review L2 / L3', () => {
  it('withdrawing an invitation that was accepted meanwhile: the owner is told to suspend / revoke instead, and the list reloads', async () => {
    const api = stubApi([row({ email: 'p@example.test' })])
    api.revokeInvite.mockResolvedValueOnce(fail('invite-redeemed'))
    const r = render(<MemberManagement api={api} />)
    fireEvent.click(await waitFor(() => r.getByRole('button', { name: 'Withdraw the invitation to p@example.test' })))
    api.setRows([row({ email: 'p@example.test', status: 'active', admission: 'verified', activatedAt: T })])
    fireEvent.click(within(r.getByRole('group')).getByRole('button', { name: 'Withdraw invitation' }))
    await waitFor(() => expect(r.getByRole('alert').textContent).toMatch(/already accepted: they are a member now\. Suspend or revoke their access/))
    await waitFor(() => expect(r.getAllByTestId('mm-member')).toHaveLength(1))
  })
  it('an account that now signs in with another address is flagged (pending and member rows)', async () => {
    const api = stubApi([
      row({ email: 'p@example.test', authEmail: 'other@example.test', emailChanged: true }),
      row({ email: 'a@example.test', status: 'active', authEmail: 'moved@example.test', emailChanged: true }),
      row({ email: 'same@example.test', status: 'active', authEmail: 'same@example.test', emailChanged: false }),
    ])
    const r = render(<MemberManagement api={api} />)
    const flags = await waitFor(() => r.getAllByTestId('mm-email-changed'))
    expect(flags.map((f) => f.textContent)).toEqual(['Signs in now as other@example.test, not the invited address.', 'Signs in now as moved@example.test, not the invited address.'])
  })
})

describe('Member Management: one list request per panel (V2.2 journey finding)', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('a parent re-render with a new getIdToken function does NOT re-request the list; later calls use the newest getter', async () => {
    const fetchMock = vi.fn(async (_url, init) => ({ ok: true, status: 200, json: async () => (JSON.parse(init.body).action === 'list' ? { members: [] } : { inviteId: 'i-new', status: 'pending', delivery: { state: 'accepted-by-firebase', at: T } }) }))
    vi.stubGlobal('fetch', fetchMock)
    const r = render(<MemberManagement getIdToken={() => Promise.resolve('tok-1')} apiBase="/api" />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    for (let i = 0; i < 5; i++) r.rerender(<MemberManagement getIdToken={() => Promise.resolve('tok-2')} apiBase="/api" />)
    await new Promise((res) => setTimeout(res, 30))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(r.getByRole('button', { name: 'Send invitation' }).disabled).toBe(false))
    fireEvent.change(r.getByLabelText('Email address to invite'), { target: { value: 'new@example.test' } })
    fireEvent.click(r.getByRole('button', { name: 'Send invitation' }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => JSON.parse(init.body).action === 'invite')).toBe(true))
    const inv = fetchMock.mock.calls.find(([, init]) => JSON.parse(init.body).action === 'invite')
    expect(inv[1].headers.Authorization).toBe('Bearer tok-2')
  })
  it('an older list answer arriving after a newer one never overwrites it', async () => {
    let releaseOld
    const oldApi = { ...stubApi([]), list: vi.fn(() => new Promise((res) => { releaseOld = () => res(ok({ members: [row({ email: 'old@example.test' })] })) })) }
    const newApi = stubApi([row({ email: 'new@example.test' })])
    const r = render(<MemberManagement api={oldApi} />)
    r.rerender(<MemberManagement api={newApi} />)
    await waitFor(() => expect(r.getAllByTestId('mm-pending')).toHaveLength(1))
    releaseOld()
    await new Promise((res) => setTimeout(res, 20))
    expect(r.getAllByTestId('mm-pending').map((e) => e.textContent).join(' ')).toMatch(/new@example\.test/)
    expect(r.getAllByTestId('mm-pending').map((e) => e.textContent).join(' ')).not.toMatch(/old@example\.test/)
  })
})
