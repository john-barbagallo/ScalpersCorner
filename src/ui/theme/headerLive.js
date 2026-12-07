// The sticky header's REAL height as --header-live on <html> (V1.6 release direction). At larger text on a phone the
// brand wraps and the header grows past --header-h; every sticky offset and scroll margin reads --header-live (falling
// back to --header-h), so nothing slides under the header. Presentation only; a no-op without ResizeObserver (tests).
export function installHeaderLive(win = typeof window !== 'undefined' ? window : null) {
  if (!win || !win.document || typeof win.ResizeObserver !== 'function') return () => {}
  const doc = win.document
  const header = doc.querySelector('.app__header')
  if (!header) return () => {}
  // same meaning as --header-h: the bar itself, without its safe-area top padding (offsets add that inset themselves);
  // never below --header-h's own value, so normal sizes are unchanged
  const set = () => {
    const h = header.getBoundingClientRect().height - (parseFloat(win.getComputedStyle(header).paddingTop) || 0)
    const base = parseFloat(win.getComputedStyle(doc.documentElement).getPropertyValue('--header-h')) || 0
    doc.documentElement.style.setProperty('--header-live', `${Math.ceil(Math.max(h, base))}px`)
  }
  const ro = new win.ResizeObserver(set)
  ro.observe(header)
  set()
  return () => { ro.disconnect(); doc.documentElement.style.removeProperty('--header-live') }
}

// 2026-11-14 (Session Check V3 gate): a sticky bar's REAL height as a CSS variable on <html> (0px while it is not stuck in
// place — hidden, or made static by the stylesheet). The Review save bar sits under the header; what a jump scrolls to
// inside the Review reads this so it lands below the bar instead of under it (it covered the importer's heading and
// first labels on a phone). Presentation only; a no-op without ResizeObserver (tests).
// While the bar has no box (its view is hidden) the last real height is kept: a view is shown and jumped into in one task,
// before a ResizeObserver could report, so a jump calls measureStickyHeight itself first (independent review 2026-11-14).
export function measureStickyHeight(el, varName, win = typeof window !== 'undefined' ? window : null) {
  if (!el || !win || !win.document) return
  const h = el.getBoundingClientRect().height
  if (!h) return // hidden: keep the last real height
  const sticky = win.getComputedStyle(el).position === 'sticky'
  win.document.documentElement.style.setProperty(varName, `${sticky ? Math.ceil(h) : 0}px`)
}
export function trackStickyHeight(el, varName, win = typeof window !== 'undefined' ? window : null) {
  if (!el || !win || !win.document || typeof win.ResizeObserver !== 'function') return () => {}
  const set = () => measureStickyHeight(el, varName, win)
  const ro = new win.ResizeObserver(set)
  ro.observe(el)
  set()
  return () => { ro.disconnect(); win.document.documentElement.style.removeProperty(varName) }
}
