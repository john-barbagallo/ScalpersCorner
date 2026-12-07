// The auth gate. Resolves Firebase auth state, then renders:
//   - a setup notice if Firebase isn't configured yet (no .env),
//   - the sign-in screen if signed out (or while a sign-up is running: src/auth/authHold.js),
//   - once signed in, it ASKS THE BACKEND whether this account is admitted (src/auth/access.js):
//       admitted -> children({ user, signOut, owner }); the device remembers it (admittedKey). owner: the backend's ownerProof
//         answered for this account (the only thing that may offer the owner's legacy Lab copy)
//       cannot be reached -> the app only if this device saw the account admitted before; else "could not reach" + retry
//       refused, email not verified -> "verify your email" (resend, continue, sign out)
//       refused, email verified     -> "not open to new accounts yet" (sign out); nothing is stored for the account
//       refused, but INVITED (V2.2, docs/cockpit2/V2_2_MEMBERS.md): the members Function's own-status answer is asked first;
//         an open invitation is redeemed, the ID token force-refreshed and the backend asked again; an expired, suspended or
//         withdrawn one gets its own plain screen. The SERVER decides; this only reads the caller's own state.
// Nothing below the gate (the app and its data) renders until an admitted user is present. main.jsx keys the app by uid,
// so a sign-out unmounts it and another account mounts a fresh one.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { onAuthStateChanged, sendEmailVerification, signOut as fbSignOut } from 'firebase/auth'
import { doc, getDocFromServer } from 'firebase/firestore'
import { auth, db, firebaseConfigured, firebaseProjectId } from '../firebase.js'
import { probeAccess, admittedKey } from '../auth/access.js'
import { labStorageScope } from '../review/storageScope.js'
import { isAuthHeld, subscribeAuthHold } from '../auth/authHold.js'
import { resendVerification, refreshVerification } from '../auth/authFlows.js'
import { createMembersApi, INVITEE_NOTICE } from '../auth/membersApi.js'
import Login from './Login.jsx'

function ConfigNotice() {
  return (
    <div className="auth-screen">
      <div className="auth-card">
        <div className="auth-title">Scalpers Corner</div>
        <div className="auth-sub">Firebase not configured</div>
        <p className="auth-note" style={{ textAlign: 'left', lineHeight: 1.5 }}>
          Create a <b>dedicated</b> Firebase project, enable
          <b> Email/Password</b> auth, then copy <code>.env.example</code> to
          <code> .env.development.local</code> and fill in the <code>VITE_FIREBASE_*</code> values from your
          project&apos;s web-app config. Restart <code>npm run dev</code>. Full steps are in
          <code> docs/INSTALL.md</code>.
        </p>
      </div>
    </div>
  )
}

const Connecting = ({ text = 'Connecting…' }) => (
  <div className="auth-screen"><div className="auth-card auth-loading" role="status">{text}</div></div>
)

// a gate screen replaced the form (or another screen): focus its heading so keyboard and screen-reader users land on it
// (final review LOW-2)
function useScreenFocus() {
  const ref = useRef(null)
  useEffect(() => { ref.current?.focus() }, [])
  return ref
}

export function VerifyEmail({ user, onContinue, onResend, onSignOut }) {
  const [busy, setBusy] = useState(null)
  const [msg, setMsg] = useState(null) // { level: 'error' | 'ok', text }
  const run = async (which, fn) => {
    setBusy(which); setMsg(null)
    try { const m = await fn(); if (m) setMsg(m) } finally { setBusy(null) }
  }
  return (
    <div className="auth-screen">
      <div className="auth-card" data-testid="auth-verify">
        <div className="auth-title">Scalpers Corner</div>
        <h1 className="auth-sub" tabIndex={-1} ref={useScreenFocus()}>Verify your email address</h1>
        <p className="auth-msg">We sent a verification link to <b>{user.email}</b>. Open it, then come back here and continue. Check your spam folder if it has not arrived.</p>
        {msg ? <div className={msg.level === 'error' ? 'auth-error' : 'auth-ok'} role={msg.level === 'error' ? 'alert' : 'status'}>{msg.text}</div> : null}
        <button type="button" className="primary auth-submit" disabled={Boolean(busy)} onClick={() => run('continue', onContinue)}>{busy === 'continue' ? 'Checking…' : 'I have verified, continue'}</button>
        <div className="auth-links">
          <button type="button" className="auth-toggle" disabled={Boolean(busy)} onClick={() => run('resend', onResend)}>Send the link again</button>
          <button type="button" className="auth-toggle" onClick={onSignOut}>Sign out</button>
        </div>
      </div>
    </div>
  )
}

