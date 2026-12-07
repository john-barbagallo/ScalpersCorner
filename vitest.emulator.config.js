// Firestore EMULATOR tests for the erase feature (src/**/*.emulator.js). Never part of `npm test`: they need a running
// emulator on a demo- project (see docs/cockpit2/ERASE_ALL_TRADING_DATA_DESIGN.md section 9). No production contact.
import { defineConfig } from 'vitest/config'
import { verifyReporters } from './tools/release/reporters.js'

export default defineConfig({
  // fail closed: never with a real Firebase web config in reach (src/test/prodGuard.js)
  test: { ...verifyReporters(), globalSetup: './tools/test-guard.global.js', setupFiles: ['./src/test/guard.setup.js'], environment: 'node', include: ['src/**/*.emulator.js'], testTimeout: 60000, hookTimeout: 60000, fileParallelism: false },
})
