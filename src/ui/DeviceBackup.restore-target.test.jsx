// Weekly Review V1 evidence fix (SYNTHETIC notes only): a daily-notes restore is planned and merged on the records it WRITES
// to (readTarget — the unassigned keys in workspace mode), never on the open evaluation's notes shown for download (readNow).
// Before the fix, restoring a file with an evaluation open wrote "evaluation records + file" over the unassigned records,
// so an unassigned note or reflection the evaluation did not have was deleted (and the evaluation's were copied in).
// Without `readTarget` (the old behaviour) the first test fails — verified when the fix was made.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { DailyNotesBackup } from './DeviceBackup.jsx'
import { prepareDeviceNotes } from '../backup/deviceNotes.js'
import { emptyDiscipline, withReflection } from '../discipline/disciplineStore.js'

afterEach(() => { cleanup(); vi.restoreAllMocks() })
const at = (d) => Date.parse(`${d}T21:00:00Z`)
const note = (text, d) => ({ plan: 'yes', text, atMs: at(d) })
const refl = (base, acct, d, text) => withReflection(base, acct, d, { happened: text, intended: 'Synthetic: stop at the plan.', differently: 'Synthetic: wait.', atMs: at(d) })
const EVAL = { 'Sim Eval 1|2026-06-08': note('Synthetic: evaluation note.', '2026-06-08') }
const EVAL_DISC = refl(emptyDiscipline(), 'Sim Eval 1', '2026-06-08', 'Synthetic: evaluation reflection.')
const UNASSIGNED = { 'Sim Eval 0|2026-05-01': note('Synthetic: an older unassigned note.', '2026-05-01') }
const UNASSIGNED_DISC = refl(emptyDiscipline(), 'Sim Eval 0', '2026-05-01', 'Synthetic: an older unassigned reflection.')
const FILE = { 'Sim Eval 9|2026-06-20': note('Synthetic: note from the file.', '2026-06-20') }
const FILE_DISC = refl(emptyDiscipline(), 'Sim Eval 9', '2026-06-20', 'Synthetic: reflection from the file.')

async function restore({ withTarget = true } = {}) {
  const { text } = prepareDeviceNotes({ dayNotes: FILE, flatChecks: {}, discipline: FILE_DISC }, { createdAt: '2026-06-21T00:00:00Z', commit: 'test' })
  const onRestore = vi.fn(() => ({ ok: true, flatSaved: true }))
  const base = { flatChecks: {}, observations: null, tradePlans: null, guard: null, adoptions: null, limitHistory: null, scope: null }
  render(<DailyNotesBackup dayNotes={EVAL} flatChecks={{}} discipline={EVAL_DISC} onRestore={onRestore}
    readNow={() => ({ ...base, dayNotes: EVAL, discipline: EVAL_DISC })}
    readTarget={withTarget ? () => ({ ...base, dayNotes: UNASSIGNED, discipline: UNASSIGNED_DISC }) : null} />)
  fireEvent.click(screen.getByText(/Restore daily notes/))
  fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [new File([text], 'notes.json', { type: 'application/json' })] } })
  fireEvent.click(await screen.findByRole('button', { name: /^Add/ }))
  await waitFor(() => expect(onRestore).toHaveBeenCalled())
  return onRestore.mock.calls[0][0]
}

describe('daily notes restore target (workspace mode, an evaluation open)', () => {
  it('merges the file into the records the restore writes to: unrelated unassigned notes AND reflections are kept', async () => {
    const saved = await restore()
    expect(Object.keys(saved.dayNotes).sort()).toEqual(['Sim Eval 0|2026-05-01', 'Sim Eval 9|2026-06-20']) // unassigned kept + file added
    expect(saved.dayNotes['Sim Eval 1|2026-06-08']).toBeUndefined() // the evaluation's note is not written into them
    expect(Object.keys(saved.discipline.reflections).sort()).toEqual(['Sim Eval 0|2026-05-01', 'Sim Eval 9|2026-06-20'])
    expect(saved.discipline.reflections['Sim Eval 0|2026-05-01'].happened).toBe('Synthetic: an older unassigned reflection.')
    expect(saved.discipline.reflections['Sim Eval 1|2026-06-08']).toBeUndefined()
  })

  it('the old behaviour (no target given) is what lost them: it merges into the evaluation’s records instead', async () => {
    const saved = await restore({ withTarget: false })
    expect(saved.dayNotes['Sim Eval 0|2026-05-01']).toBeUndefined() // what App then wrote over the unassigned keys
    expect(saved.dayNotes['Sim Eval 1|2026-06-08']).toBeTruthy()
  })
})
