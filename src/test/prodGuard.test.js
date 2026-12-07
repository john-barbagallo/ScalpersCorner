// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { productionConfigProblem, assertNoProductionConfig, FIREBASE_ENV_KEYS } from './prodGuard.js'
import setupGlobal from '../../tools/test-guard.global.js'

describe('fail-closed test guard', () => {
  it('passes with no Firebase web config', () => {
    expect(productionConfigProblem({})).toBeNull()
    expect(productionConfigProblem({ VITE_FIREBASE_API_KEY: '  ', MODE: 'test' })).toBeNull()
    expect(productionConfigProblem(null)).toBeNull()
  })
  it('refuses every Firebase web config key, naming keys but never values', () => {
    for (const k of FIREBASE_ENV_KEYS) {
      const why = productionConfigProblem({ [k]: 'secret-looking-value-123' })
      expect(why).toContain(k)
      expect(why).not.toContain('secret-looking-value-123')
    }
    expect(() => assertNoProductionConfig({ VITE_FIREBASE_PROJECT_ID: 'your-project-id' }, 'x')).toThrow(/REFUSING TO RUN TESTS/)
  })
  it('the test run itself has no Firebase web config (this worktree is safe)', () => {
    expect(productionConfigProblem(import.meta.env)).toBeNull()
  })
  it('the global setup aborts when a config is in the process environment', () => {
    const before = process.env.VITE_FIREBASE_API_KEY
    process.env.VITE_FIREBASE_API_KEY = 'x'
    try { expect(() => setupGlobal()).toThrow(/REFUSING TO RUN TESTS/) } finally { if (before === undefined) delete process.env.VITE_FIREBASE_API_KEY; else process.env.VITE_FIREBASE_API_KEY = before }
    expect(() => setupGlobal()).not.toThrow()
  })
})

describe('the feed base URL', () => {
  it('is allowed blank or on a local emulator host only', () => {
    expect(productionConfigProblem({ VITE_FEED_BASE_URL: 'http://127.0.0.1:5001/demo/us-central1' })).toBeNull()
    expect(productionConfigProblem({ VITE_FEED_BASE_URL: 'http://localhost:5001' })).toBeNull()
    expect(productionConfigProblem({ VITE_FEED_BASE_URL: 'https://example-project.web.app/api' })).toMatch(/VITE_FEED_BASE_URL/)
    expect(productionConfigProblem({ VITE_FEED_BASE_URL: 'http://localhost.evil.example' })).toMatch(/VITE_FEED_BASE_URL/)
  })
})
