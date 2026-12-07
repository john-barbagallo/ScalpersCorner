// PREMIUM COCKPIT V1 (2026-11-20) — the desk building blocks: the layout hook, the desk header, the session band, the
// panel heading and the "Customize layout" control. Presentation only: nothing here reads or writes trading records.
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Icon } from '../Icon.jsx'
import { readPrefs, writePrefs, setShown, move, defaultPrefs, isDefault, visiblePanels, panelLabel, isLocked } from './deskLayout.js'
import { fmtEtClock } from '../../engine/gates.js'

const local = () => { try { return window.localStorage } catch { return null } }

// a media query followed live (a rotated phone or a resized window changes the layout, never the content)
const mq = (q) => { try { return window.matchMedia(q) } catch { return null } }
export function useMedia(query) {
  const [on, setOn] = useState(() => { const m = mq(query); return Boolean(m && m.matches) })
  useEffect(() => {
    const m = mq(query)
    if (!m) return undefined
    const f = () => setOn(m.matches)
    f()
    if (m.addEventListener) m.addEventListener('change', f); else if (m.addListener) m.addListener(f)
    return () => { if (m.removeEventListener) m.removeEventListener('change', f); else if (m.removeListener) m.removeListener(f) }
  }, [query])
  return on
}
export const PHONE = '(max-width: 599px)'

// the trader's layout for one desk, kept on this device under the signed-in scope (deskLayout.js)
export function useDeskLayout(scope, desk, storage = undefined) {
  const store = storage === undefined ? local() : storage
  const [state, setState] = useState(() => ({ scope, prefs: readPrefs(store, scope, desk) }))
  // another sign-in on the same page: read that identity's layout, never carry the previous one over
  const prefs = state.scope === scope ? state.prefs : readPrefs(store, scope, desk)
  if (state.scope !== scope) setState({ scope, prefs })
  const [kept, setKept] = useState(true)
  const apply = useCallback((next) => { setState({ scope, prefs: next }); setKept(writePrefs(store, scope, desk, next)) }, [store, scope, desk])
  return {
    prefs,
    visible: visiblePanels(desk, prefs),
    persistent: Boolean(scope && store) && kept,
    setShown: (id, shown) => apply(setShown(desk, prefs, id, shown)),
    move: (id, by) => apply(move(desk, prefs, id, by)),
    reset: () => apply(defaultPrefs(desk)),
    isDefault: isDefault(desk, prefs),
  }
}

// a panel's heading: a meaningful icon, the title in sentence case, optional meta at the end of the line
export function PanelHead({ icon, id, title, meta = null, level = 2, focusable = false }) {
  const H = `h${level}`
  return (
    <div className="pnl-h">
      {icon ? <span className="pnl-h__icon" aria-hidden="true"><Icon name={icon} size={18} /></span> : null}
      <H id={id} className="pnl-h__t" tabIndex={focusable ? -1 : undefined}>{title}</H>
      {meta ? <span className="pnl-h__meta">{meta}</span> : null}
    </div>
  )
}

