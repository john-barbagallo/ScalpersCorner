// The browser side of the members Function (functions/members.js; docs/cockpit2/V2_2_MEMBERS.md). Every call is a POST
// with the signed-in user's Firebase ID token; the SERVER decides who may do what (the owner panel is only a view).
//
// URL: the same mechanism as every other /api call (src/apiBase.js): a production build calls the same-origin Hosting
// rewrite /api/members; a dev / emulator build calls VITE_FEED_BASE_URL + '/members'; neither -> '' (feature off).
// `apiBase` overrides it ('/api' in production, an emulator base in tests; '' = off).
//
// Every call resolves (never throws): { ok: true, status, data } | { ok: false, status, error, state }
//   error: the Function's code ('forbidden', 'rate-limited', 'invite-expired', ...) or 'network' | 'unconfigured' |
//          'no-token' | 'account-disabled' | 'bad-response' | 'http-<status>'
import { apiUrl } from '../apiBase.js'

export function membersUrl(apiBase) {
  if (apiBase != null) return apiBase ? String(apiBase).replace(/\/+$/, '') + '/members' : ''
  return apiUrl('members')
}

const timeoutSignal = (ms) => (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ms) : undefined)

export function createMembersApi({ getIdToken, apiBase, fetchImpl, timeoutMs = 20000 } = {}) {
  const url = membersUrl(apiBase)
  const doFetch = fetchImpl || ((...a) => globalThis.fetch(...a))
  async function call(action, payload = {}) {
    if (!url) return { ok: false, status: 0, error: 'unconfigured', state: null }
    let token
    try { token = await getIdToken() } catch (e) {
      const code = e && e.code
      return { ok: false, status: 0, error: code === 'auth/user-disabled' || code === 'auth/user-token-expired' ? 'account-disabled' : 'no-token', state: null }
    }
    if (!token) return { ok: false, status: 0, error: 'no-token', state: null }
    let r
    try {
      r = await doFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ ...payload, action }), signal: timeoutSignal(timeoutMs) })
    } catch { return { ok: false, status: 0, error: 'network', state: null } }
    let body = null
    try { body = await r.json() } catch { body = null }
    const isObj = body && typeof body === 'object' && !Array.isArray(body)
    if (!r.ok) return { ok: false, status: r.status, error: (isObj && typeof body.error === 'string' && body.error) || 'http-' + r.status, state: (isObj && body.state) || null }
    if (!isObj) return { ok: false, status: r.status, error: 'bad-response', state: null } // e.g. the app page, not the Function
    return { ok: true, status: r.status, data: body }
  }
  return {
    url,
    status: () => call('status'),
    redeem: () => call('redeem'),
    list: () => call('list'),
    invite: (email) => call('invite', { email }),
    resend: (inviteId) => call('resend', { inviteId }),
    revokeInvite: (inviteId) => call('revokeInvite', { inviteId }),
    copyLink: (inviteId) => call('copyLink', { inviteId }),
    suspend: (uid) => call('suspend', { uid }),
    reinstate: (uid) => call('reinstate', { uid }),
    revokeMember: (uid) => call('revokeMember', { uid }),
  }
}

// Owner-facing words for the Function's codes (no internals).
export function memberErrorText(error) {
  switch (error) {
    case 'bad-email': return 'That email address is not valid.'
    case 'self-invite': return 'That is your own address.'
    case 'already-member': return 'That person is already a member.'
    case 'member-suspended': return 'That member is suspended. Reinstate them in the list instead.'
    case 'member-revoked': return 'Access for that address was ended after they joined. It cannot be reopened or invited again.'
    case 'account-exists': return 'An account with that address already exists and was not created by an invitation. Nothing was changed. Check the address.'
    case 'invite-expired': return 'That invitation has expired. Send a new one instead.'
    case 'invite-revoked': return 'That invitation was withdrawn.'
    case 'invite-redeemed': return 'That invitation was already accepted: they are a member now. Suspend or revoke their access in the Members list instead.'
    case 'invite-superseded': return 'A newer invitation replaced that one. Refresh the list.'
    case 'not-active': return 'Only an active member can be suspended.'
    case 'not-suspended': return 'Only a suspended member can be reinstated.'
    case 'not-found': return 'That invitation or member no longer exists. Refresh the list.'
    case 'owner-target': return 'The owner account cannot be changed here.'
    case 'rate-limited': return 'Too many invitations in a short time. Try again later.'
    case 'forbidden': return 'Only the owner can manage members.'
    case 'unauthorized': case 'no-token': case 'account-disabled': return 'Your sign-in has expired. Sign in again.'
    case 'network': return 'Could not reach Scalpers Corner. Check your connection and try again.'
    case 'unconfigured': return 'Member management is not available in this build.'
    default: return 'That did not work. Try again in a moment.'
  }
}

// What the owner is told about an invitation email. Firebase ACCEPTING an email for sending is all the app can know:
// never "delivered".
export function deliveryText(delivery, fmt = (ms) => new Date(ms).toLocaleString()) {
  const at = delivery && delivery.at ? fmt(delivery.at) : null
  switch (delivery && delivery.state) {
    case 'accepted-by-firebase': return at ? `Firebase accepted the email for sending at ${at}` : 'Firebase accepted the email for sending'
    case 'failed': return 'Sending failed'
    case 'owner-delivered': return at ? `Link copied at ${at} for you to send yourself` : 'Link copied for you to send yourself'
    default: return 'Not sent — copy the link and send it yourself'
  }
}

// What an INVITEE is told, by their own state (src/ui/AuthGate.jsx). Plain words, nothing about anyone else.
export const INVITEE_NOTICE = Object.freeze({
  expired: { title: 'This invitation has expired', text: 'This invitation has expired. Ask the person who invited you to send a new one.' },
  suspended: { title: 'Your access is paused', text: 'Your access to Scalpers Corner is paused. Ask the person who invited you if you think this is a mistake.' },
  revoked: { title: 'Your access has ended', text: 'This invitation or your access to Scalpers Corner has been withdrawn. Ask the person who invited you if you think this is a mistake.' },
  inactive: { title: 'Your access is not active', text: 'Your access to Scalpers Corner is paused or has ended. Ask the person who invited you.' },
  unproven: { title: 'We could not confirm your invitation yet', text: 'Sign out, choose "Forgot password?" with the address you were invited at, set a password from the email you receive, then sign in again.', retry: true },
  'redeem-failed': { title: 'Your invitation could not be opened', text: 'Your invitation could not be opened right now. Try again in a moment.', retry: true },
})
