// SC-R1.7 — every test file belongs to exactly one suite, and only a full pass on the exact commit is READY.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { SUITES, testFiles, reconcile, verdict } from './suites.mjs'
import { calendarVerdict } from './check-calendar.mjs'
import { dependencyProblems } from './check-dependencies.mjs'

const C = 'a'.repeat(40)
const all = (status, commit = C) => Object.fromEntries(SUITES.map((s) => [s.id, { status, commit }]))

describe('reconciliation', () => {
  it('no test file is outside the suites or in two of them', () => {
    const r = reconcile(testFiles(process.cwd()))
    expect(r.unowned).toEqual([])
    expect(r.shared).toEqual([])
    expect(Object.values(r.bySuite).reduce((n, l) => n + l.length, 0)).toBe(r.files)
  })
  it('a file no suite owns is reported', () => {
    expect(reconcile(['src/new.emulator.js']).unowned).toEqual(['src/new.emulator.js'])
  })
})

describe('verdict', () => {
  it('READY only when every required suite passed on this commit', () => {
    expect(verdict(all('pass'), C)).toEqual({ verdict: 'READY', reasons: [] })
  })
  it.each(SUITES.filter((s) => s.required).map((s) => s.id))('%s missing, not run, failed, or run on another commit: BLOCKED', (id) => {
    const ok = all('pass')
    for (const r of [undefined, { status: 'not-run', commit: C }, { status: 'fail', commit: C }, { status: 'pass', commit: 'b'.repeat(40) }]) {
      const v = verdict({ ...ok, [id]: r }, C)
      expect(v.verdict).toBe('BLOCKED')
      expect(v.reasons).toHaveLength(1)
    }
  })
  it('a known failure still blocks, and is named', () => {
    const one = [{ id: 'x', required: true, known: 'SC-000 (synthetic)' }]
    expect(verdict({ x: { status: 'fail', commit: C } }, C, one)).toEqual({ verdict: 'BLOCKED', reasons: ['x: failed — known: SC-000 (synthetic)'] })
    // SC-R2 repaired the two that were listed (SC-001, SC-002)
    expect(SUITES.filter((x) => x.known)).toEqual([])
  })
})

describe('gates', () => {
  it('calendar: 60 days or more passes; fewer, or past the end, fails', () => {
    expect(calendarVerdict('2027-11-01').ok).toBe(true)
    expect(calendarVerdict('2027-11-02').ok).toBe(false)
    expect(calendarVerdict('2028-02-01').ok).toBe(false)
    expect(calendarVerdict('junk').ok).toBe(false)
  })
  it('dependencies: this checkout passes; a missing lock entry, an unlocked range or an unpinned toolchain fails', () => {
    const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8')), lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8')), nvmrc = fs.readFileSync('.nvmrc', 'utf8')
    expect(dependencyProblems({ pkg, lock, nvmrc })).toEqual([])
    expect(dependencyProblems({ pkg: { ...pkg, dependencies: { ...pkg.dependencies, leftpad: '^1.0.0' } }, lock, nvmrc }).join()).toMatch(/leftpad/)
    expect(dependencyProblems({ pkg: { ...pkg, dependencies: { ...pkg.dependencies, react: '*' } }, lock, nvmrc }).join()).toMatch(/react/)
    expect(dependencyProblems({ pkg: { ...pkg, engines: undefined }, lock, nvmrc }).join()).toMatch(/engines/)
    expect(dependencyProblems({ pkg, lock, nvmrc: '' }).join()).toMatch(/nvmrc/)
  })
  it('CI has no deploy rights: read-only token, no secrets, no deploy command', () => {
    const y = fs.readFileSync('.github/workflows/verify.yml', 'utf8')
    expect(y).toMatch(/permissions:\s+contents: read/)
    expect(y).not.toMatch(/secrets\.|firebase deploy|hosting:channel|id-token|contents: write/)
  })
})
