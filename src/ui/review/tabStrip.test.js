// Review-wide mobile UX (2026-11-23): the phone tab strip helpers — the strip scrolls (never the page) to show the
// selected tab, and says which edges hide more tabs. Fake geometry: the strip shows x 0..300 of a 700 px wide row.
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { revealTab, markEdges } from './tabStrip.js'
import { saveBarPinned } from './TradeReviewLab.jsx'

function strip({ scrollLeft = 0, clientWidth = 300, scrollWidth = 700 } = {}) {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientWidth', { value: clientWidth })
  Object.defineProperty(el, 'scrollWidth', { value: scrollWidth })
  el.scrollLeft = scrollLeft
  el.getBoundingClientRect = () => ({ left: 0, right: clientWidth, top: 0, bottom: 44 })
  el.scrollTo = vi.fn(({ left }) => { el.scrollLeft = left })
  return el
}
// a tab at row position x..x+w; its on-screen box moves with the strip's scroll
const tab = (s, x, w = 100) => ({ getBoundingClientRect: () => ({ left: x - s.scrollLeft, right: x + w - s.scrollLeft, top: 0, bottom: 44 }) })

describe('revealTab', () => {
  it('scrolls the strip so a tab past the right edge is fully shown with room beside it', () => {
    const s = strip(); const t = tab(s, 450)
    expect(revealTab(s, t)).toBe(true)
    expect(s.scrollLeft).toBe(450 + 100 - 300 + 44) // clear of the 2.5rem edge fade
    const b = t.getBoundingClientRect(); expect(b.left >= 0 && b.right <= 300).toBe(true)
  })
  it('scrolls back for a tab past the left edge, never below 0', () => {
    const s = strip({ scrollLeft: 300 }); const t = tab(s, 10)
    revealTab(s, t)
    expect(s.scrollLeft).toBe(0)
  })
  it('never scrolls past the end of the row', () => {
    const s = strip({ scrollLeft: 0 }); const t = tab(s, 600)
    revealTab(s, t)
    expect(s.scrollLeft).toBe(400) // scrollWidth - clientWidth
  })
  it('a tab already in view, a strip that does not scroll (desktop) or a missing tab: nothing moves', () => {
    const s = strip({ scrollLeft: 0 })
    expect(revealTab(s, tab(s, 100))).toBe(false)
    const wide = strip({ clientWidth: 700, scrollWidth: 700 })
    expect(revealTab(wide, tab(wide, 600))).toBe(false)
    expect(revealTab(s, null)).toBe(false)
    expect(s.scrollTo).not.toHaveBeenCalled()
  })
  it('glides only when asked (reduced motion jumps)', () => {
    const s = strip(); revealTab(s, tab(s, 450), { smooth: true })
    expect(s.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }))
    const j = strip(); revealTab(j, tab(j, 450))
    expect(j.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'auto' }))
  })
})

describe('markEdges', () => {
  const edges = (s) => [s.hasAttribute('data-more-start'), s.hasAttribute('data-more-end')]
  it('marks the edges that hide more tabs', () => {
    const s = strip({ scrollLeft: 0 }); markEdges(s); expect(edges(s)).toEqual([false, true])
    s.scrollLeft = 200; markEdges(s); expect(edges(s)).toEqual([true, true])
    s.scrollLeft = 400; markEdges(s); expect(edges(s)).toEqual([true, false])
  })
  it('no marks when everything fits', () => {
    const s = strip({ clientWidth: 700, scrollWidth: 700 }); s.setAttribute('data-more-end', '')
    markEdges(s); expect(edges(s)).toEqual([false, false])
  })
})

describe('the phone layout contract (review.css)', () => {
  const css = readFileSync('src/ui/theme/screens/review.css', 'utf8')
  it('calm bar is never sticky; phone tabs are one scrolling row that contains its hidden label parts', () => {
    expect(css).toMatch(/\.lab-panel \.lab-bar--calm \{ position: static; box-shadow: none; \}/)
    expect(css).toMatch(/\.lab-panel \.lab-tabs \{ position: relative; display: flex; flex-wrap: nowrap;[^}]*overflow-x: auto;/)
    expect(css).toMatch(/\.lab-panel \.lab-tabs \.lab-tab, \.lab-panel \.lab-tabs \[role="tab"\] \{ flex: 0 0 auto; white-space: nowrap; min-height: 44px;/)
    expect(css).not.toMatch(/scroll-snap-(type|align)/) // a snap would pull a tab flush under the edge fade
    expect(css).toMatch(/\.lab-panel \.lab-tabs \.lab-tab:focus-visible \{ outline: 2px solid var\(--c-focus\)/)
  })
})

describe('saveBarPinned — the bar covers the page only while it needs the trader', () => {
  it('everything saved, a plain message, or a faded one: calm', () => {
    expect(saveBarPinned({ device: 'ok' })).toBe(false)
    expect(saveBarPinned({ device: 'ok', feedback: { text: 'Restored from this device', level: 'ok' } })).toBe(false)
    expect(saveBarPinned({ device: 'ok', quiet: true, feedback: { text: 'Not saved: x', level: 'error' } })).toBe(false)
    expect(saveBarPinned({ device: 'warn', phase: 'ready' })).toBe(false) // autosave's moment between an edit and its save
    expect(saveBarPinned({ device: 'none', phase: 'starting' })).toBe(false)
  })
  it('a fresh warning / error / idea link (review H1), a save that failed or cannot happen, or failed reconciliation: pinned', () => {
    expect(saveBarPinned({ device: 'ok', feedback: { text: 'Not saved: x. Use Download instead.', level: 'error' } })).toBe(true)
    expect(saveBarPinned({ device: 'ok', feedback: { text: 'Archived: read-only', level: 'warn' } })).toBe(true)
    expect(saveBarPinned({ device: 'ok', feedback: { text: 'I3 confirmed', level: 'ok', ideaId: 'I3' } })).toBe(true)
    expect(saveBarPinned({ device: 'fail' })).toBe(true)
    expect(saveBarPinned({ device: 'ok', reconFailed: true })).toBe(true)
    expect(saveBarPinned({ device: 'warn', phase: 'unavailable' })).toBe(true)
    expect(saveBarPinned({ device: 'none', file: 'warn', phase: 'unavailable' })).toBe(true)
  })
})
