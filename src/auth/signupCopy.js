// Everything the sign-up screen says. Referenced by Login.jsx ONLY when the build enables sign-up (signupConfig.js), so a
// build without it carries none of this (tools/check-prod-artifact.js checks for SIGNUP_MARKERS).
import { MIN_PASSWORD } from './authMessages.js'

export const SIGNUP_COPY = Object.freeze({
  title: 'Create your account',
  button: 'Create account',
  link: 'New here? Create an account',
  back: 'Already have an account? Sign in',
  passwordHint: ` (at least ${MIN_PASSWORD} characters)`,
  // the neutral screen: identical for a new address and a registered one (authFlows.signUp)
  sent: 'If this address can be used for a new account, we have sent a verification link to it. Open the link, then sign in. ' +
    'Already have an account with this address? Sign in, or reset your password.',
  note: 'Your workspace is private to your account: other users can never see your trades or notes.',
})
