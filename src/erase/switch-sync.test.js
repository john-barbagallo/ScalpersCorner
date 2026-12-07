// The Shadow Ledger switch exists twice (server functions/reset-core.js, client src/erase/catalog.js). They must never
// disagree (security N1 / financial MEDIUM-1); the server also refuses a mismatch at run time (409 targets-mismatch).
import { describe, it, expect } from 'vitest'
import core from '../../functions/reset-core.js'
import { SHADOW_LEDGER_RESET_ADOPTED, targetedStores } from './catalog.js'
import { cloudTargets, sameTargets } from './run.js'

describe('Shadow Ledger switch: server and client agree', () => {
  it('the two constants are equal', () => {
    expect(SHADOW_LEDGER_RESET_ADOPTED).toBe(core.SHADOW_LEDGER_RESET_ADOPTED)
  })
  it('the client targets the same cloud stores the server deletes', () => {
    expect(sameTargets(cloudTargets(targetedStores('all')), core.TARGET_STORES)).toBe(true)
    expect(core.sameTargets(cloudTargets(targetedStores('all')), core.TARGET_STORES)).toBe(true)
  })
  it('sameTargets: order-insensitive; missing, duplicated or extra stores never match', () => {
    for (const f of [sameTargets, (a, b) => core.sameTargets(a, b)]) {
      expect(f(['journal', 'fills'], ['fills', 'journal'])).toBe(true)
      expect(f(null, ['fills'])).toBe(false)
      expect(f(['fills', 'fills'], ['fills'])).toBe(false)
      expect(f(['fills', 'journal', 'shadow'], ['fills', 'journal'])).toBe(false)
    }
  })
})
