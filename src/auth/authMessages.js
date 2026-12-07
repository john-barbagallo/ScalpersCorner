// What the sign-in, sign-up and password-reset screens say. PURE (no Firebase, no DOM).
//
// NO ACCOUNT ENUMERATION (the reviewer PM 2026-11-05): no message may tell a visitor whether an address has an account.
//   * sign-in: a wrong password, an unknown address and a disabled account read the same
//   * sign-up: an address already registered reads exactly as a new one (authFlows.signUp)
//   * reset: an unknown address reads exactly as a known one
// Only facts about what the VISITOR typed (format, length) or about the service (busy, offline) are said plainly.

export const MIN_PASSWORD = 8
export const MAX_PASSWORD = 128
export const MAX_EMAIL = 254

const NOT_VALID = 'That email address is not valid.'
const INCORRECT = 'Email or password is incorrect.'
const BUSY = 'Too many attempts. Wait a few minutes and try again.'
const OFFLINE = 'Could not reach the sign-in service. Check your connection and try again.'

export function signInMessage(code) {
  switch (code) {
    case 'auth/invalid-email': return NOT_VALID
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/user-disabled': return INCORRECT
    case 'auth/too-many-requests': return BUSY + ' If you forgot your password, reset it.'
    case 'auth/network-request-failed': return OFFLINE
    default: return 'Could not sign in. Check your details and try again.'
  }
}

// sign-up errors the visitor can act on. 'auth/email-already-in-use' never reaches here (authFlows treats it as success).
export function signUpMessage(code) {
  switch (code) {
    case 'auth/invalid-email': return NOT_VALID
    case 'auth/weak-password':
    case 'auth/password-does-not-meet-requirements': return `Choose a stronger password: at least ${MIN_PASSWORD} characters, and not your email address.`
    case 'auth/operation-not-allowed':
    case 'auth/admin-restricted-operation': return 'New accounts are not open right now.'
    case 'auth/too-many-requests': return BUSY
    case 'auth/network-request-failed': return OFFLINE
    default: return 'Could not create the account. Try again in a moment.'
  }
}

export function resetMessage(code) {
  switch (code) {
    case 'auth/invalid-email': return NOT_VALID
    case 'auth/too-many-requests': return BUSY
    case 'auth/network-request-failed': return OFFLINE
    default: return 'Could not send the reset email. Try again in a moment.'
  }
}

export function verifyMessage(code) {
  if (code === 'auth/too-many-requests') return 'A verification email was sent a moment ago. Wait a few minutes before asking for another.'
  if (code === 'auth/network-request-failed') return OFFLINE
  return 'Could not send the verification email. Try again in a moment.'
}

// the neutral reset screen: identical for a known and an unknown address (sign-up's is in signupCopy.js)
export const RESET_SENT = 'If an account uses this address, a password reset link is on its way. Check your inbox and spam folder.'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
export const normalEmail = (s) => String(s == null ? '' : s).trim()
// -> null when acceptable, else the message
export function emailProblem(raw) {
  const e = normalEmail(raw)
  if (!e) return 'Enter your email address.'
  if (e.length > MAX_EMAIL || !EMAIL_RE.test(e)) return NOT_VALID
  return null
}
// length rules only (NIST SP 800-63B: no composition rules); never the address itself
export function passwordProblem(pw, email = '') {
  const p = String(pw == null ? '' : pw)
  if (p.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`
  if (p.length > MAX_PASSWORD) return `Use at most ${MAX_PASSWORD} characters.`
  if (normalEmail(email) && p.trim().toLowerCase() === normalEmail(email).toLowerCase()) return 'Your password cannot be your email address.'
  return null
}
