import { assertNoProductionConfig } from './prodGuard.js'
// fail closed before any app module can initialise Firebase (prodGuard.js; the global setup already checked once)
assertNoProductionConfig(import.meta.env, 'test guard (file)')
import '@testing-library/jest-dom'
import { configure } from '@testing-library/react'

// waitFor / findBy* ceiling (default 1 s). Same reason as testTimeout in vite.config.js: under load an import or a
// render can take longer than 1 s. Assertions are unchanged; only the time allowed before giving up grows.
configure({ asyncUtilTimeout: 4000 })

// V1.3: Session Check entries are kept on the device (session/entryStore.js). Each test starts like a first visit: no
// entries carried over from another test's render (a test that reloads keeps them within itself).
import { beforeEach } from 'vitest'
beforeEach(() => {
  try { for (const k of Object.keys(window.localStorage)) if (k.startsWith('tc-session-') || k.startsWith('tc-flat-checks-') || k.startsWith('tc-flat-other-')) window.localStorage.removeItem(k) } catch { /* no storage */ }
  try { window.sessionStorage.clear() } catch { /* no storage */ } // V1.5: the last view per tab never leaks between tests
})
