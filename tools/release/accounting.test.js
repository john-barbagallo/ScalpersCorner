// SC-R1 residual (L-SC-R1-01) — a suite passes only when every declared file and test was collected and executed.
import { describe, it, expect } from 'vitest'
import { readReport, inventoryOf, accountProblems } from './accounting.mjs'

const ROOT = 'C:/repo/'
const t = (fullName, status = 'passed') => ({ fullName, status })
const rep = (files) => ({ numTotalTests: Object.values(files).flat().length, testResults: Object.entries(files).map(([f, a]) => ({ name: ROOT + f, status: 'passed', assertionResults: a })) })
const A = 'src/a.test.js', B = 'src/b.test.js'
const good = () => rep({ [A]: [t('a one'), t('a two')], [B]: [t('b one'), t('b skipped', 'pending')] })
const EX = [{ suite: 'unit', file: B, test: 'b skipped', reason: 'needs a local file', evidence: 'covered by b one', recorded: '2026-12-02' }]
const suite = { id: 'unit', tests: true }
const run = (report, { owned = [A, B], inventory, exclusions = EX, s = suite } = {}) => accountProblems({ suite: s, owned, report: readReport(report, ROOT), inventory: inventory === undefined ? inventoryOf(readReport(good(), ROOT)) : inventory, exclusions })
const plusC = () => { const r = good(); r.testResults.push({ name: ROOT + 'src/c.test.js', status: 'passed', assertionResults: [t('c')] }); r.numTotalTests++; return r }

describe('complete test accounting', () => {
  it('everything declared was collected; the one recorded exclusion is the only skip', () => { expect(run(good())).toEqual([]) })
  it('an owned file that was not collected', () => { expect(run(rep({ [A]: [t('a one'), t('a two')] })).join()).toMatch(/src\/b\.test\.js: not collected/) })
  it('a collected file no one declared', () => { expect(run(plusC()).join()).toMatch(/src\/c\.test\.js: collected but not declared/) })
  it('a file another suite owns is fine only when this suite declares that it runs it too', () => {
    expect(run(plusC(), { s: { ...suite, alsoRuns: ['src/c.test.js'] }, inventory: inventoryOf(readReport(plusC(), ROOT)) })).toEqual([])
    expect(run(good(), { s: { ...suite, alsoRuns: ['src/c.test.js'] } }).join()).toMatch(/src\/c\.test\.js: not collected/)
  })
  it('a file that failed to load', () => {
    const r = good()
    r.testResults[0] = { name: ROOT + A, status: 'failed', message: 'SyntaxError', assertionResults: [] }
    r.numTotalTests = 2
    expect(run(r).join()).toMatch(/src\/a\.test\.js: no test was collected/)
  })
  it('a test that went missing inside a file, and one that was replaced', () => {
    const b = good().testResults[1].assertionResults
    expect(run(rep({ [A]: [t('a one')], [B]: b })).join()).toMatch(/src\/a\.test\.js: 1 tests collected, 2 declared/)
    expect(run(rep({ [A]: [t('a one'), t('a other')], [B]: b })).join()).toMatch(/src\/a\.test\.js: test names differ/)
  })
  it.each(['pending', 'skipped', 'todo', 'disabled'])('an unexpected %s test', (status) => {
    expect(run(rep({ [A]: [t('a one'), t('a two', status)], [B]: good().testResults[1].assertionResults })).join()).toMatch(/a two: not executed \(/)
  })
  it('a recorded exclusion names the suite, file and test exactly, with a reason and evidence; a stale one fails', () => {
    expect(run(good(), { exclusions: [{ ...EX[0], test: 'b' }] }).length).toBeGreaterThan(0)
    expect(run(good(), { exclusions: [{ ...EX[0], suite: 'other' }] }).join()).toMatch(/b skipped: not executed/)
    expect(run(good(), { exclusions: [{ ...EX[0], reason: '' }] }).join()).toMatch(/exclusion .* has no reason/)
    expect(run(good(), { exclusions: [{ ...EX[0], evidence: '' }] }).join()).toMatch(/exclusion .* has no evidence/)
    const r = good()
    r.testResults[1].assertionResults[1].status = 'passed'
    expect(run(r).join()).toMatch(/exclusion .*b skipped.* is stale/)
  })
  it('no report, an unreadable one, no inventory, a total that does not add up, or nothing collected', () => {
    expect(accountProblems({ suite, owned: [A], report: readReport(null, ROOT), inventory: {}, exclusions: [] }).join()).toMatch(/no readable test report/)
    expect(readReport('junk', ROOT)).toBe(null)
    expect(run(good(), { inventory: null }).join()).toMatch(/no declared inventory/)
    expect(run({ ...good(), numTotalTests: 9 }).join()).toMatch(/9 tests in the total, 4 listed/)
    expect(run(rep({ [A]: [], [B]: [] }), { inventory: {}, exclusions: [] }).join()).toMatch(/no test was collected/)
  })
  it('failed tests are executed tests: accounting neither hides nor excuses them (the suite still fails on its own)', () => {
    const r = good()
    r.testResults[0].assertionResults[0].status = 'failed'
    expect(run(r)).toEqual([])
  })
})
