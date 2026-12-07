// The sign-up / sign-in / reset / verification journeys over Firebase Auth. The Firebase functions are INJECTED (api),
// so the journeys are tested without a network and run unchanged against the emulators.
//
// No account enumeration (authMessages.js): signUp answers { ok: true } whether the address was new or already
// registered, sends nothing extra to an existing address, and signs the new account out again so both cases end on the
// same screen. requestReset answers { ok: true } for unknown addresses. No continue URL is ever passed: the links in
// Firebase's emails go to Firebase's own action handler (no open redirect). Nothing here logs: no address, password or
// token.
import { emailProblem, passwordProblem, normalEmail, signInMessage, signUpMessage, resetMessage, verifyMessage } from './authMessages.js'
import { holdAuth } from './authHold.js'

const codeOf = (e) => (e && typeof e.code === 'string' ? e.code : 'unknown')

export async function signUp(api, auth, email, password) {
  const bad = emailProblem(email) || passwordProblem(password, email)
  if (bad) return { ok: false, message: bad }
  const release = holdAuth() // the new account is signed in for a moment: the gate keeps showing this screen
  try {
    let cred
    try { cred = await api.createUserWithEmailAndPassword(auth, normalEmail(email), password) } catch (e) {
      if (codeOf(e) === 'auth/email-already-in-use') return { ok: true }
      return { ok: false, message: signUpMessage(codeOf(e)) }
    }
    try { await api.sendEmailVerification(cred.user) } catch { /* not said here (it would differ from a registered address); resend is offered after sign-in */ }
    try { await api.signOut(auth) } catch { /* the gate then shows the verification screen, which is still correct */ }
    return { ok: true }
  } finally { release() }
}

export async function signIn(api, auth, email, password) {
  const bad = emailProblem(email)
  if (bad) return { ok: false, message: bad }
  if (!password) return { ok: false, message: 'Enter your password.' }
  try { await api.signInWithEmailAndPassword(auth, normalEmail(email), password); return { ok: true } } catch (e) {
    return { ok: false, message: signInMessage(codeOf(e)) }
  }
}

export async function requestReset(api, auth, email) {
  const bad = emailProblem(email)
  if (bad) return { ok: false, message: bad }
  try { await api.sendPasswordResetEmail(auth, normalEmail(email)) } catch (e) {
    const c = codeOf(e)
    if (c === 'auth/user-not-found' || c === 'auth/invalid-credential' || c === 'auth/user-disabled') return { ok: true }
    return { ok: false, message: resetMessage(c) }
  }
  return { ok: true }
}

export async function resendVerification(api, user) {
  try { await api.sendEmailVerification(user); return { ok: true } } catch (e) { return { ok: false, message: verifyMessage(codeOf(e)) } }
}

// after the link is opened: reload the account AND refresh the ID token, so the rules see email_verified = true
export async function refreshVerification(user) {
  try {
    await user.reload()
    if (!user.emailVerified) return { ok: true, verified: false }
    await user.getIdToken(true)
    return { ok: true, verified: true }
  } catch (e) {
    return { ok: false, message: codeOf(e) === 'auth/network-request-failed' ? signInMessage('auth/network-request-failed') : 'Could not check right now. Try again in a moment.' }
  }
}
