// The signed-out screen: sign in, create an account (only in a build with sign-up enabled, src/auth/signupConfig.js),
// and reset a forgotten password. Email and password through Firebase Auth.
//
// No message tells a visitor whether an address has an account (src/auth/authMessages.js). What a new account can reach
// is decided by the backend (firestore.rules admitted()); AuthGate asks it before opening the app.

import { useEffect, useRef, useState } from 'react'
import { createUserWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, signInWithEmailAndPassword, signOut } from 'firebase/auth'
import { auth } from '../firebase.js'
import { SIGNUP_ENABLED } from '../auth/signupConfig.js'
import { signIn, signUp, requestReset } from '../auth/authFlows.js'
import { MIN_PASSWORD, RESET_SENT } from '../auth/authMessages.js'
import { SIGNUP_COPY } from '../auth/signupCopy.js'

// a build without sign-up carries no sign-up call (the constant drops it from the bundle)
const api = {
  createUserWithEmailAndPassword: SIGNUP_ENABLED ? createUserWithEmailAndPassword : null,
  sendEmailVerification: SIGNUP_ENABLED ? sendEmailVerification : null,
  sendPasswordResetEmail, signInWithEmailAndPassword, signOut,
}

const TITLES = { signin: 'Sign in', forgot: 'Reset your password', 'signup-sent': 'Check your email', 'reset-sent': 'Check your email' }

// signup: the sign-up copy, or null when this build has no sign-up
export default function Login({ signup = SIGNUP_ENABLED ? SIGNUP_COPY : null, flows = { signIn, signUp, requestReset }, firebaseApi = api }) {
  const [mode, setMode] = useState('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const head = useRef(null)
  const first = useRef(true)

  useEffect(() => { if (first.current) { first.current = false; return } head.current?.focus() }, [mode])
  const go = (m) => { setMode(m); setError(''); setPassword(''); setShow(false) }

  const submit = async (e) => {
    e.preventDefault()
    if (busy) return
    setError(''); setBusy(true)
    try {
      if (mode === 'signin') {
        const r = await flows.signIn(firebaseApi, auth, email, password)
        if (!r.ok) setError(r.message) // on success the gate takes over
      } else if (mode === 'signup' && signup) {
        const r = await flows.signUp(firebaseApi, auth, email, password)
        if (r.ok) go('signup-sent'); else setError(r.message)
      } else if (mode === 'forgot') {
        const r = await flows.requestReset(firebaseApi, auth, email)
        if (r.ok) go('reset-sent'); else setError(r.message)
      }
    } finally { setBusy(false) }
  }

  const sent = mode === 'signup-sent' || mode === 'reset-sent'
  const askPassword = mode === 'signin' || mode === 'signup'
  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={submit} noValidate aria-labelledby="auth-h" data-testid={`auth-${mode}`}>
        <div className="auth-title">Scalpers Corner</div>
        <h1 id="auth-h" className="auth-sub" tabIndex={-1} ref={head}>{mode === 'signup' ? signup.title : TITLES[mode]}</h1>

        {sent ? (
          <>
            <p className="auth-msg" role="status" data-testid="auth-sent">{mode === 'signup-sent' ? signup.sent : RESET_SENT}</p>
            <button type="button" className="primary auth-submit" onClick={() => go('signin')}>Back to sign in</button>
          </>
        ) : (
          <>
            {mode === 'forgot' ? <p className="auth-msg">Enter the email address you sign in with. If it has an account, we will email a link to choose a new password.</p> : null}
            <label className="auth-field">
              <span>Email</span>
              <input type="email" name="email" autoComplete="username" inputMode="email" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error ? 'auth-error' : undefined} required />
            </label>
            {askPassword ? (
              <label className="auth-field">
                <span>Password{mode === 'signup' ? signup.passwordHint : ''}</span>
                <input type={show ? 'text' : 'password'} name="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} minLength={mode === 'signup' ? MIN_PASSWORD : undefined} aria-invalid={error ? true : undefined} aria-describedby={error ? 'auth-error' : undefined} required />
              </label>
            ) : null}
            {askPassword ? (
              <label className="auth-check"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show password</label>
            ) : null}

            {error ? <div className="auth-error" id="auth-error" role="alert">{error}</div> : null}

            <button className="primary auth-submit" type="submit" disabled={busy} aria-busy={busy || undefined}>
              {busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : mode === 'signup' ? signup.button : 'Send reset link'}
            </button>

            <div className="auth-links">
              {mode === 'signin' ? <button type="button" className="auth-toggle" onClick={() => go('forgot')}>Forgot password?</button> : null}
              {mode === 'signin' && signup ? <button type="button" className="auth-toggle" onClick={() => go('signup')}>{signup.link}</button> : null}
              {mode !== 'signin' ? <button type="button" className="auth-toggle" onClick={() => go('signin')}>{mode === 'signup' ? signup.back : 'Back to sign in'}</button> : null}
            </div>
          </>
        )}

        <div className="auth-note">
          {mode === 'signup' ? signup.note : 'Private workspace. Your P&L and notes live behind this sign-in, never on an open URL.'}
        </div>
      </form>
    </div>
  )
}