// WHERE "NOW" SITS AGAINST TODAY'S TRADING WINDOW, from the window gate alone (engine/gates.js: opensAt / closesAt are ET
// minutes, the market calendar decides whether there is a window today). The axis runs 06:00–18:00 ET; nothing here is a
// market price, a feed or a forecast.
const AX0 = 360, AX1 = 1080
const pctOf = (m) => `${Math.max(0, Math.min(100, ((m - AX0) / (AX1 - AX0)) * 100)).toFixed(2)}%`
const short = (m) => fmtEtClock(m).replace(' ET', '')
const near = (a, b) => Math.abs(a - b) / (AX1 - AX0) < 0.12
export function SessionBand({ gate, nowMin, headline, countdown = null }) {
  const has = gate && (gate.status === 'open' || gate.status === 'before' || gate.status === 'after') && Number.isFinite(gate.opensAt) && Number.isFinite(gate.closesAt)
  const inAxis = Number.isFinite(nowMin) && nowMin >= AX0 && nowMin <= AX1
  const state = gate ? gate.status : 'unavailable'
  const outside = has && Number.isFinite(nowMin) && !inAxis ? ` Now is outside ${short(AX0)}–${fmtEtClock(AX1)}.` : ''
  const desc = has ? `Trading window ${fmtEtClock(gate.opensAt)} to ${fmtEtClock(gate.closesAt)}. ${headline}${countdown ? `, ${countdown}` : ''}.${outside}` : `${headline}. No trading window today.`
  return (
    <div className={`sband sband--${state}`} data-testid="session-band">
      <div className="sband__track" role="img" aria-label={desc}>
        {has ? <span className="sband__win" style={{ left: pctOf(gate.opensAt), width: `calc(${pctOf(gate.closesAt)} - ${pctOf(gate.opensAt)})` }} /> : null}
        {inAxis ? <span className="sband__now" style={{ left: pctOf(nowMin) }} /> : null}
      </div>
      {/* one 12-hour format; an end label gives way to a window tick near it (review L8); on a phone a plain caption */}
      <div className="sband__scale" aria-hidden="true">
        <span className={has && near(AX0, gate.opensAt) ? 'sband__end--off' : undefined}>{short(AX0)}</span>
        {has ? <><span className="sband__tick" style={{ left: pctOf(gate.opensAt) }}>{short(gate.opensAt)}</span><span className="sband__tick" style={{ left: pctOf(gate.closesAt) }}>{short(gate.closesAt)}</span></> : null}
        <span className={has && near(AX1, gate.closesAt) ? 'sband__end--off' : undefined}>{fmtEtClock(AX1)}</span>
      </div>
      <p className="sband__caption" aria-hidden="true">{has ? `Window ${short(gate.opensAt)}–${fmtEtClock(gate.closesAt)}` : 'No trading window today'}{outside ? ' · now outside the scale' : ''}</p>
    </div>
  )
}

// the top of a desk: what it is for, what needs the trader now (flags), the session band, its context and the layout
// control. Final polish (2026-11-20): on a phone the explanatory line (and any non-warning note) sits behind one "About
// this desk" disclosure, so the state and the first action come sooner; on a wider screen everything stays in view.
export function DeskHeader({ icon, title, sub, children = null, band = null, customize = null, headingId, flags = null, note = null, advisory = null }) {
  const phone = useMedia(PHONE)
  const about = sub || note
  return (
    <header className="desk-head" aria-labelledby={headingId}>
      <div className="desk-head__row">
        <span className="desk-head__icon" aria-hidden="true"><Icon name={icon} size={22} /></span>
        <div className="desk-head__titles">
          <h2 id={headingId} className="desk-head__t">{title}</h2>
          {sub && !phone ? <p className="desk-head__sub">{sub}</p> : null}
          {/* the advisory line stays in view on a phone (the longer explanation is behind About this desk) */}
          {advisory && phone ? <p className="desk-head__adv">Advisory only</p> : null}
        </div>
        {customize ? <div className="desk-head__tools">{customize}</div> : null}
      </div>
      {flags}
      {band}
      {children ? <div className="desk-head__ctx">{children}</div> : null}
      {note && !phone ? <p className="desk-head__note">{note}</p> : null}
      {about && phone ? (
        <details className="desk-head__about" data-testid="desk-about">
          <summary>About this desk</summary>
          {sub ? <p className="desk-head__sub">{sub}</p> : null}
          {note ? <p className="desk-head__note">{note}</p> : null}
        </details>
      ) : null}
    </header>
  )
}

// what needs the trader now, said once at the top of a desk: each flag a short sentence and, where one exists, the way to
// it. Flags never decide anything: a pause is the trader's own (never a broker lock), evidence waits for their answer.
export function DeskFlags({ items }) {
  const list = (items || []).filter(Boolean)
  if (!list.length) return null
  return (
    <ul className="desk-flags" aria-label="Needs your attention" data-testid="desk-flags">
      {list.map((f) => (
        <li key={f.key} className={`desk-flag desk-flag--${f.kind || 'info'}`} data-testid={`desk-flag-${f.key}`}>
          <span className="desk-flag__icon" aria-hidden="true"><Icon name={f.icon || 'review'} size={16} /></span>
          <span className="desk-flag__t">{f.text}</span>
          {f.action ? <button type="button" className="desk-flag__go" aria-label={f.action.name || undefined} onClick={f.action.onClick}>{f.action.label}</button> : null}
        </li>
      ))}
    </ul>
  )
}

