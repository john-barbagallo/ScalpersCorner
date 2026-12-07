// SC-R1.6 (audit SC-008): the reset function is on HOLD — a plain functions deploy from this source cannot publish it.
import { describe, it, expect, beforeAll } from 'vitest'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
let index
beforeAll(() => { process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-holds'; index = require('./index.js') })

describe('release holds', () => {
  it('the deployable functions are exactly the four that are recorded live; the reset is not one of them', () => {
    const deployable = Object.keys(index).filter((k) => index[k] && index[k].__endpoint)
    expect(deployable.sort()).toEqual(['accountFills', 'accountSnapshot', 'members', 'vix'])
  })
  it('frozen in code: no environment variable lifts it', () => {
    const holds = require('./release-holds.js')
    expect(holds.RESET_HELD).toBe(true)
    expect(Object.isFrozen(holds)).toBe(true)
  })
  it('the handler and its options are still there for the emulator suites', () => {
    expect(typeof index._handleReset).toBe('function')
    expect(index._resetOptions().secrets).toEqual(['COCKPIT_UID'])
  })
})
