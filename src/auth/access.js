// Is this signed-in account ADMITTED by the backend at the current rollout stage? Asked of the backend itself (the
// rules), never decided in the browser: read users/{uid}/meta/reset, which every admitted member may read (whether it
// exists or not, the answer is "admitted"). The app opens only for an account the rules will serve, so a sign-up can
// never land in a workspace that fails on every save.
//   'admitted' | 'denied' (permission-denied) | 'unknown' (offline, timeout, any other error)
// 'unknown' opens the app only for an account THIS device has seen admitted before (admittedKey; AuthGate), never for a new
// or refused one: an unreachable backend is not an admission.
export async function probeAccess(read, { timeoutMs = 8000 } = {}) {
  let timer
  try {
    return await Promise.race([
      Promise.resolve().then(read).then(() => 'admitted'),
      new Promise((res) => { timer = setTimeout(() => res('unknown'), timeoutMs) }),
    ])
  } catch (e) {
    return e && e.code === 'permission-denied' ? 'denied' : 'unknown'
  } finally { clearTimeout(timer) }
}

// the per-sign-in "admitted on this device" mark: scope digest only (storageScope.js), no uid or email
export const admittedKey = (scope) => (scope ? `tc-admitted-${scope}` : null)