export function AccessPending({ onSignOut }) {
  return (
    <div className="auth-screen">
      <div className="auth-card" data-testid="auth-pending">
        <div className="auth-title">Scalpers Corner</div>
        <h1 className="auth-sub" tabIndex={-1} ref={useScreenFocus()}>Your account is not open yet</h1>
        <p className="auth-msg">Your email is verified, but Scalpers Corner is not open to new accounts yet. Nothing is stored for this account. Sign in again once you have been told access is open.</p>
        <button type="button" className="primary auth-submit" onClick={onSignOut}>Sign out</button>
      </div>
    </div>
  )
}

export function Unreachable({ onRetry, onSignOut }) {
  return (
    <div className="auth-screen">
      <div className="auth-card" data-testid="auth-unreachable">
        <div className="auth-title">Scalpers Corner</div>
        <h1 className="auth-sub" tabIndex={-1} ref={useScreenFocus()}>Could not reach Scalpers Corner</h1>
        <p className="auth-msg" role="alert">Your workspace could not be opened because the service did not answer. Check your connection and try again.</p>
        <button type="button" className="primary auth-submit" onClick={onRetry}>Try again</button>
        <div className="auth-links"><button type="button" className="auth-toggle" onClick={onSignOut}>Sign out</button></div>
      </div>
    </div>
  )
}

// an invitee whose invitation cannot (or can no longer) be used: expired, paused, withdrawn, or not yet confirmed
export function MemberNotice({ kind, onRetry, onSignOut }) {
  const n = INVITEE_NOTICE[kind] || INVITEE_NOTICE.inactive
  return (
    <div className="auth-screen">
      <div className="auth-card" data-testid={'auth-member-' + kind}>
        <div className="auth-title">Scalpers Corner</div>
        <h1 className="auth-sub" tabIndex={-1} ref={useScreenFocus()}>{n.title}</h1>
        <p className="auth-msg" role="alert">{n.text}</p>
        {n.retry && onRetry ? <button type="button" className="primary auth-submit" onClick={onRetry}>Try again</button> : null}
        <div className="auth-links"><button type="button" className={n.retry && onRetry ? 'auth-toggle' : 'primary auth-submit'} onClick={onSignOut}>Sign out</button></div>
      </div>
    </div>
  )
}

const store = {
  get: (k) => { try { return window.localStorage.getItem(k) } catch { return null } },
  set: (k, v) => { try { window.localStorage.setItem(k, v) } catch { /* blocked: the next offline start asks again */ } },
  del: (k) => { try { window.localStorage.removeItem(k) } catch { /* blocked */ } },
}

// always the SERVER's answer, never a local cache (security review LOW-2: a cache shared by accounts on one browser could
// otherwise answer for another account); offline -> 'unknown'
const readMeta = (uid) => () => getDocFromServer(doc(db, 'users', uid, 'meta', 'reset'))
const verifyApi = { sendEmailVerification }
const defaultProbe = (uid) => probeAccess(readMeta(uid))
// is this the cockpit's owner? only the backend can say (firestore.rules ownerProof); offline or refused = no
const defaultOwnerProbe = () => probeAccess(() => getDocFromServer(doc(db, 'ownerProof', 'probe')))
// the members Function, as THIS signed-in user (an unconfigured build answers 'unconfigured': the V2.1 screens, unchanged)
const defaultMembership = (u) => createMembersApi({ getIdToken: () => u.getIdToken() })

