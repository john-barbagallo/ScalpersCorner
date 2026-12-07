import { describe, it, expect } from 'vitest'
import { hasWholeHistoryFigures, withoutWholeHistoryFigures, wholeHistoryComparison, REMOVE_WHOLE_HISTORY_FIGURES } from './reportFigures.js'
import { deriveLab } from './index.js'
import { emptyState } from './store.js'
import { importText, SYNTHETIC_CSV } from '../test/fixtures/review/fixtures.js'

const base = importText(emptyState(), SYNTHETIC_CSV, { fileName: 'a.csv', accountLabel: 'Eval A' }).state
const withFigures = (ext) => ({ ...base, external: { ...base.external, ...ext } })

describe('whole-history report figures are non-blocking (D5)', () => {
  it('figures that disagree with the history no longer fail the reconciliation; the stored state is untouched', () => {
    const st = withFigures({ reportRows: 1, reportGrossCents: 1, reportFeesCents: 3000, reportNote: 'old' })
    expect(deriveLab(st).analytics).toBeNull() // the V1.2 behaviour on the raw state (frozen reconcile.js unchanged)
    const view = withoutWholeHistoryFigures(st)
    expect(deriveLab(view).analytics).not.toBeNull()
    expect(st.external.reportGrossCents).toBe(1) // never rewritten
    expect(view.external.reportNote).toBe('old')
    expect(view.external.dayFeesCents).toBe(st.external.dayFeesCents)
  })
  it('a state without figures is passed through as the same object', () => {
    expect(hasWholeHistoryFigures(base)).toBe(false)
    expect(withoutWholeHistoryFigures(base)).toBe(base)
  })
  it('the comparison names each typed figure beside the history as it is now', () => {
    const st = withFigures({ reportRows: 1, reportGrossCents: 1 })
    const c = wholeHistoryComparison(st, deriveLab(withoutWholeHistoryFigures(st)))
    expect(c.rows.typed).toBe(1)
    expect(c.rows.match).toBe(false)
    expect(c.gross.match).toBe(false)
    expect(c.fees).toBeNull()
    expect(c.accounts).toEqual(['Eval A'])
    expect(c.firstDay <= c.lastDay).toBe(true)
    expect(wholeHistoryComparison(base, deriveLab(base))).toBeNull()
  })
  it('removing them is an explicit patch that clears exactly the figures and their note', () => {
    expect(REMOVE_WHOLE_HISTORY_FIGURES).toEqual({ reportRows: null, reportGrossCents: null, reportFeesCents: null, reportNote: '' })
  })
})
