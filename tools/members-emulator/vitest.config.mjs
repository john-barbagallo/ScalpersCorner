// The members Function HTTP suite (tools/members-emulator/run.cjs http). Never part of `npm test` (its file name matches
// no default test pattern) nor of the reset suite (vitest.functions-emulator.config.js reads src/** only).
import { defineConfig } from 'vitest/config'
import { verifyReporters } from '../release/reporters.js'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
export default defineConfig({
  root,
  // fail closed: never with a real Firebase web config in reach (src/test/prodGuard.js)
  test: { ...verifyReporters(), globalSetup: './tools/test-guard.global.js', setupFiles: ['./src/test/guard.setup.js'], environment: 'node', include: ['tools/members-emulator/*.members-http.js'], testTimeout: 120000, hookTimeout: 120000, fileParallelism: false },
})
