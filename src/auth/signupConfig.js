// Is the sign-up screen part of THIS build? Off unless the build sets VITE_SIGNUP_ENABLED=true (an owner rollout
// decision, docs/cockpit2/AUTH_ONBOARDING.md §5). Off, the bundle carries no sign-up call (tools/check-prod-artifact.js).
export const SIGNUP_ENABLED = import.meta.env.VITE_SIGNUP_ENABLED === 'true'
