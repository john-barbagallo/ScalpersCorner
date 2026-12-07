import { execSync } from 'node:child_process'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { dirtyFiles } from './tools/bundle-freshness.js'
import { RELEASE } from './release.config.js'
import { verifyReporters } from './tools/release/reporters.js'

// Build-time git commit for the data-export envelope (appCommit). Falls back gracefully outside a checkout.
let appCommit = 'unknown'
try { appCommit = execSync('git rev-parse --short HEAD').toString().trim() } catch { /* not a git checkout */ }
// a build of code that is in no commit says so (V1.4 gate): tools/bundle-freshness.js then refuses it, whatever the tree
// looks like when the check runs (tracked changes, or untracked files where Vite reads its input).
try { if (appCommit !== 'unknown' && dirtyFiles(process.cwd()).length) appCommit += '-dirty' } catch { /* not a git checkout */ }
// Last commit that changed the playbook — the version stamp of the read-only Playbook view.
let playbookCommit = 'unknown'
try { playbookCommit = execSync('git log -1 --format=%h -- docs/registry/PLAYBOOK.md').toString().trim() || 'uncommitted' } catch { /* not a git checkout */ }

// Vite + React 19. Pure client-side for T1 — no backend, no proxies, no data feeds.
// SC-R1.6: a production-mode build takes every feature switch from release.config.js and ignores the shell. The VITE_* switches
// named below work only for the dev server, tests and other build modes (e.g. `vite build --mode emulator`).
export default defineConfig(({ command, mode }) => {
  const release = command === 'build' && mode === 'production'
  const on = (key, local) => JSON.stringify(release ? RELEASE[key] : local)
  return ({
  plugins: [react()],
  define: {
    __APP_COMMIT__: JSON.stringify(appCommit),
    __PLAYBOOK_COMMIT__: JSON.stringify(playbookCommit),
    // The playbook text is bundled only for the dev server / tests, or a build made with VITE_BUNDLE_PLAYBOOK=1.
    // A constant (not import.meta.env) so a default production build drops the import — and the text — entirely:
    // Firebase Hosting serves the JS bundle to anyone, signed in or not. See docs/cockpit2/PLAYBOOK_VIEW.md.
    __BUNDLE_PLAYBOOK__: on('bundlePlaybook', command === 'serve' || mode === 'test' || process.env.VITE_BUNDLE_PLAYBOOK === '1'),
    // Always false here: only the separate OWNER PREVIEW server (simulated broker + journal stubs, outside this repo)
    // sets it true, so its broker chip reads "SIMULATED BROKER … (DEMO)". A real build can never show that label.
    __SIMULATED_BROKER__: 'false',
    // NON-DESTRUCTIVE RELEASE SWITCH (review ruling 2026-10-26): the erase entry points ("Erase this device's Lab histories",
    // "Erase my trading data") are built only for the dev server / tests, or a build made with VITE_ENABLE_ERASE=1 — the
    // reset release (resetTradingData + its Hosting rewrite) and live deletion are on HOLD, and the backup-picker gate
    // (G-iOS) is open. The erase lock / resume screens stay (they only appear after a reset or an erase already happened).
    __ERASE_UI__: on('eraseUi', command === 'serve' || mode === 'test' || process.env.VITE_ENABLE_ERASE === '1'),
    // CLOUD HISTORY P1: the "Cloud copy" panel. Production: release.config.js. Elsewhere only with VITE_CLOUD_HISTORY=1.
    __CLOUD_HISTORY__: on('cloudHistory', process.env.VITE_CLOUD_HISTORY === '1'),
    // CLOUD HISTORY P2: automatic two-way sync, on top of the P1 panel. Elsewhere only with VITE_CLOUD_SYNC=1.
    __CLOUD_SYNC__: on('cloudSync', process.env.VITE_CLOUD_SYNC === '1'),
    // src/auth/signupConfig.js
    ...(release ? { 'import.meta.env.VITE_SIGNUP_ENABLED': JSON.stringify(String(RELEASE.signup)) } : {}),
  },
  test: {
    ...verifyReporters(),
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.js',
    // aborts the whole run when a real Firebase web config is visible to tests (src/test/prodGuard.js)
    globalSetup: './tools/test-guard.global.js',
    // Ceilings, not retries: the App-level tests render the whole cockpit (IndexedDB, timers) and take 1–3 s on an idle
    // machine; under load (several suites at once) some passed 5 s and failed on time alone. A passing test is
    // unaffected; a real failure still fails, just later.
    testTimeout: 20000,
  },
  })
})
