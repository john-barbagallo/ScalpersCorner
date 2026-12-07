// Concept C navigation for App-level tests: five main views (Today · Check · Review · Journal · Insights), Journal and
// Insights sub-views, and the account menu's tools (My Playbook · Research Library · Market reads · Accounts & backup).
// By element id, so a test never matches the main "Journal" tab and the Journal's own "Journal" sub-tab by mistake.
import { fireEvent, within } from '@testing-library/react'

const MAIN = { Today: 'today', 'Session Check': 'check', Check: 'check', 'Trade Review Lab': 'lab', Review: 'lab', Journal: 'journal', Insights: 'insights' }

const click = (id) => {
  const el = document.getElementById(id)
  if (!el) throw new Error(`navigation: no #${id}`)
  fireEvent.click(el)
}
export const goView = (name) => click(`view-tab-${MAIN[name] || name}`)
// sub: entries (the Journal list) | csv (Trades from your CSV) | sync (Add CSV trades)
export const goJournal = (sub = 'entries') => { goView('journal'); click(`journal-tab-${sub}`) }
// sub: execution | discipline
export const goInsights = (sub = 'execution') => { goView('insights'); click(`insights-tab-${sub}`) }
export function goTool(name) {
  const btn = document.getElementById('app-menu-btn')
  if (!btn) throw new Error('navigation: no account menu')
  if (btn.getAttribute('aria-expanded') !== 'true') fireEvent.click(btn)
  const label = new RegExp(`^${String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)
  fireEvent.click(within(document.getElementById('app-menu')).getByRole('button', { name: label }))
}
// one entry point: a main view, or a tool from the account menu ('More' = the tools view itself)
export function go(name) {
  if (name === 'More') return goTool('My Playbook')
  if (MAIN[name]) return goView(name)
  return goTool(name)
}
