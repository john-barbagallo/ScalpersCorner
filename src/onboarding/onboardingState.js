// First-run welcome: what Today shows a signed-in member, from the workspace state the Lab reports
// (labBridge.setLabWorkspace) and one per-sign-in preference. PURE (storage is passed in).
//
// The preference lives in localStorage under the sign-in's scope digest (storageScope.js), like every other device key:
// no uid or email in it. Values: 'started' (the welcome was shown on an empty workspace), 'skipped', 'done'.
// An existing user whose workspace already holds a history never sees the welcome (no 'started' was ever written).

export const PREFS = Object.freeze(['started', 'skipped', 'done'])
export const onboardKey = (scope) => (scope ? `tc-onboard-${scope}` : null)
export const readPref = (raw) => (PREFS.includes(raw) ? raw : null)

// -> 'none' | 'welcome' | 'resume' (skipped, still empty: one line to bring it back) | 'ready' (the first import is in)
export function welcomeMode(workspace, scope, pref) {
  if (!workspace || !scope || workspace.scope !== scope) return 'none'
  if (workspace.state === 'empty') return pref === 'done' ? 'none' : pref === 'skipped' ? 'resume' : 'welcome'
  return pref === 'started' ? 'ready' : 'none'
}
