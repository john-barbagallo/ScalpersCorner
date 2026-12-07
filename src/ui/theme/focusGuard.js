// WCAG 2.2 SC 2.4.11 (Focus Not Obscured): keep the focused control clear of the sticky header and the phone's fixed
// bottom bar. Chromium honours `scroll-padding` (components.css) when focus moves; WebKit does not, so this nudges the
// page just enough. Presentation only; a no-op where layout has no size (tests) or nothing overlaps.
export function installFocusGuard(win = typeof window !== 'undefined' ? window : null) {
  if (!win || !win.document) return () => {}
  const doc = win.document
  const onFocus = (e) => {
    const el = e.target
    if (!el || typeof el.getBoundingClientRect !== 'function' || el === doc.body) return
    const r = el.getBoundingClientRect()
    if (!r.height) return
    const header = doc.querySelector('.app__header')
    const nav = doc.querySelector('.app-nav')
    let top = header ? header.getBoundingClientRect().bottom : 0
    // Review V2: the Review's sticky save bar, while stuck under the header, is part of the top (WCAG 2.4.11)
    const bar = doc.querySelector('#lab-body > .lab-bar')
    if (bar && !bar.contains(el) && win.getComputedStyle(bar).position === 'sticky') {
      const b = bar.getBoundingClientRect()
      if (b.height && b.top <= top + 2 && b.bottom > top) top = b.bottom
    }
    const navFixed = nav && win.getComputedStyle(nav).position === 'fixed'
    const bottom = navFixed ? nav.getBoundingClientRect().top : win.innerHeight
    if (header && header.contains(el)) return
    if (nav && nav.contains(el)) return
    if (r.bottom > bottom - 4) win.scrollBy(0, r.bottom - bottom + 12)
    else if (r.top < top + 4) win.scrollBy(0, r.top - top - 12)
  }
  doc.addEventListener('focusin', onFocus)
  return () => doc.removeEventListener('focusin', onFocus)
}
