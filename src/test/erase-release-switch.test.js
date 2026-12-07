// @vitest-environment node
// NON-DESTRUCTIVE RELEASE SWITCH (review ruling 2026-10-26): a default production build ships no erase entry points and
// Hosting has no rewrite to the (undeployed, HOLD) reset function. Reads the real vite.config.js and firebase.json.
import { describe, it, expect, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const load = async () => (await import('../../vite.config.js?t=' + Math.random())).default
afterEach(() => { delete process.env.VITE_ENABLE_ERASE })

describe('erase release switch', () => {
  it('a production build: __ERASE_UI__ false; dev server and tests: true; VITE_ENABLE_ERASE=1 only outside a production build (SC-R1.6)', async () => {
    const cfg = await load()
    expect(cfg({ command: 'build', mode: 'production' }).define.__ERASE_UI__).toBe('false')
    expect(cfg({ command: 'serve', mode: 'development' }).define.__ERASE_UI__).toBe('true')
    expect(cfg({ command: 'build', mode: 'test' }).define.__ERASE_UI__).toBe('true')
    process.env.VITE_ENABLE_ERASE = '1'
    expect(cfg({ command: 'build', mode: 'production' }).define.__ERASE_UI__).toBe('false') // the shell cannot add it to a release
    expect(cfg({ command: 'build', mode: 'emulator' }).define.__ERASE_UI__).toBe('true')
  })
  it('the App only mounts the erase launcher when the switch is on', () => {
    const app = fs.readFileSync(path.resolve('src/App.jsx'), 'utf8')
    expect(app).toMatch(/\{labScope && ERASE_UI && auth\?\.owner === true \? <EraseLauncher /) // V2.1: and the proven owner only
    expect(app.match(/<EraseLauncher /g)).toHaveLength(1)
  })
  it('Phase D correction: the dialog, the lock\'s erase / reset actions and the full reset client are all behind the switch', () => {
    const app = fs.readFileSync(path.resolve('src/App.jsx'), 'utf8')
    expect(app).toMatch(/\{ERASE_UI && auth\?\.owner === true && eraseOpen \? \(\s*<EraseDialog/) // V2.1: owner only
    expect(app.match(/<EraseDialog/g)).toHaveLength(1)
    expect(app).toMatch(/onResume=\{!ERASE_UI \|\| auth\?\.owner !== true \? null : /)
    expect(app).toMatch(/onClearDevice=\{ERASE_UI && auth\?\.owner === true && /)
    expect(app).toMatch(/onFinishSeal=\{ERASE_UI && auth\?\.owner === true && uid \? /)
    // the erase watch (a protection, in every build) reads the reset state through the read-only reader
    expect(app).toMatch(/createEraseWatch\(\{ scope: labScope, idb: defaultIdb\(\), cloud: uid \? appResetWatch\(uid\) : null \}\)/)
    const lock = fs.readFileSync(path.resolve('src/ui/EraseTradingData.jsx'), 'utf8')
    for (const b of ['Clear this device’s Lab copies…', 'Continue the reset…', 'Resume the erase…']) expect(lock).toMatch(new RegExp(`\\{ERASE_UI && reason === '[a-z-]+' && on[A-Za-z]+ \\? <button[^\\n]*${b}`))
    expect(lock).toMatch(/const finishBlock = ERASE_UI && /)
  })
  it('the watch reader can only read the reset state (no reset request, re-authentication, broker poll or backup read)', async () => {
    const { createResetMetaReader } = await import('../erase/resetMeta.js')
    const r = createResetMetaReader(async () => ({ generation: 3, state: 'done', cutoffAt: '2026-10-27T00:00:00Z' }))
    expect(Object.keys(r)).toEqual(['readMeta'])
    expect(await r.readMeta()).toMatchObject({ generation: 3, state: 'done', cutoffAt: '2026-10-27T00:00:00Z' })
    expect(await createResetMetaReader(async () => null).readMeta()).toEqual({ none: true, generation: 0 })
    expect(await createResetMetaReader(async () => { throw new Error('x') }).readMeta()).toEqual({ unavailable: true })
    const src = fs.readFileSync(path.resolve('src/erase/appCloud.js'), 'utf8')
    const watch = src.slice(src.indexOf('export function appResetWatch'), src.indexOf('export function appResetClient'))
    expect(watch).toMatch(/createResetMetaReader\(readMetaDocFor\(uid\)\)/)
    expect(watch).not.toMatch(/fetch|apiUrl|reauthenticate|fetchAccount|readAllForResetBackup/)
  })
  it('a production build never reads VITE_FEED_BASE_URL (no emulator address in the bundle); dev still does', () => {
    const src = fs.readFileSync(path.resolve('src/apiBase.js'), 'utf8')
    expect(src).toMatch(/const DEV_BASE = import\.meta\.env\?\.PROD \? '' : String\(import\.meta\.env\?\.VITE_FEED_BASE_URL/)
  })
  it('Hosting has no rewrite to resetTradingData (it is not deployed; the reset release is on HOLD)', () => {
    const fb = JSON.parse(fs.readFileSync(path.resolve('firebase.json'), 'utf8'))
    // V2.2 adds the member-management endpoint (functions/members.js) — still no reset rewrite
    expect(fb.hosting.rewrites.map((r) => r.function).filter(Boolean)).toEqual(['vix', 'accountSnapshot', 'accountFills', 'members'])
  })
})
