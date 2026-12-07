// vitest globalSetup (every vitest config of this repo): runs ONCE before any test file is loaded and aborts the whole
// run when a real Firebase web config is visible to the tests (src/test/prodGuard.js). It reads exactly what Vite would
// give the test files — the .env files for the test mode plus VITE_* variables of the process environment.
import { loadEnv } from 'vite'
import { assertNoProductionConfig } from '../src/test/prodGuard.js'

export default function setup() {
  const fromFiles = loadEnv('test', process.cwd(), 'VITE_')
  assertNoProductionConfig({ ...fromFiles, ...process.env }, 'test guard (global)')
}
