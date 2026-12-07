// Focus never falls to <body> when the pressed control unmounts. `focusAfter(find)` is called in the handler, before the
// change: after the next render `find()` names the element to focus; when it returns null the fallback is used (a
// function, or the id of an element — by default the Import heading, which is always mounted in the Lab).
import { useEffect, useRef, useState } from 'react'

export function useFocusAfter(fallback = 'lab-import-h') {
  const want = useRef(null)
  const [, tick] = useState(0)
  useEffect(() => {
    const find = want.current
    if (!find) return
    const el = find() || (typeof fallback === 'function' ? fallback() : document.getElementById(fallback))
    if (el) { want.current = null; el.focus() }
  })
  return (find) => { want.current = find; tick((t) => t + 1) }
}

// The heading to fall back to when a whole section unmounts: the nearest focusable heading of the panel that held it.
export function hostHeading(el) {
  const host = el && (el.closest('[role="tabpanel"]') || el.parentElement)
  if (!host) return () => null
  return () => (host.isConnected ? host.querySelector('h2[tabindex], h3[tabindex]') : null)
}
