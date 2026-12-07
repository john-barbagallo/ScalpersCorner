// V2.0 Dashboard — shared chart machinery (hand-rolled SVG, no library): a container measure, rem-aware padding (larger
// text keeps its axis room), nice axis ticks, a roving selection (one tab stop per chart; arrows move, Enter / Space open,
// Escape clears; pointer hover / tap select the same item), an on-chart tooltip, and the frame every chart sits in: title,
// scope line, the drawing, the SELECTION LINE (the selected item's exact values and its open action, always in the page,
// never only in a tooltip) and "As a table" (whose rows open the same records, for touch and keyboard).
import { useEffect, useRef, useState, useCallback } from 'react'
import { fmtSignedCents, fmtCents } from '../../session/declaration.js'
import { Icon } from '../Icon.jsx'

export const money = (c) => (c == null ? '—' : fmtSignedCents(c))
export const moneyAbs = (c) => (c == null ? '—' : fmtCents(Math.abs(c)))
export const tone = (c) => (c == null ? '' : c > 0 ? 'pos' : c < 0 ? 'neg' : 'zero')
export const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`)
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`
// an axis label: whole dollars, compact from $10,000
export const axisMoney = (c) => {
  const d = Math.abs(c) / 100
  const s = d >= 10000 ? `$${Number((d / 1000).toFixed(1))}k` : `$${d.toLocaleString('en-US', d % 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 })}` // never rounds away from the gridline it names
  return c < 0 ? `−${s}` : s
}

