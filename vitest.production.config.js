// App and hook tests with the PRODUCTION feature switches (release.config.js): cloud history + sync on; erase, playbook and
// sign-up off. `npm test` runs with the opposite of all of them (audit SC-007). Suite list: tools/release/suites.mjs.
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { RELEASE } from './release.config.js'
import { verifyReporters } from './tools/release/reporters.js'

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_COMMIT__: JSON.stringify('production-config-test'), __PLAYBOOK_COMMIT__: JSON.stringify('test'), __SIMULATED_BROKER__: 'false',
    __BUNDLE_PLAYBOOK__: JSON.stringify(RELEASE.bundlePlaybook), __ERASE_UI__: JSON.stringify(RELEASE.eraseUi),
    __CLOUD_HISTORY__: JSON.stringify(RELEASE.cloudHistory), __CLOUD_SYNC__: JSON.stringify(RELEASE.cloudSync),
    'import.meta.env.VITE_SIGNUP_ENABLED': JSON.stringify(String(RELEASE.signup)),
  },
  test: {
    ...verifyReporters(),
    environment: 'jsdom', globals: true, setupFiles: './src/test/setup.js', globalSetup: './tools/test-guard.global.js',
    include: ['src/**/*.prodtest.jsx'], testTimeout: 20000,
  },
})