// "Customize layout": the OPTIONAL panels only — show / hide with a checkbox, move with buttons (keyboard and touch alike,
// no drag library), restore the default. Critical panels are named as always shown, never offered.
export function DeskCustomize({ desk, layout, label = 'Customize layout', fixedNote }) {
  const id = useId()
  const [msg, setMsg] = useState('')
  const btns = useRef({})
  const box = useRef(null)
  const order = layout.prefs.order
  // a repeated message is still announced: the text always changes (a counter the reader never hears)
  const n = useRef(0)
  const say = (t) => { n.current += 1; setMsg(`${t}${n.current % 2 ? '' : '​'}`) }
  const close = (focusSummary) => { const d = box.current; if (d && d.open) { d.open = false; if (focusSummary) d.querySelector('summary')?.focus() } }
  const popover = () => { try { return window.matchMedia('(min-width: 600px)').matches } catch { return false } }
  const mv = (pid, by) => {
    const at = order.indexOf(pid) + by
    layout.move(pid, by)
    say(`${panelLabel(desk, pid)} moved ${by < 0 ? 'up' : 'down'}, now ${at + 1} of ${order.length}.`)
    // the pressed button may become disabled at an end: keep focus on this row's other button then
    setTimeout(() => { const own = btns.current[`${pid}${by}`]; const other = btns.current[`${pid}${-by}`]; (own && !own.disabled ? own : other)?.focus() }, 0)
  }
  return (
    // Escape closes it (focus back on its summary); as a popover (600px and wider) it closes when focus leaves it, so it
    // never covers the control that has focus (WCAG 2.4.11)
    <details className="desk-cust" ref={box} data-testid={`desk-customize-${desk}`}
      onKeyDown={(e) => { if (e.key === 'Escape' && box.current && box.current.open) { e.preventDefault(); close(true) } }}
      onBlur={(e) => { if (popover() && e.relatedTarget && box.current && !box.current.contains(e.relatedTarget)) close(false) }}>
      <summary className="desk-cust__sum"><Icon name="tools" size={16} /><span>{label}</span></summary>
      <div className="desk-cust__body" role="group" aria-labelledby={`${id}-h`}>
        <p id={`${id}-h`} className="desk-cust__h">Optional panels</p>
        <ol className="desk-cust__list">
          {order.map((pid, i) => {
            const shown = !layout.prefs.hidden.includes(pid)
            const name = panelLabel(desk, pid)
            const locked = isLocked(desk, pid)
            return (
              <li key={pid} className="desk-cust__row">
                {locked
                  ? <span className="desk-cust__show desk-cust__show--locked"><input type="checkbox" checked disabled aria-describedby={`${id}-${pid}-why`} aria-label={`Show ${name}`} /> {name} <span id={`${id}-${pid}-why`} className="desk-cust__lock">always shown</span></span>
                  : <label className="desk-cust__show"><input type="checkbox" checked={shown} onChange={(e) => { layout.setShown(pid, e.target.checked); say(`${name} ${e.target.checked ? 'shown' : 'hidden'}.`) }} /> {name}</label>}
                <span className="desk-cust__mv">
                  <button type="button" className="btn-quiet desk-cust__btn" ref={(el) => { btns.current[`${pid}-1`] = el }} disabled={i === 0} onClick={() => mv(pid, -1)} aria-label={`Move ${name} up`}>Up</button>
                  <button type="button" className="btn-quiet desk-cust__btn" ref={(el) => { btns.current[`${pid}1`] = el }} disabled={i === order.length - 1} onClick={() => mv(pid, 1)} aria-label={`Move ${name} down`}>Down</button>
                </span>
              </li>
            )
          })}
        </ol>
        <p className="desk-cust__fixed">{fixedNote}</p>
        <p className="desk-cust__foot">
          <button type="button" className="lab-btn" disabled={layout.isDefault} onClick={() => { layout.reset(); say('Default layout restored.'); setTimeout(() => box.current?.querySelector('input[type=checkbox]:not(:disabled)')?.focus(), 0) }}>Restore default layout</button>
          <span className="desk-cust__where">{layout.persistent ? 'Kept on this device for this sign-in.' : 'Not kept after you leave: this browser is not storing it.'}</span>
        </p>
        <p className="lab-vh" role="status" aria-live="polite">{msg}</p>
      </div>
    </details>
  )
}
