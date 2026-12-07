// "Compared with the Lab" (V1.4 final release gate, requirement 4): every reason in the gap is counted, counts of 1 read
// right, same-second trips are named as left out of both, and agreement is said only when there is no gap.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import ExecutionPanel from './ExecutionPanel.jsx'
import { parsePerformanceCsv } from '../review/performance.js'
import { emptyState, addImport } from '../review/store.js'
import { deriveLab } from '../review/index.js'
import { sha256Hex } from '../review/sha256.js'
import { journalCandidates } from '../review/journalCandidates.js'
import { executionSnapshot } from '../review/executionSnapshot.js'
import { KNOWN_CASE_CSV } from '../test/fixtures/v14Synthetic.js'

const meta = { importId: sha256Hex(KNOWN_CASE_CSV), fileName: 'known.csv', accountLabel: 'Sim Eval 1', timeZone: 'America/New_York' }
const s = addImport(emptyState(), parsePerformanceCsv(KNOWN_CASE_CSV, meta), meta).state
const lab = deriveLab(s)
const real = executionSnapshot(lab, s, journalCandidates(lab, { historyId: 'h1', lotImports: s.lotImports, imports: s.imports }))
// the real snapshot with its coverage counts replaced (the text is what is under test, not the engine)
const withCounts = (counted, labSettled, boundary) => ({ ...real, accounts: [{ ...real.accounts[0], coverage: { ...real.accounts[0].coverage, counted, labSettled, boundary: { proven: 0, owner: 0, check: 0, edge: 0, provisional: 0, ineligible: 0, ...boundary } } }] })
const vs = () => screen.getByTestId('ex-vs-lab').textContent
afterEach(cleanup)

describe('Compared with the Lab', () => {
  it('every reason in the gap, with its count', () => {
    render(<ExecutionPanel snap={withCounts(10, 16, { proven: 10, check: 3, edge: 2, ineligible: 1, provisional: 2 })} />)
    expect(vs()).toMatch(/counts 16 round trips in win\/loss; Insights counts 10\./)
    expect(vs()).toMatch(/Not counted in Insights: 3 waiting for your flat check · 2 at a file edge · 1 with fill ids the CSV cannot tell apart\./)
    expect(vs()).toMatch(/Both leave out 2 round trips with fills in the same second\./)
    expect(vs()).toMatch(/Gross is the same in both/)
  })
  it('counts of 1 read right', () => {
    render(<ExecutionPanel snap={withCounts(1, 2, { proven: 1, check: 1, provisional: 1 })} />)
    expect(vs()).toMatch(/counts 2 round trips in win\/loss; Insights counts 1\. Not counted in Insights: 1 waiting for your flat check\./)
    expect(vs()).toMatch(/Both leave out 1 round trip with fills in the same second\./)
  })
  it('no gap: says they agree, and nothing about a gap', () => {
    render(<ExecutionPanel snap={withCounts(46, 46, { proven: 46 })} />)
    expect(vs()).toMatch(/Insights counts 46\. The same round trips, so the win\/loss figures agree\./)
    expect(vs()).not.toMatch(/Not counted/)
  })
  it('an older snapshot without the Lab count shows no comparison (never a guessed one)', () => {
    const old = { ...real, accounts: [{ ...real.accounts[0], coverage: { ...real.accounts[0].coverage, labSettled: undefined } }] }
    render(<ExecutionPanel snap={old} />)
    expect(screen.queryByTestId('ex-vs-lab')).toBe(null)
  })
})
