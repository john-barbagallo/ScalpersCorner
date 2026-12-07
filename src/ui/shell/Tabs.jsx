// Accessible tab strip (WAI-ARIA tabs, automatic activation) shared by the primary navigation and the More
// sub-navigation. Arrow keys move between tabs, Home / End jump to the ends; only the selected tab is in the
// tab order. Panels are rendered by the caller with TabPanel, which keeps every panel MOUNTED and only hides
// the inactive ones — typed work, open forms and Lab state survive switching views.

import { useRef } from 'react'
import { ViewBoundary } from '../AppBoundary.jsx'

export const tabId = (prefix, key) => `${prefix}-tab-${key}`
export const panelId = (prefix, key) => `${prefix}-panel-${key}`

export function Tabs({ tabs, value, onChange, idPrefix, label, className = '' }) {
  const refs = useRef({})
  const onKey = (e) => {
    const i = tabs.findIndex((t) => t.key === value)
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: tabs.length - 1 }[e.key]
    if (to == null) return
    e.preventDefault()
    const k = tabs[(to + tabs.length) % tabs.length].key
    onChange(k)
    refs.current[k]?.focus()
  }
  return (
    <div className={`tabs ${className}`} role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          role="tab"
          id={tabId(idPrefix, t.key)}
          ref={(el) => { refs.current[t.key] = el }}
          aria-selected={value === t.key}
          aria-controls={panelId(idPrefix, t.key)}
          tabIndex={value === t.key ? 0 : -1}
          className={`tabs__tab ${value === t.key ? 'tabs__tab--on' : ''}`}
          onClick={() => onChange(t.key)}
          onKeyDown={onKey}
        >
          {t.icon ? <span className="tabs__icon" aria-hidden="true">{t.icon}</span> : null}
          {t.short ? (
            <>
              <span className="tabs__long">{t.label}</span>
              <span className="tabs__short" aria-hidden="true">{t.short}</span>
            </>
          ) : <span>{t.label}</span>}
          {t.badge ? <><span className="tabs__badge" aria-hidden="true">{t.badge}</span><span className="lab-vh">, {t.badgeText || t.badge}</span></> : null}
        </button>
      ))}
    </div>
  )
}

// SC-R1.5: a view that fails while drawing says so in its place; the other views stay
const VIEW_NAMES = { today: 'Today', check: 'Session Check', lab: 'Review', journal: 'Journal', insights: 'Insights', more: 'Account & tools' }
export function TabPanel({ idPrefix, k, value, children, className = '' }) {
  return (
    <div role="tabpanel" id={panelId(idPrefix, k)} aria-labelledby={tabId(idPrefix, k)} hidden={value !== k} className={`tabpanel ${className}`}>
      {idPrefix === 'view' ? <ViewBoundary name={VIEW_NAMES[k] || k}>{children}</ViewBoundary> : children}
    </div>
  )
}
