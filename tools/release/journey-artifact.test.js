// SC-R1 residual (L-SC-R1-02) — what the journeys ran against is recomputed from the files, never taken from a receipt.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { artifactRecord, journeyReceipts, journeyEnv } from './journey-artifact.mjs'
import { ARTIFACT_SCHEMA, CHECKLISTS, MANUAL_SCHEMA, manualProblems } from './manual.mjs'

const C = 'a'.repeat(40), T = 'b'.repeat(40), R = 'e'.repeat(64), S = 'd'.repeat(64)
const candidate = { commit: C, tree: T, releaseConfigSha256: R }
const build = (js = `const c="${C.slice(0, 7)}"`) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-artifact-'))
  fs.mkdirSync(path.join(d, 'assets'))
  fs.writeFileSync(path.join(d, 'index.html'), '<script src="/assets/index-x.js"></script>')
  fs.writeFileSync(path.join(d, 'assets', 'index-x.js'), js)
  return d
}

describe('journey artifact', () => {
  it('the same files give the same identity; one changed byte gives another', () => {
    const d = build(), a = artifactRecord(d, candidate)
    expect(a).toMatchObject({ schema: ARTIFACT_SCHEMA, commit: C, tree: T, releaseConfigSha256: R })
    expect(artifactRecord(d, candidate)).toEqual(a)
    fs.appendFileSync(path.join(d, 'assets', 'index-x.js'), ' ')
    const b = artifactRecord(d, candidate)
    expect(b.sha256).not.toBe(a.sha256)
    expect(b.index).toBe(a.index)
  })
  it('a build that is not stamped with this commit, or is stamped dirty, has no record', () => {
    expect(() => artifactRecord(build('const c="fffffff"'), candidate)).toThrow(/stamp/)
    expect(() => artifactRecord(build(`const c="${C.slice(0, 7)}-dirty"`), candidate)).toThrow(/dirty/)
    expect(() => artifactRecord(path.join(os.tmpdir(), 'sc-none-x'), candidate)).toThrow()
  })
  it('the build takes every feature from the release configuration, and only local emulator addresses', () => {
    const e = journeyEnv({ cloudHistory: true, cloudSync: false, eraseUi: false, bundlePlaybook: false, signup: false })
    expect(e).toMatchObject({ VITE_CLOUD_HISTORY: '1', VITE_CLOUD_SYNC: '', VITE_ENABLE_ERASE: '', VITE_BUNDLE_PLAYBOOK: '', VITE_SIGNUP_ENABLED: 'false', VITE_FIREBASE_PROJECT_ID: 'demo-ch', VITE_FIREBASE_EMULATOR_HOST: '127.0.0.1' })
  })
})

describe('receipts from the journeys (r1, p2, since SC-R2 r2, since the P3 integration p3)', () => {
  const scripts = Object.fromEntries(Object.values(CHECKLISTS).flatMap((c) => c.scripts).map((f) => [f, S]))
  const a = artifactRecord(build(), candidate)
  const run = (script, group, ids) => ({ script, scriptSha256: S, servedIndex: [a.index], checks: ids.map((id) => ({ group, id, ok: true, detail: '' })) })
  const [R1, P2, R2, P3] = CHECKLISTS.mobile.scripts
  // each check is made by one journey: the SC-R2 ones (r2-…) by r2journey, the P3 ones (p3-…) by p3journey, other numbered ones by
  // r1journey, the rest by p2journey
  const by = (f) => ['browser-journeys', 'mobile'].flatMap((g) => CHECKLISTS[g].checks.filter(f).map((id) => ({ group: g, id, ok: true })))
  const isR2 = (x) => /(^|-)r2-/.test(x), isP3 = (x) => /(^|-)p3-/.test(x), later = (x) => isR2(x) || isP3(x)
  const runs = () => [
    { ...run(R1, 'mobile', []), checks: by((x) => /^\d/.test(x) && !later(x)) },
    { ...run(P2, 'mobile', []), checks: by((x) => !/^\d/.test(x) && !later(x)) },
    { ...run(R2, 'mobile', []), checks: by(isR2) },
    { ...run(P3, 'mobile', []), checks: by(isP3) },
  ]
  it('the four journeys are the committed scripts', () => expect([R1, P2, R2, P3].map((f) => f.split('/').pop())).toEqual(['r1journey.cjs', 'p2journey.cjs', 'r2journey.cjs', 'p3journey.cjs']))
  it('both complete: both receipts are accepted', () => {
    const r = journeyReceipts(runs(), a)
    for (const g of Object.keys(CHECKLISTS)) {
      expect(r[g].schema).toBe(MANUAL_SCHEMA)
      expect(manualProblems({ group: g, receipt: r[g], candidate, artifact: a, scripts })).toEqual([])
    }
  })
  it('one journey not run, or a page served from elsewhere: neither receipt is accepted', () => {
    const [x, y, z, w] = runs()
    for (const bad of [[x, y, w], [x, z, w], [x, y, z], [x, { ...y, servedIndex: [S] }, z, w], [x, y, { ...z, servedIndex: [] }, w], [x, y, z, { ...w, servedIndex: [S] }]]) {
      const r = journeyReceipts(bad, a)
      for (const g of Object.keys(CHECKLISTS)) expect(manualProblems({ group: g, receipt: r[g], candidate, artifact: a, scripts })).not.toEqual([])
    }
  })
})
