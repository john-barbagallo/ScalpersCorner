// Ruling F: the emulator scripts refuse any non-demo project and any missing / non-local emulator host.
import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
const { assertEmulatorOnly } = createRequire(import.meta.url)('./guard.cjs')

describe('tools/erase-emulator guard', () => {
  const host = { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8085' }
  it('a demo- project on a local emulator passes', () => {
    expect(assertEmulatorOnly({ project: 'demo-reset', env: host })).toBe('demo-reset')
    expect(assertEmulatorOnly({ env: { ...host, GCLOUD_PROJECT: 'demo-x' } })).toBe('demo-x')
  })
  it('any other project id is refused — the real project included', () => {
    for (const p of ['your-project-id', 'my-demo', '', undefined]) expect(() => assertEmulatorOnly({ project: p, env: host })).toThrow(/not a demo- project/)
  })
  it('no FIRESTORE_EMULATOR_HOST, or a non-local one, is refused', () => {
    expect(() => assertEmulatorOnly({ project: 'demo-reset', env: {} })).toThrow(/FIRESTORE_EMULATOR_HOST is not set/)
    expect(() => assertEmulatorOnly({ project: 'demo-reset', env: { FIRESTORE_EMULATOR_HOST: 'firestore.googleapis.com:443' } })).toThrow(/not a local emulator/)
    expect(() => assertEmulatorOnly({ project: 'demo-reset', env: { ...host, FIREBASE_AUTH_EMULATOR_HOST: 'example.com:9099' } })).toThrow(/not a local emulator/)
  })
})
