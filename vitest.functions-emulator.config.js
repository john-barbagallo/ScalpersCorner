// The FUNCTIONS + HOSTING emulator HTTP suite (tools/reset-functions-emulator/run.cjs). Never part of `npm test`.
import { defineConfig } from 'vitest/config'
import { verifyReporters } from './tools/release/reporters.js'

export default defineConfig({
  // fail closed: never with a real Firebase web config in reach (src/test/prodGuard.js)
  test: { ...verifyReporters(), globalSetup: './tools/test-guard.global.js', setupFiles: ['./src/test/guard.setup.js'], environment: 'node', include: ['src/**/*.functions-http.js'], testTimeout: 120000, hookTimeout: 120000, fileParallelism: false },
})
