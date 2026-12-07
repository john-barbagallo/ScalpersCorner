// review ruling 6 (2026-10-23): fault injection is TEST-ONLY. No production Functions module may read a fault header or
// a fault env switch; faults reach the reset handler only as a function argument (unit / emulator tests) or through the
// test-only entry tools/reset-functions-emulator/test-entry.cjs (copied into a temporary tree, never deployed).
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const dir = path.resolve(process.cwd(), 'functions')
const prodFiles = fs.readdirSync(dir).filter((f) => /\.(c|m)?js$/.test(f) && !/\.test\.(c|m)?js$/.test(f))

describe('ruling 6: no fault hook in production Functions code', () => {
  it('lists the production modules it checks', () => {
    expect(prodFiles).toEqual(expect.arrayContaining(['index.js', 'reset.js', 'reset-core.js', 'tradovate.js', 'fills-store.js', 'fill-identity.js']))
  })
  for (const f of prodFiles) {
    it(`${f}: no x-reset-test-fault header, RESET_TEST_FAULTS switch or emulator-only fault / diagnostic branch`, () => {
      const text = fs.readFileSync(path.join(dir, f), 'utf8')
      expect(text).not.toMatch(/x-reset-test-fault/i)
      expect(text).not.toMatch(/RESET_TEST_FAULTS/)
      expect(text).not.toMatch(/emulatorFaults/)
      expect(text).not.toMatch(/process\.env\.FUNCTIONS_EMULATOR/)
      expect(text).not.toMatch(/process\.exit\(/)
    })
  }
  it('the test-only entry exists OUTSIDE functions/ and is what reads the header', () => {
    const entry = fs.readFileSync(path.resolve(process.cwd(), 'tools', 'reset-functions-emulator', 'test-entry.cjs'), 'utf8')
    expect(entry).toMatch(/x-reset-test-fault/)
    const cfg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'tools', 'reset-functions-emulator', 'firebase.json'), 'utf8'))
    expect(cfg.functions[0].source).toBe('.out/functions') // the temporary tree, never the production functions/ dir
    const prodCfg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase.json'), 'utf8'))
    expect(prodCfg.functions[0].source).toBe('functions')
  })
})
