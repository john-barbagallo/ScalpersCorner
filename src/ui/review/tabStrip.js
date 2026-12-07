// Review-wide mobile UX (2026-11-23): on a phone the Review tabs are ONE horizontally scrolling row instead of a 3-4 row
// grid. Two small DOM helpers, kept apart from React so they are unit-testable:
//   revealTab  — scroll the STRIP (never the page) so the selected tab is fully visible, with a little room beside it
//   markEdges  — say on the strip whether more tabs sit off either edge (data-more-start / data-more-end), which the CSS
//                shows as a fade, so a hidden tab is never a surprise
// Both do nothing when the strip does not scroll (desktop: the tabs fit on one line).

const EDGE = 2 // px of slack before an edge counts as "more there"

// room: clear of the 2.5rem edge fade, so the selected tab is never dimmed and the tab before it peeks in (review M1)
export function revealTab(strip, tabEl, { room = 44, smooth = false } = {}) {
  if (!strip || !tabEl || strip.scrollWidth <= strip.clientWidth + EDGE) return false
  const s = strip.getBoundingClientRect(), t = tabEl.getBoundingClientRect()
  let delta = 0
  if (t.left < s.left + room) delta = t.left - s.left - room
  else if (t.right > s.right - room) delta = t.right - s.right + room
  if (!delta) return false
  const left = Math.max(0, Math.min(strip.scrollLeft + delta, strip.scrollWidth - strip.clientWidth))
  if (typeof strip.scrollTo === 'function') strip.scrollTo({ left, behavior: smooth ? 'smooth' : 'auto' })
  else strip.scrollLeft = left
  return true
}

export function markEdges(strip) {
  if (!strip) return
  const scrolls = strip.scrollWidth > strip.clientWidth + EDGE
  const start = scrolls && strip.scrollLeft > EDGE
  const end = scrolls && strip.scrollLeft + strip.clientWidth < strip.scrollWidth - EDGE
  if (start) strip.setAttribute('data-more-start', ''); else strip.removeAttribute('data-more-start')
  if (end) strip.setAttribute('data-more-end', ''); else strip.removeAttribute('data-more-end')
}

// the user asked the system for less motion: jump, never glide
export const prefersLessMotion = () => {
  try { return typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return true }
}
