// SC-R1 residual (L-SC-R1-02) — a manual receipt counts only when it is complete and bound to this candidate and artifact.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { CHECKLISTS, MANUAL_SCHEMA, ARTIFACT_SCHEMA, manualProblems, slug } from './manual.mjs'
import { SUITES } from './suites.mjs'

const C = 'a'.repeat(40), T = 'b'.repeat(40), H = 'c'.repeat(64), S = 'd'.repeat(64), R = 'e'.repeat(64)
const candidate = { commit: C, tree: T, releaseConfigSha256: R }
const artifact = { schema: ARTIFACT_SCHEMA, commit: C, tree: T, sha256: H, index: H, releaseConfigSha256: R }
const scripts = Object.fromEntries(Object.values(CHECKLISTS).flatMap((c) => c.scripts).map((f) => [f, S]))
const good = (group) => ({
  schema: MANUAL_SCHEMA, group, commit: C, tree: T, artifact: { sha256: H, servedIndex: [H] },
  scripts: Object.fromEntries(CHECKLISTS[group].scripts.map((f) => [f, S])),
  checks: CHECKLISTS[group].checks.map((id) => ({ id, ok: true })),
})
const problems = (receipt, group, over = {}) => manualProblems({ group, receipt, candidate, artifact, scripts, ...over }).join(' | ')

describe('checklists', () => {
  it('every manual suite has one, and no check is listed twice', () => {
    expect(Object.keys(CHECKLISTS).sort()).toEqual(SUITES.filter((s) => s.kind === 'manual').map((s) => s.id).sort())
    for (const c of Object.values(CHECKLISTS)) {
      expect(c.checks.length).toBeGreaterThan(10)
      expect(new Set(c.checks).size).toBe(c.checks.length)
    }
  })
  it('mobile covers 320 and 390 px alike, with the empty Review page (NF-1)', () => {
    const at = (w) => CHECKLISTS.mobile.checks.filter((x) => x.startsWith(`${w}px-`)).map((x) => x.slice(6))
    expect(at(320)).toEqual(at(390))
    for (const x of ['review-empty-no-page-scroll', 'review-empty-bottom-navigation-taps', 'review-empty-import-controls-on-screen']) expect(at(320)).toContain(x)
  })
  it('every listed script exists', () => { for (const c of Object.values(CHECKLISTS)) for (const f of c.scripts) expect(fs.existsSync(f)).toBe(true) })
})

describe.each(Object.keys(CHECKLISTS))('%s receipt', (group) => {
  it('complete and bound: accepted', () => { expect(problems(good(group), group)).toBe('') })
  it('a missing, failed, repeated, unknown or truthy-but-not-true check', () => {
    const r = good(group), [first, ...rest] = r.checks
    expect(problems({ ...r, checks: rest }, group)).toMatch(/not accounted for/)
    expect(problems({ ...r, checks: [{ ...first, ok: false }, ...rest] }, group)).toMatch(/failed/)
    expect(problems({ ...r, checks: [...r.checks, first] }, group)).toMatch(/listed twice/)
    expect(problems({ ...r, checks: [...r.checks, { id: 'extra', ok: true }] }, group)).toMatch(/not on the checklist/)
    expect(problems({ ...r, checks: [{ ...first, ok: 'yes' }, ...rest] }, group)).toMatch(/failed/)
  })
  it('another commit, tree, artifact, served page, script, group or schema', () => {
    const r = good(group)
    expect(problems({ ...r, commit: T }, group)).toMatch(/commit/)
    expect(problems({ ...r, tree: C }, group)).toMatch(/tree/)
    expect(problems({ ...r, artifact: { ...r.artifact, sha256: S } }, group)).toMatch(/artifact/)
    expect(problems({ ...r, artifact: { ...r.artifact, servedIndex: [H, S] } }, group)).toMatch(/served page/)
    expect(problems({ ...r, artifact: { ...r.artifact, servedIndex: [] } }, group)).toMatch(/served page/)
    expect(problems({ ...r, scripts: Object.fromEntries(Object.keys(r.scripts).map((f) => [f, H])) }, group)).toMatch(/script/)
    expect(problems({ ...r, scripts: {} }, group)).toMatch(/script/)
    expect(problems({ ...r, group: 'other' }, group)).toMatch(/group/)
    expect(problems({ ...r, schema: 'old' }, group)).toMatch(/schema/)
  })
  it('no artifact record, or one of another commit or release configuration, cannot support it', () => {
    expect(problems(good(group), group, { artifact: null })).toMatch(/no journey artifact/)
    expect(problems(good(group), group, { artifact: { ...artifact, commit: T } })).toMatch(/artifact.*commit/)
    expect(problems(good(group), group, { artifact: { ...artifact, releaseConfigSha256: S } })).toMatch(/release configuration/)
  })
  it('the earlier kind of receipt ({ commit, status, checks }) is not enough', () => {
    expect(problems({ commit: C, status: 'pass', checks: [{ name: 'x', ok: true }] }, group)).not.toBe('')
    expect(problems(null, group)).not.toBe('')
  })
})

it('slug: one id for one check name', () => { expect(slug('PC: sync on, status Synced')).toBe('pc-sync-on-status-synced') })