// A refused account: is it an invitee? -> { state, member } where member is null (not an invitee, or the service did not
// answer: the V2.1 screens decide) or a MemberNotice kind. An open invitation is redeemed here, then the backend asked again.
async function admitInvitee(u, api, probe) {
  const st = await api.status()
  if (!st.ok) return { state: 'denied', member: st.error === 'account-disabled' || st.status === 401 ? 'inactive' : null }
  const s = st.data && st.data.state
  if (s === 'invited') {
    const rd = await api.redeem()
    if (!rd.ok) {
      if (rd.error === 'unproven') return { state: 'denied', member: 'unproven' }
      if (['expired', 'suspended', 'revoked'].includes(rd.state)) return { state: 'denied', member: rd.state }
      if (rd.error === 'account-disabled' || rd.status === 401) return { state: 'denied', member: 'inactive' }
      return { state: 'denied', member: 'redeem-failed' }
    }
  } else if (s !== 'active') {
    return { state: 'denied', member: ['expired', 'suspended', 'revoked'].includes(s) ? s : null }
  }
  // redeemed now (or earlier): the address is verified server-side, so the token must be refreshed before the rules see it
  try { await u.getIdToken(true) } catch { return { state: 'denied', member: 'inactive' } }
  const again = await probe(u.uid)
  return again === 'admitted' ? { state: 'admitted', member: null } : { state: again === 'denied' ? 'denied' : again, member: again === 'denied' ? 'redeem-failed' : null }
}

export default function AuthGate({ children, probe = defaultProbe, ownerProbe = defaultOwnerProbe, membership = defaultMembership }) {
  const [user, setUser] = useState(null)
  const [ready, setReady] = useState(false)
  const [access, setAccess] = useState({ uid: null, state: 'checking', owner: false, member: null })
  const held = useSyncExternalStore(subscribeAuthHold, isAuthHeld, isAuthHeld)
  const asked = useRef(0)

  useEffect(() => {
    if (!firebaseConfigured) { setReady(true); return undefined }
    return onAuthStateChanged(auth, (u) => { setUser(u); setReady(true) })
  }, [])

  const ask = useCallback(async (u) => {
    const n = ++asked.current
    setAccess({ uid: u.uid, state: 'checking', owner: false, member: null })
    let state = await probe(u.uid)
    let member = null
    if (state === 'denied') {
      try { ({ state, member } = await admitInvitee(u, membership(u), probe)) } catch { member = null }
    }
    const owner = state === 'admitted' && (await ownerProbe(u.uid)) === 'admitted'
    const k = admittedKey(labStorageScope(u.uid))
    if (state === 'admitted' && k) store.set(k, '1')
    else if (state === 'denied' && k) store.del(k)
    else if (state === 'unknown') state = k && store.get(k) === '1' ? 'admitted-before' : 'unreachable'
    if (n === asked.current) setAccess({ uid: u.uid, state, owner, member })
    return state
  }, [probe, ownerProbe, membership])

  useEffect(() => { if (user && !held) ask(user) }, [user, held, ask])

  const signOut = () => fbSignOut(auth)

  if (!firebaseConfigured) return <ConfigNotice />
  if (!ready) return <Connecting />
  if (!user || held) return <Login />
  if (access.uid !== user.uid || access.state === 'checking') return <Connecting text="Opening your workspace…" />
  if (access.state === 'denied') {
    if (access.member) return <MemberNotice kind={access.member} onRetry={() => ask(user)} onSignOut={signOut} />
    if (!user.emailVerified) {
      return (
        <VerifyEmail
          user={user}
          onSignOut={signOut}
          onResend={async () => { const r = await resendVerification(verifyApi, user); return r.ok ? { level: 'ok', text: 'Sent. Check your inbox.' } : { level: 'error', text: r.message } }}
          onContinue={async () => {
            const r = await refreshVerification(user)
            if (!r.ok) return { level: 'error', text: r.message }
            if (!r.verified) return { level: 'error', text: 'This address is not verified yet. Open the link in the email first.' }
            await ask(user) // verified: the backend answers again (admitted, or not open yet)
            return null
          }}
        />
      )
    }
    return <AccessPending onSignOut={signOut} />
  }
  if (access.state === 'unreachable') return <Unreachable onRetry={() => ask(user)} onSignOut={signOut} />

  return children({ user, projectId: firebaseProjectId, signOut, owner: access.owner === true })
}
