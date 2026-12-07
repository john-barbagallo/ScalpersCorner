// Trade Review Lab — small shared UI pieces.

import { useEffect, useId, useRef, useState } from 'react'
import { HELP, noteChip } from './copy.js'
import { Icon } from '../Icon.jsx'

// A text input that keeps what you type in its own state and hands it to the review only when you leave
// the field (blur) or press Enter. Typing therefore never recomputes the Lab. onDraft fires on every
// change so the Lab can mark the review as unsaved without re-deriving anything.
export function DraftInput({ value, onCommit, onDraft, ...rest }) {
  const ref = useRef(null)
  const [draft, setDraft] = useState(value ?? '')
  const committed = useRef(value ?? '')
  // a new value from outside (package loaded, idea re-created) replaces the draft unless you are typing
  useEffect(() => {
    committed.current = value ?? ''
    if (document.activeElement !== ref.current) setDraft(value ?? '')
  }, [value])
  const commit = () => {
    if (draft === committed.current) return
    committed.current = draft
    onCommit(draft)
  }
  return (
    <input
      ref={ref}
      {...rest}
      value={draft}
      onChange={(e) => { setDraft(e.target.value); if (onDraft) onDraft() }}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') commit() }}
    />
  )
}

const TIP_WIDTH = 280

// Contextual help as a "toggletip": a real button that opens on click, tap, Enter or Space and closes on
// Escape, a second press or a click elsewhere. Its text is placed in a polite live region when it opens,
// so screen readers read it out; a mouse pointer can also preview it on hover (never hover-only — touch
// pointers ignore hover). Text comes from copy.js HELP.
export function Help({ k, label }) {
  const id = useId()
  const btn = useRef(null)
  const box = useRef(null)
  const [open, setOpen] = useState(false)
  const [peek, setPeek] = useState(false)
  const [pos, setPos] = useState({ top: -9999, left: -9999 })
  const shown = open || peek

  useEffect(() => {
    if (!shown) return undefined
    const place = () => {
      const r = btn.current?.getBoundingClientRect()
      if (!r) return
      const left = Math.max(8, Math.min(r.left - 8, window.innerWidth - TIP_WIDTH - 8))
      setPos({ top: r.bottom + 6, left })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place) }
  }, [shown])

  useEffect(() => {
    if (!open) return undefined
    // a press outside the tip (button or its text) closes it; Escape closes it and returns focus only if the
    // focus was on the tip, never pulling it away from wherever you moved it
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false) }
    const esc = (e) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      if (document.activeElement === document.body || box.current?.contains(document.activeElement)) btn.current?.focus()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc) }
  }, [open])

  return (
    <span className="lab-tip" ref={box}>
      <button
        ref={btn}
        type="button"
        className="lab-tip__btn"
        aria-label={`What is ${label}?`}
        aria-expanded={open}
        aria-controls={id}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((o) => !o) }}
        onPointerEnter={(e) => { if (e.pointerType === 'mouse') setPeek(true) }}
        onPointerLeave={(e) => { if (e.pointerType === 'mouse') setPeek(false) }}
      >
        <Icon name="info" size={16} />
      </button>
      <span id={id} role="status" className={`lab-tip__pop ${shown ? 'lab-tip__pop--open' : ''}`} style={shown ? { top: pos.top, left: pos.left, width: TIP_WIDTH } : undefined}>
        {open ? <><b>{label}.</b> {HELP[k]}</> : peek ? <span aria-hidden="true"><b>{label}.</b> {HELP[k]}</span> : null}
      </span>
    </span>
  )
}

// Per-row notes as short chips; the full sentence is the chip's tooltip and accessible description.
export function NoteChips({ notes }) {
  if (!notes.length) return null
  return (
    <span className="lab-chips">
      {notes.map((n, i) => {
        const c = noteChip(n)
        return <span key={i} className="lab-chip" title={c.title}>{c.label}{c.label !== c.title ? <span className="lab-vh"> ({c.title})</span> : null}</span>
      })}
    </span>
  )
}
