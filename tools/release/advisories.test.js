// SC-R1 residual (L-SC-R1-03) — toolchain, reproducibility, advisories and acceptances are four different statements.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { acceptanceProblems, advisoryVerdict, versionsOf } from './check-advisories.mjs'
import { toolchainProblems } from './check-toolchain.mjs'
import { installedProblems } from './check-dependencies.mjs'
import { SUITES } from './suites.mjs'

const ADV = { id: 123, url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc', title: 'Synthetic', severity: 'high', vulnerable_versions: '<2.0.0' }
const ACC = { advisory: 'GHSA-aaaa-bbbb-cccc', package: 'leftpad', versions: ['1.0.0'], scope: 'root', reason: 'dev only', approvedBy: 'owner', approvedOn: '2026-12-01', expires: '2027-01-15' }
const found = { root: { leftpad: [ADV] }, functions: {} }, versions = { root: { leftpad: ['1.0.0'] }, functions: {} }
const v = (over = {}) => advisoryVerdict({ found, versions, acceptances: [], today: '2026-12-02', ...over })
const NONE = { root: {}, functions: {} }

describe('advisories', () => {
  it('none reported: clear', () => { expect(v({ found: NONE })).toEqual({ ok: true, open: [], accepted: [], problems: [] }) })
  it('one reported, none accepted: not clear', () => {
    const r = v()
    expect(r.ok).toBe(false)
    expect(r.open[0]).toMatch(/leftpad.*GHSA-aaaa-bbbb-cccc.*high/)
  })
  it('an approved, unexpired acceptance for exactly these versions is named, not hidden', () => {
    const r = v({ acceptances: [ACC] })
    expect(r.ok).toBe(true)
    expect(r.open).toEqual([])
    expect(r.accepted[0]).toMatch(/until 2027-01-15/)
  })
  it.each([['expired', { expires: '2026-12-01' }], ['another package', { package: 'x' }], ['another scope', { scope: 'functions' }], ['another version', { versions: ['1.0.1'] }], ['another advisory', { advisory: 'GHSA-zzzz-zzzz-zzzz' }]])('an acceptance that is %s does not cover it', (_, change) => {
    expect(v({ acceptances: [{ ...ACC, ...change }] }).ok).toBe(false)
  })
  it.each([['no approver', { approvedBy: '' }], ['no reason', { reason: ' ' }], ['no end', { expires: undefined }], ['longer than 90 days', { expires: '2027-06-01' }], ['a wildcard version', { versions: ['*'] }], ['approved in the future', { approvedOn: '2026-12-09' }]])('an acceptance with %s is refused', (_, change) => {
    expect(acceptanceProblems([{ ...ACC, ...change }], '2026-12-02')).toHaveLength(1)
    expect(v({ found: NONE, acceptances: [{ ...ACC, ...change }] }).ok).toBe(false)
  })
  it('no assessment (unreachable or unreadable) is not clearance', () => {
    expect(v({ found: null })).toMatchObject({ ok: false })
    expect(v({ found: { root: {} } })).toMatchObject({ ok: false })
  })
  it('every locked version is asked about, with no project name', () => {
    const q = versionsOf({ name: 'private-project', packages: { '': { name: 'private-project' }, 'node_modules/a': { version: '1.0.0' }, 'node_modules/b/node_modules/a': { version: '2.0.0' }, 'node_modules/@s/c': { version: '3.0.0' }, 'node_modules/l': { link: true } } })
    expect(q).toEqual({ a: ['1.0.0', '2.0.0'], '@s/c': ['3.0.0'] })
  })
  it('the committed acceptance list holds no approval that was not given', () => {
    // community edition: the repository carries NO approvals; an operator records their own for their own build (SECURITY.md)
    const list = JSON.parse(fs.readFileSync('docs/cockpit2/ADVISORY_ACCEPTANCES.json', 'utf8')).acceptances
    expect(list).toEqual([])
    expect(acceptanceProblems(list, '2026-12-06')).toEqual([])
  })
})

describe('toolchain', () => {
  const ok = { node: 'v24.22.2', npm: '11.19.1', java: '21', firebase: '15.22.4', nvmrc: '24.22.2\n', engines: '>=24 <25' }
  it('the running tools are the pinned ones', () => { expect(toolchainProblems(ok)).toEqual([]) })
  it.each([['node', 'v24.1.0'], ['npm', '10.0.0'], ['java', '17'], ['firebase', '14.0.0'], ['firebase', null], ['nvmrc', ''], ['engines', undefined]])('%s is %s', (k, x) => {
    expect(toolchainProblems({ ...ok, [k]: x }).join()).toMatch(new RegExp(k))
  })
})

describe('reproducibility', () => {
  const lock = { packages: { '': {}, 'node_modules/a': { version: '1.0.0', integrity: 'sha512-x' }, 'node_modules/opt': { version: '1.0.0', integrity: 'sha512-y', optional: true } } }
  const A = { 'node_modules/a': { version: '1.0.0', integrity: 'sha512-x' } }
  it('the installed tree is the locked one (optional packages of other platforms may be absent)', () => {
    expect(installedProblems(lock, { packages: A })).toEqual([])
    expect(installedProblems(lock, { packages: {} }).join()).toMatch(/node_modules\/a: locked but not installed/)
    expect(installedProblems(lock, { packages: { 'node_modules/a': { version: '1.0.1', integrity: 'sha512-x' } } }).join()).toMatch(/1\.0\.1 installed, 1\.0\.0 locked/)
    expect(installedProblems(lock, { packages: { ...A, 'node_modules/z': { version: '9.0.0' } } }).join()).toMatch(/node_modules\/z: installed but not locked/)
    expect(installedProblems(lock, null).join()).toMatch(/no install record/)
  })
})

it('three suites, each saying only what it shows', () => {
  const s = Object.fromEntries(SUITES.map((x) => [x.id, x]))
  for (const id of ['toolchain', 'dependency-reproducibility', 'dependency-advisories']) expect(s[id].required).toBe(true)
  expect(s.dependencies).toBeUndefined()
  expect(s['dependency-reproducibility'].title).toMatch(/not an advisory/)
})
