// Concept C theme preference: DARK by default (owner decision 2026-11-01), LIGHT on request. Kept on this device only
// (a display preference, never trading data). Applied as <html data-theme="light"> before the first render.
export const THEME_KEY = 'tc-theme'
export const THEMES = Object.freeze(['dark', 'light'])

export function readTheme(storage = typeof window !== 'undefined' ? window.localStorage : null) {
  try { const v = storage && storage.getItem(THEME_KEY); return v === 'light' ? 'light' : 'dark' } catch { return 'dark' }
}
export function applyTheme(theme, doc = typeof document !== 'undefined' ? document : null) {
  if (!doc) return
  if (theme === 'light') doc.documentElement.dataset.theme = 'light'
  else delete doc.documentElement.dataset.theme
}
export function saveTheme(theme, storage = typeof window !== 'undefined' ? window.localStorage : null) {
  const t = theme === 'light' ? 'light' : 'dark'
  try { if (storage) { if (t === 'dark') storage.removeItem(THEME_KEY); else storage.setItem(THEME_KEY, t) } } catch { /* storage blocked: the choice lasts this visit */ }
  applyTheme(t)
  return t
}
