// SC-R1.5 (audit SC-005): a render error or a failed chunk never leaves a blank page, and recovery never touches stored records.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { lazy, Suspense } from 'react'
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react'
import AppBoundary, { ViewBoundary, ScopedBoundary } from './AppBoundary.jsx'
import SafePanel from './SafePanel.jsx'
import { recordError, readErrors, clearErrors, errorReport, installErrorListeners, isChunkError } from '../diag/errorLog.js'

const SECRET = 'account Synthetic-Acct-778899 someone@example.test lost $1,234.50 lot A::111|222'
const Boom = () => { throw new TypeError(SECRET) }
const storageNow = () => JSON.stringify({ ...window.localStorage })
beforeEach(() => { window.localStorage.clear(); window.sessionStorage.clear(); clearErrors(); vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('the root boundary', () => {
  it('replaces the blank page: what happened, what is safe, Reload, details; stored records untouched', () => {
    window.localStorage.setItem('tc-day-notes-u-x', 'kept')
    const before = storageNow(), reload = vi.fn()
    render(<AppBoundary reload={reload}><Boom /></AppBoundary>)
    const el = screen.getByRole('alert')
    expect(el.textContent).toMatch(/could not be shown/)
    expect(el.textContent).toMatch(/Nothing saved was changed or deleted/)
    expect(el.textContent).toMatch(/Do not clear this browser’s site data/)
    expect(el.textContent).not.toContain('778899')
    fireEvent.click(screen.getByRole('button', { name: 'Reload the app' }))
    expect(reload).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: /erase|reset|clear/i })).toBe(null)
    expect(storageNow()).toBe(before)
  })
  it('children render normally otherwise', () => {
    render(<AppBoundary><p>fine</p></AppBoundary>)
    expect(screen.getByText('fine')).toBeTruthy()
  })
})

describe('one view fails, the others stay', () => {
  it('shows the failure in its place and Try again re-renders it once the cause is gone', () => {
    let bad = true
    const Flaky = () => { if (bad) throw new Error('x'); return <p>back</p> }
    render(<><ViewBoundary name="Today"><Flaky /></ViewBoundary><p>other view</p></>)
    expect(screen.getByText('other view')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toMatch(/Today could not be shown/)
    bad = false
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByText('back')).toBeTruthy()
  })
  it('ScopedBoundary (a background host) fails alone, and says a reload is needed', () => {
    render(<><ScopedBoundary name="Cloud sync"><Boom /></ScopedBoundary><p>the app</p></>)
    expect(screen.getByText('the app')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toMatch(/Cloud sync is not running.*Reload/)
  })
})

describe('a chunk that cannot be loaded (an old tab after a release)', () => {
  it('is named as a likely new version, not as a fault in the trader\'s data', async () => {
    const Missing = lazy(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module: https://x/assets/CloudSyncHost-abc.js')))
    render(<ViewBoundary name="Cloud copy"><Suspense fallback={null}><Missing /></Suspense></ViewBoundary>)
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(screen.getByRole('alert').textContent).toMatch(/new version may have been released/)
  })
  it('isChunkError knows the browsers\' wordings, and nothing else', () => {
    for (const m of ['Failed to fetch dynamically imported module: x', 'error loading dynamically imported module: x', 'Importing a module script failed.', 'Unable to preload CSS for /assets/x.css']) expect(isChunkError(new Error(m)), m).toBe(true)
    for (const e of [null, undefined, 'x', new Error('cannot read properties of undefined')]) expect(isChunkError(e)).toBe(false)
  })
})

describe('the error list: codes and code positions only', () => {
  it('holds the kind, the place and code frames — never the message (it can carry trade data)', () => {
    render(<ViewBoundary name="Review"><Boom /></ViewBoundary>)
    const [e] = readErrors()
    expect(e).toMatchObject({ kind: 'TypeError', where: 'Review' })
    const text = errorReport()
    for (const s of ['778899', 'someone@', '1,234', '111|222', 'Synthetic']) expect(text).not.toContain(s)
  })
  it('a message or address repeated inside the stack is dropped, line by line', () => {
    const e = new Error(SECRET)
    e.stack = `Error: ${SECRET}\n${SECRET}\n    at fn (https://app.example.com/assets/index-abc.js?u=someone@example.test:1:20)\n    at https://app.example.com/assets/index-abc.js:2:30\n    at evil 778899 (data:text/plain,778899)`
    recordError(e, 'x')
    expect(readErrors()[0].frames).toEqual(['fn index-abc.js:1:20', 'index-abc.js:2:30'])
    expect(errorReport()).not.toMatch(/778899|someone/)
  })
  it('a hostile error name or place is reduced to a plain word', () => {
    const e = new Error('m'); e.name = SECRET
    recordError(e, SECRET)
    expect(errorReport()).not.toMatch(/778899|someone/)
  })
  it('keeps the newest 20 and survives a reload of the tab (session only, nothing in localStorage)', () => {
    for (let i = 0; i < 30; i++) recordError(new Error('m'), 'p')
    expect(readErrors()).toHaveLength(20)
    expect(window.localStorage.length).toBe(0)
    expect(window.sessionStorage.length).toBe(1)
  })
  it('blocked storage never throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    expect(() => recordError(new Error('m'), 'p')).not.toThrow()
    expect(readErrors()).toHaveLength(1)
  })
  it('SafePanel failures and uncaught errors / rejections are listed too', () => {
    const off = installErrorListeners(window)
    render(<SafePanel name="Patterns"><Boom /></SafePanel>)
    window.dispatchEvent(Object.assign(new Event('error'), { error: new RangeError(SECRET) }))
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new SyntaxError(SECRET) }))
    off()
    const seen = readErrors().map((e) => [e.where, e.kind])
    expect(seen).toContainEqual(['Patterns', 'TypeError'])
    expect(seen).toContainEqual(['uncaught', 'RangeError'])
    expect(seen).toContainEqual(['promise', 'SyntaxError'])
    expect(errorReport()).not.toContain('778899')
  })
})