export function useMeasure(fallback = 640) {
  const ref = useRef(null)
  const [w, setW] = useState(fallback)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver((es) => { const x = Math.round(es[0].contentRect.width); if (x > 0) setW(x) })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

export function remPx() {
  try { return parseFloat(getComputedStyle(document.documentElement).fontSize) || 16 } catch { return 16 }
}
export const padFor = (rem) => ({ l: Math.round(rem * 3.5), r: Math.round(rem * 0.6), t: Math.round(rem * 0.7), b: Math.round(rem * 1.7) })

// "nice" tick values spanning [min, max] (cents), about `count` of them, always including 0
export function niceTicks(min, max, count = 4) {
  const lo = Math.min(0, min), hi = Math.max(0, max)
  const span = hi - lo || 10000
  const raw = span / Math.max(1, count)
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || 10 * mag
  const ticks = []
  const a = Math.floor(lo / step), b = Math.ceil(hi / step)
  for (let i = a; i <= Math.max(b, a + 1); i++) ticks.push(Math.round(i * step))
  return { ticks, lo: ticks[0], hi: ticks[ticks.length - 1], step }
}

export const scale = (d0, d1, r0, r1) => { const k = d1 === d0 ? 0 : (r1 - r0) / (d1 - d0); return (v) => r0 + (v - d0) * k }

export function useRoving(n, onOpen) {
  const [sel, setSel] = useState(null)
  useEffect(() => { if (sel != null && sel >= n) setSel(n ? n - 1 : null) }, [n, sel])
  const onKeyDown = useCallback((e) => {
    if (!n) return
    const cur = sel == null ? -1 : sel
    let next = null
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = Math.min(n - 1, cur + 1)
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = Math.max(0, cur < 0 ? n - 1 : cur - 1)
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = n - 1
    else if (e.key === 'Escape') { if (sel != null) { setSel(null); e.preventDefault() } return }
    else if ((e.key === 'Enter' || e.key === ' ') && sel != null) { e.preventDefault(); if (onOpen) onOpen(sel); return }
    else return
    e.preventDefault(); setSel(next)
  }, [n, sel, onOpen])
  // previous / next for touch and pointer users: a phone's bars are narrower than a finger
  const step = n > 1 ? (d) => setSel((s) => (s == null ? (d < 0 ? n - 1 : 0) : Math.max(0, Math.min(n - 1, s + d)))) : null
  return { sel, setSel, step, keyProps: { tabIndex: n ? 0 : undefined, onKeyDown } }
}

// a table cell that opens the record behind the row
export const openCell = (text, fn) => (fn ? <button type="button" className="ex-link" onClick={fn}>{text}</button> : text)

// the on-chart tooltip: decoration for sighted pointer / keyboard use; the selection line below is the accessible copy
export function Tip({ x, y, w, children }) {
  const side = x > w / 2 ? { right: `${Math.max(0, w - x + 8)}px` } : { left: `${x + 8}px` }
  return <div className="db-tip" aria-hidden="true" style={{ ...side, top: `${Math.max(0, y - 8)}px` }}>{children}</div>
}

export function ChartFrame({ id, title, icon = null, sub = null, stamp = null, selection = null, step = null, hint = 'Arrow keys move between items, Enter opens, Escape clears; or use As a table below.', table = null, children, className = '', testid = null }) {
  const [open, setOpen] = useState(false)
  const [quiet, setQuiet] = useState(false) // a moving mouse crosses many items: only keys and taps are announced
  return (
    <section className={`db-chart ${className}`} aria-labelledby={`${id}-h`} data-testid={testid || id}>
      <div className="db-chart__head">
        {icon ? <span className="db-chart__icon" aria-hidden="true"><Icon name={icon} size={16} /></span> : null}
        <h3 id={`${id}-h`} className="db-chart__t" tabIndex={-1}>{title}</h3>
        {stamp ? <span className="db-chart__stamp">{stamp}</span> : null}
      </div>
      {sub ? <p className="db-chart__sub">{sub}</p> : null}
      <div className="db-chart__body" onPointerMove={(e) => { if (e.pointerType === 'mouse' && !quiet) setQuiet(true) }} onPointerDown={() => setQuiet(false)} onKeyDown={() => setQuiet(false)}>{children}</div>
      <p id={`${id}-hint`} className="sr-only">{hint}</p>
      <div className="db-selrow">
      {step ? (
        <span className="db-step">
          <button type="button" className="db-navbtn" aria-label={`Previous item in ${title}`} onClick={() => { setQuiet(false); step(-1) }}>‹</button>
          <button type="button" className="db-navbtn" aria-label={`Next item in ${title}`} onClick={() => { setQuiet(false); step(1) }}>›</button>
        </span>
      ) : null}
      <p className="db-sel" data-testid={`${id}-sel`} aria-live={quiet ? 'off' : 'polite'}>
        {selection && selection.text ? <>
          <span className="db-sel__t">{selection.text}</span>
          {selection.action ? <> <button type="button" className="ex-link db-sel__open" onClick={selection.action.onClick}>{selection.action.label}</button></> : null}
        </> : <span className="db-sel__none">Select a point or bar for its exact values.</span>}
      </p>
      </div>
      {table ? (
        <details className="db-table" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary>As a table</summary>
          {open ? (
            <div className="db-table__scroll" tabIndex={0} role="region" aria-label={`${title} as a table`}>
              <table className="db-tbl">
                <caption className="sr-only">{table.caption || title}</caption>
                <thead><tr>{table.head.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead>
                <tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => (j === 0 ? <th key={j} scope="row">{c}</th> : <td key={j}>{c}</td>))}</tr>)}</tbody>
              </table>
            </div>
          ) : null}
        </details>
      ) : null}
    </section>
  )
}

// Did the pointer really move? Compared by position, because WebKit reports no movementX / movementY on pointer events, and a
// chart scrolled under a resting pointer fires move events at the same coordinates.
let lastAt = null, pointerMoved = false
if (typeof window !== 'undefined') window.addEventListener('pointermove', (e) => { pointerMoved = !lastAt || lastAt.x !== e.clientX || lastAt.y !== e.clientY; lastAt = { x: e.clientX, y: e.clientY } }, { capture: true, passive: true })
if (typeof window !== 'undefined') window.addEventListener('pointerdown', (e) => { lastAt = { x: e.clientX, y: e.clientY } }, { capture: true, passive: true })

// the invisible hit area of one item; the group owns the keyboard. Selection follows a MOVING mouse or a tap / click only:
// a chart scrolled under a resting pointer (browsers fire enter events for that) or a finger scrolling past it must not
// replace the selection, or Enter would open a different day from the one written out (browser QA, WebKit).
export function Hit({ x, y, w, h, onSelect }) {
  const move = (e) => { if (e.pointerType === 'mouse' && pointerMoved) onSelect() }
  return <rect x={x} y={y} width={Math.max(1, w)} height={Math.max(1, h)} className="db-hit" onPointerMove={move} onClick={onSelect} />
}
