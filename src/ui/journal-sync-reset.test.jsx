// §25: after a reset, CSV sync to the Journal is off — the panel says so and offers no write (the rules deny 'csv-…'
// creates once a reset exists; this is the display). SYNTHETIC CSV only.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, within } from '@testing-library/react'
import JournalSync from './JournalSync.jsx'
import { journalCandidates } from '../review/journalCandidates.js'
import { deriveLab } from '../review/index.js'
import { emptyState } from '../review/store.js'
import { BRACKETED_CSV, importText } from '../test/fixtures/review/fixtures.js'

afterEach(() => cleanup())
const st = importText(emptyState(), BRACKETED_CSV).state
const data = journalCandidates(deriveLab(st), { historyId: 'h1', lotImports: st.lotImports, imports: st.imports })

describe('Journal sync after a reset', () => {
  it('before any reset: trades are offered as today', () => {
    render(<JournalSync uid="u1" entries={[]} loaded data={data} write={vi.fn()} />)
    expect(within(document.getElementById('jsync')).queryByText(/CSV sync to the Journal is off after a reset/)).toBeNull()
    expect(within(document.getElementById('jsync')).queryAllByRole('checkbox').length).toBeGreaterThan(0)
  })
  it('after a reset: the CSV-off note, no trade list, no Add button, nothing written', () => {
    const write = vi.fn()
    render(<JournalSync uid="u1" entries={[]} loaded data={data} write={write} resetDone />)
    const p = document.getElementById('jsync')
    expect(p.textContent).toMatch(/CSV sync to the Journal is off after a reset\./)
    expect(p.textContent).toMatch(/enter your trades in the Journal yourself/)
    expect(within(p).queryAllByRole('checkbox')).toHaveLength(0)
    expect(within(p).queryByRole('button', { name: /^Add/ })).toBeNull()
    expect(write).not.toHaveBeenCalled()
  })
})
