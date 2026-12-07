// SC-R1 residual (L-SC-R1-01) — earlier attempts are never overwritten; the candidate is the same at the end as at the start.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openReceipt, attemptDir, saveReceipt, identityProblems, suiteEnv, environment } from './receipts.mjs'
import { SUITES, verdict } from './suites.mjs'

const C = 'a'.repeat(40), D = 'b'.repeat(40), T = 'c'.repeat(40)
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sc-receipts-'))
const CAND = { commit: C, tree: T, dirty: [] }

describe('earlier receipts', () => {
  it('another commit: the old receipt is kept under its own name, and the new one starts empty', () => {
    const d = dir()
    saveReceipt(d, { commit: D, tree: T, results: { unit: { status: 'fail', commit: D } }, attempts: [] })
    const before = fs.readFileSync(path.join(d, 'receipt.json'), 'utf8')
    expect(openReceipt(d, CAND, 'v24').results).toEqual({})
    const kept = fs.readdirSync(d).filter((f) => /^receipt-b{12}-\d+\.json$/.test(f))
    expect(kept).toHaveLength(1)
    expect(fs.readFileSync(path.join(d, kept[0]), 'utf8')).toBe(before)
    saveReceipt(d, { commit: D, tree: T, results: {}, attempts: [] })
    openReceipt(d, CAND, 'v24')
    expect(fs.readdirSync(d).filter((f) => /^receipt-b{12}-/.test(f))).toHaveLength(2)
  })
  it('the same commit keeps its results and attempts; an unreadable receipt is kept too', () => {
    const d = dir()
    saveReceipt(d, { commit: C, tree: T, results: { unit: { status: 'fail', commit: C } }, attempts: [{ suite: 'unit', n: 1, status: 'fail' }] })
    expect(openReceipt(d, CAND, 'v24').attempts).toHaveLength(1)
    fs.writeFileSync(path.join(d, 'receipt.json'), '{cut')
    openReceipt(d, CAND, 'v24')
    expect(fs.readdirSync(d).some((f) => /^receipt-unreadable-\d+\.json$/.test(f))).toBe(true)
  })
  it('every attempt has a directory of its own', () => {
    const d = dir()
    const a = attemptDir(d, 'unit')
    fs.writeFileSync(path.join(a, 'run.log'), 'first failure')
    const b = attemptDir(d, 'unit')
    expect(b).not.toBe(a)
    expect(fs.readFileSync(path.join(a, 'run.log'), 'utf8')).toBe('first failure')
  })
})

describe('identity', () => {
  it('same commit and tree, clean, at both ends', () => { expect(identityProblems(CAND, { ...CAND })).toEqual([]) })
  it.each([['commit', { commit: D }], ['tree', { tree: D }], ['working files', { dirty: ['src/x.js'] }]])('%s changed while the checks ran', (what, change) => {
    expect(identityProblems(CAND, { ...CAND, ...change }).join()).toMatch(new RegExp(what))
  })
  it('dirty at the start', () => { expect(identityProblems({ ...CAND, dirty: ['a'] }, CAND)).toHaveLength(1) })
  it('a problem blocks readiness even when every suite passed', () => {
    const all = Object.fromEntries(SUITES.map((s) => [s.id, { status: 'pass', commit: C }]))
    expect(verdict(all, C, SUITES, [])).toEqual({ verdict: 'READY', reasons: [] })
    expect(verdict(all, C, SUITES, ['candidate: commit changed'])).toEqual({ verdict: 'BLOCKED', reasons: ['candidate: commit changed'] })
  })
})

describe('unit workers', () => {
  it('the official unit suite runs with at most two workers, and nothing else of it is changed', () => {
    const unit = SUITES.find((x) => x.id === 'unit')
    // vitest 5 (SC-024) has no --minWorkers; the ceiling of two is the decision (the reviewer 2026-12-04, VERIFICATION.md)
    expect(unit.command).toBe('npx vitest run --no-color --maxWorkers=2')
    const config = fs.readFileSync('vite.config.js', 'utf8')
    expect(config).toMatch(/testTimeout: 20000,/)
    expect(config).not.toMatch(/retry|poolOptions|maxWorkers/)
  })
  it('no shell variable can raise it', () => {
    // VITEST_MAX_WORKERS is the variable vitest 5 reads (resolveConfig); the others are vitest 2's, still dropped
    const e = suiteEnv({ PATH: 'p', VITEST_MAX_WORKERS: '16', vitest_max_workers: '16', VITEST_MAX_FORKS: '16', VITEST_MAX_THREADS: '16', VITEST_MIN_FORKS: '16', VITEST_MIN_THREADS: '16' }, 'r.json')
    expect(e).toEqual({ PATH: 'p', VERIFY_JSON: 'r.json' })
  })
  it('the computer is recorded', () => {
    expect(environment()).toMatchObject({ platform: expect.any(String), cpu: expect.any(String), logicalCpus: expect.any(Number), memoryGiB: expect.any(Number), node: process.version })
  })
})
