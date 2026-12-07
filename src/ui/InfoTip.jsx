// InfoTip — a real, lightweight tooltip/popover (no dependency). Shows on BOTH hover
// and click of a small ⓘ button; click toggles a persistent popover that's dismissable
// (click-outside / Esc). Positioned with position:fixed off the icon's bounding rect and
// clamped to the viewport, so it can't be clipped by a panel's overflow or cut off at an
// edge. Replaces the old native title="" hints that didn't render usefully.

import { useEffect, useId, useRef, useState } from 'react'
import { Icon } from './Icon.jsx'

const POP_WIDTH = 264

export function InfoTip({ text, label }) {
  const [open, setOpen] = useState(false) // click-locked
  const [hover, setHover] = useState(false) // transient hover
  const [pos, setPos] = useState({ top: -9999, left: -9999 })
  const popId = useId()
  const btnRef = useRef(null)

  const show = open || hover

  // Position the popover below the icon, clamped inside the viewport.
  useEffect(() => {
    if (!show) return
    const place = () => {
      const el = btnRef.current
      if (!el) return
      const r = el.getBoundingClientRect()
      let left = r.left
      const maxLeft = window.innerWidth - POP_WIDTH - 8
      if (left > maxLeft) left = Math.max(8, maxLeft)
      if (left < 8) left = 8
      setPos({ top: r.bottom + 6, left })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [show])

  // Close on outside click (when click-locked) or Esc. Esc dismisses EVERY way the tip is showing — click-lock,
  // hover and keyboard focus — so a keyboard user can always get rid of it (WCAG 1.4.13).
  useEffect(() => {
    if (!show) return
    const onDown = (e) => {
      if (open && btnRef.current && !btnRef.current.contains(e.target)) setOpen(false)
    }
    const onKey = (e) => {
      if (e.key === 'Escape') { setOpen(false); setHover(false) }
    }
    // pointerdown as well (2026-11-13 mobile review): iOS Safari often sends no mouse event for a tap on plain text
    document.addEventListener('mousedown', onDown)
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [show, open])

  return (
    <span className="infotip">
      <button
        type="button"
        ref={btnRef}
        className="infotip__btn"
        aria-label={label ? `Info: ${label}` : 'More info'}
        aria-expanded={open}
        aria-describedby={show ? popId : undefined}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          // a second tap closes it even though the tap also focused the button (focus would keep it shown)
          setOpen((o) => { if (o) setHover(false); return !o })
        }}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onFocus={() => setHover(true)}
        onBlur={() => setHover(false)}
      >
        <Icon name="info" size={16} />
      </button>
      {show ? (
        <span
          className="infotip__pop"
          id={popId}
          role="tooltip"
          style={{ top: `${pos.top}px`, left: `${pos.left}px`, width: `${POP_WIDTH}px` }}
          onMouseEnter={() => setHover(true)}
          onMouseLeave={() => setHover(false)}
        >
          {label ? <b className="infotip__title">{label}</b> : null}
          <span className="infotip__body">{text}</span>
        </span>
      ) : null}
    </span>
  )
}

export default InfoTip
