// PREMIUM COCKPIT V1 (2026-11-20) — the three desks' panel layouts. PURE: no React, no storage of its own.
//
// A desk is one of the app's existing destinations given a deliberate layout: Today = Scalper desk (before and during
// the session), Review = Review desk, Insights › Dashboard = Performance desk. Each desk names its panels:
//   * CRITICAL panels (session state, the daily review, unresolved evidence, financial qualifications) are always shown,
//     in a fixed place, and are never offered for hiding;
//   * OPTIONAL panels can be shown / hidden and reordered by the trader; a hidden panel is not mounted at all;
//   * LOCKED optional panels can be reordered but never hidden (the Discipline guard: the voluntary pause lives there, and
//     a pause must never vanish or remount when it starts or ends — independent reviews 2026-11-20, both HIGH).
// The trader's choice is kept on THIS device only, under the signed-in identity's storage scope (one key per scope and
// desk) — never in Firestore, never shared across sign-ins. Anything unreadable or unknown falls back to the default.

export const LAYOUT_VERSION = 1

export const DESKS = Object.freeze({
  scalper: Object.freeze({
    title: 'Scalper desk',
    panels: Object.freeze([
      { id: 'check', label: 'Session Check', critical: true },
      { id: 'review', label: 'Daily trading review', critical: true },
      { id: 'upkeep', label: 'Data maintenance', critical: true },
      { id: 'recent', label: 'Recent trading days' },
      { id: 'guard', label: 'Discipline guard', locked: true },
      { id: 'tools', label: 'Journal & review' },
    ]),
  }),
  performance: Object.freeze({
    title: 'Performance desk',
    panels: Object.freeze([
      { id: 'month', label: 'Month calendar' },
      { id: 'hour', label: 'By hour of entry' },
      { id: 'dir', label: 'Long vs short' },
      { id: 'dist', label: 'Outcome distribution' },
      { id: 'give', label: 'Session giveback' },
      { id: 'act', label: 'Activity and runs' },
      { id: 'find', label: 'Latest session findings' },
      { id: 'disc', label: 'Commitments' },
    ]),
  }),
})

export const optionalPanels = (desk) => (DESKS[desk] ? DESKS[desk].panels.filter((p) => !p.critical) : [])
export const panelLabel = (desk, id) => { const p = DESKS[desk] && DESKS[desk].panels.find((x) => x.id === id); return p ? p.label : id }
export const isLocked = (desk, id) => Boolean(DESKS[desk] && DESKS[desk].panels.some((x) => x.id === id && x.locked))

// the default: every optional panel shown, in the registry's order
export const defaultPrefs = (desk) => ({ v: LAYOUT_VERSION, order: optionalPanels(desk).map((p) => p.id), hidden: [] })

// any stored value -> a valid prefs object: unknown / critical / duplicate ids dropped, missing optional ids appended in
// their default place (a panel added by a later release appears instead of vanishing)
export function sanitizePrefs(desk, raw) {
  const def = defaultPrefs(desk)
  if (!raw || typeof raw !== 'object' || raw.v !== LAYOUT_VERSION || !Array.isArray(raw.order)) return def
  const ok = new Set(def.order)
  const order = []
  for (const id of raw.order) if (typeof id === 'string' && ok.has(id) && !order.includes(id)) order.push(id)
  for (const id of def.order) if (!order.includes(id)) order.push(id)
  const hidden = Array.isArray(raw.hidden) ? [...new Set(raw.hidden.filter((id) => typeof id === 'string' && ok.has(id) && !isLocked(desk, id)))] : []
  return { v: LAYOUT_VERSION, order, hidden }
}

export const isDefault = (desk, prefs) => JSON.stringify(sanitizePrefs(desk, prefs)) === JSON.stringify(defaultPrefs(desk))
// the optional panels to render, in order (hidden ones left out)
export const visiblePanels = (desk, prefs) => { const p = sanitizePrefs(desk, prefs); return p.order.filter((id) => !p.hidden.includes(id)) }

export function setShown(desk, prefs, id, shown) {
  const p = sanitizePrefs(desk, prefs)
  if (!p.order.includes(id) || isLocked(desk, id)) return p
  const hidden = shown ? p.hidden.filter((x) => x !== id) : [...new Set([...p.hidden, id])]
  return { ...p, hidden }
}

// move one optional panel by one place (-1 up, +1 down); at an end it stays where it is
export function move(desk, prefs, id, by) {
  const p = sanitizePrefs(desk, prefs)
  const i = p.order.indexOf(id), j = i + by
  if (i < 0 || j < 0 || j >= p.order.length) return p
  const order = [...p.order]; [order[i], order[j]] = [order[j], order[i]]
  return { ...p, order }
}

// storage: one key per signed-in scope and desk. No scope (signed out / preview without an identity) = nothing kept.
export const prefsKey = (scope, desk) => (scope && DESKS[desk] ? `sc-desk-v${LAYOUT_VERSION}:${scope}:${desk}` : null)

export function readPrefs(storage, scope, desk) {
  const key = prefsKey(scope, desk)
  if (!key || !storage) return defaultPrefs(desk)
  try { const s = storage.getItem(key); return s ? sanitizePrefs(desk, JSON.parse(s)) : defaultPrefs(desk) } catch { return defaultPrefs(desk) }
}

// -> true when kept; false when this browser would not keep it (the layout still applies for this visit)
export function writePrefs(storage, scope, desk, prefs) {
  const key = prefsKey(scope, desk)
  if (!key || !storage) return false
  try {
    if (isDefault(desk, prefs)) storage.removeItem(key)
    else storage.setItem(key, JSON.stringify(sanitizePrefs(desk, prefs)))
    return true
  } catch { return false }
}
