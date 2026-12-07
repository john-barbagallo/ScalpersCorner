// V1.6 final direction: sticky offsets follow the header's real height when larger text makes it grow.
import { describe, it, expect, afterEach } from 'vitest'
import { installHeaderLive, trackStickyHeight, measureStickyHeight } from './headerLive.js'
import fs from 'node:fs'
import path from 'node:path'

const live = () => document.documentElement.style.getPropertyValue('--header-live')
function setup(height, paddingTop = '0px') {
  document.body.innerHTML = '<header class="app__header"></header>'
  const header = document.querySelector('.app__header')
  header.getBoundingClientRect = () => ({ height })
  header.style.paddingTop = paddingTop
  document.documentElement.style.setProperty('--header-h', '56px')
  let cb = null
  const win = { document, getComputedStyle: window.getComputedStyle.bind(window), ResizeObserver: class { constructor(f) { cb = f } observe() {} disconnect() { cb = null } } }
  return { header, win, resize: (h) => { header.getBoundingClientRect = () => ({ height: h }); cb && cb() } }
}
afterEach(() => { document.body.innerHTML = ''; document.documentElement.removeAttribute('style') })

describe('--header-live', () => {
  it('equals --header-h at normal sizes (nothing moves)', () => {
    const { win } = setup(56)
    installHeaderLive(win)
    expect(live()).toBe('56px')
  })
  it('follows the header when the brand wraps, and back', () => {
    const { win, resize } = setup(56)
    installHeaderLive(win)
    resize(81)
    expect(live()).toBe('81px')
    resize(56)
    expect(live()).toBe('56px')
  })
  it('leaves out the safe-area top padding (offsets add the inset themselves), never below --header-h', () => {
    const { win, resize } = setup(103, '47px')
    installHeaderLive(win)
    expect(live()).toBe('56px')
    resize(40)
    expect(live()).toBe('56px')
  })
  it('is a no-op without ResizeObserver or a header, and cleans up', () => {
    const { win } = setup(81)
    expect(installHeaderLive({ document, getComputedStyle: win.getComputedStyle })).toBeTypeOf('function')
    expect(live()).toBe('')
    document.body.innerHTML = ''
    installHeaderLive(win)
    expect(live()).toBe('')
    const s = setup(81)
    const stop = installHeaderLive(s.win)
    expect(live()).toBe('81px')
    stop()
    expect(live()).toBe('')
  })
})

// 2026-11-14 (Session Check V3 gate): the Review's sticky save bar covered the importer's heading and first labels after a
// jump on a phone. Its real height is kept as --lab-bar-live, and the importer's scroll margin clears it.
describe('--lab-bar-live (sticky save bar)', () => {
  const bar = (height, position) => {
    document.body.innerHTML = `<div class="lab-bar" style="position:${position}"></div>`
    const el = document.querySelector('.lab-bar')
    el.getBoundingClientRect = () => ({ height })
    let cb = null
    const win = { document, getComputedStyle: window.getComputedStyle.bind(window), ResizeObserver: class { constructor(f) { cb = f } observe() {} disconnect() { cb = null } } }
    return { el, win, resize: (h) => { el.getBoundingClientRect = () => ({ height: h }); cb && cb() } }
  }
  const v = () => document.documentElement.style.getPropertyValue('--lab-bar-live')
  it('follows the bar while it is stuck in place (two rows at larger text, then one), and cleans up', () => {
    const { el, win, resize } = bar(58.2, 'sticky')
    const stop = trackStickyHeight(el, '--lab-bar-live', win)
    expect(v()).toBe('59px')
    resize(112)
    expect(v()).toBe('112px')
    resize(0) // the Review hidden (another view): the last real height is kept for the next jump into it
    expect(v()).toBe('112px')
    stop()
    expect(v()).toBe('')
  })
  it('counts nothing while the bar is not sticky (the start screen makes it a static chip); a no-op without ResizeObserver', () => {
    const { el, win } = bar(30, 'static')
    trackStickyHeight(el, '--lab-bar-live', win)
    expect(v()).toBe('0px')
    document.documentElement.removeAttribute('style')
    expect(trackStickyHeight(el, '--lab-bar-live', { document, getComputedStyle: win.getComputedStyle })).toBeTypeOf('function')
    expect(trackStickyHeight(null, '--lab-bar-live', win)).toBeTypeOf('function')
    expect(v()).toBe('')
  })
  it('measured on demand (a jump into a view shown in the same task): sticky -> its height, static -> 0, hidden -> unchanged', () => {
    const { el, win } = bar(80, 'sticky')
    measureStickyHeight(el, '--lab-bar-live', win)
    expect(v()).toBe('80px')
    el.getBoundingClientRect = () => ({ height: 0 })
    measureStickyHeight(el, '--lab-bar-live', win)
    expect(v()).toBe('80px')
    el.style.position = 'static'; el.getBoundingClientRect = () => ({ height: 30 })
    measureStickyHeight(el, '--lab-bar-live', win)
    expect(v()).toBe('0px')
    expect(() => measureStickyHeight(null, '--lab-bar-live', win)).not.toThrow()
  })
  it('the importer (heading and section) and every control in the Review clear the measured bar', () => {
    const css = fs.readFileSync(path.join(process.cwd(), 'src', 'ui', 'theme', 'components.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).toMatch(/#lab-import, #lab-import-h \{ scroll-margin-top: calc\(var\(--lab-bar-live, 0px\) \+ var\(--sp-2\)\); \}/)
    expect(css).toMatch(/#lab-import :is\(input, select\) \{ scroll-margin-top: max\(calc\(var\(--header-live, var\(--header-h\)\) \+ 72px\), calc\(var\(--lab-bar-live, 0px\) \+ 6em\)\); \}/)
    expect(css).toMatch(/#view-panel-lab :is\(button, input, select, textarea, a, summary\) \{ scroll-margin-top: max\(calc\(var\(--header-live, var\(--header-h\)\) \+ 72px\), calc\(var\(--lab-bar-live, 0px\) \+ 3em\)\); \}/)
  })
})

// 2026-11-14 (blind tester): the header's evaluation chip cut "Sim Eval 3" to "Sim Eva…" on a phone (to nothing with
// larger text). Measured fixed in WebKit at 320/390/768/1024/1366 px, 100-200 % text; guard the rules.
describe('header evaluation chip keeps its name', () => {
  it('own row under the brand below 1024 px; at any width the name keeps ~12 characters and the header wraps instead', () => {
    const css = fs.readFileSync(path.join(process.cwd(), 'src', 'index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).toMatch(/@media \(max-width: 1023px\) \{\s*\.app__header \{ flex-wrap: wrap; row-gap: 0; \}\s*\.app__header > \.hist-chip \{ order: 3; flex: 1 1 100%; max-width: none;/)
    expect(css).toMatch(/\.app__header \{ flex-wrap: wrap; \}\s*\.app__header > \.hist-chip \.hist-chip__name \{ min-width: min\(12ch, 60vw\); \}/)
  })
})
