// Per-file fail-closed guard for the node (emulator) vitest configs — the jsdom setup (setup.js) does the same check.
import { assertNoProductionConfig } from './prodGuard.js'
assertNoProductionConfig({ ...import.meta.env, ...process.env }, 'test guard (file)')
