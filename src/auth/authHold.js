// While sign-up runs, Firebase signs the new account in for a moment; the gate keeps showing the sign-up screen until
// the journey ends (authFlows.signUp), so a new address and a registered one end on the same screen.
let holds = 0
const listeners = new Set()
const emit = () => { for (const fn of listeners) fn() }
export function holdAuth() {
  holds += 1; emit()
  let done = false
  return () => { if (done) return; done = true; holds -= 1; emit() }
}
export const isAuthHeld = () => holds > 0
export function subscribeAuthHold(fn) { listeners.add(fn); return () => { listeners.delete(fn) } }
