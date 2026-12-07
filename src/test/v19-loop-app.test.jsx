// V1.9 Discipline loop, end to end in the app with SYNTHETIC histories (v17Synthetic.js — the shapes the owner reported,
// none of his data): Observe (a finding) → Reflect (the owner's reading) → Commit (one intention for the next session)
// → Prepare (shown in the Session Check, never read by it) → Evaluate (the owner's own answer, the CSV beside it as
// context) → Learn (the history as given). Everything stays on this device under the signed-in user's key; nothing
// is written to the cloud; no check state moves because of any of it.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act } from '@testing-library/react'

const journal = { entries: [] }
vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData(journal.entries); return () => {} },
  logTrade: vi.fn(async () => {}), recordOutcome: vi.fn(async () => {}), deleteEntry: vi.fn(async () => {}), importRoundTrip: vi.fn(async () => {}),
  addCsvTrips: vi.fn(async (uid, docs) => docs.map((d) => ({ id: d.id, status: 'created' }))),
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
  fetchAccountFills: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
}))

const { default: App } = await import('../App.jsx')
const bridge = await import('../ui/review/labBridge.js')
const fsMod = await import('../journal/firestore.js')
const { parsePerformanceCsv } = await import('../review/performance.js')
const { emptyState, addImport } = await import('../review/store.js')
const { deriveLab } = await import('../review/index.js')
const { sha256Hex } = await import('../review/sha256.js')
const { journalCandidates } = await import('../review/journalCandidates.js')
const { executionSnapshot } = await import('../review/executionSnapshot.js')
const { labStorageScope } = await import('../review/storageScope.js')
const { disciplineKey, readDiscipline, disciplineRecord, emptyDiscipline, addCommitment, withAssessment } = await import('../discipline/disciplineStore.js')
const { V17_FILE_1, V17_FILE_2, V17_OTHER_FILE, V17_GIVEBACK } = await import('./fixtures/v17Synthetic.js')
const { goView, goInsights } = await import('./nav.js')

const WRITERS = ['logTrade', 'recordOutcome', 'deleteEntry', 'importRoundTrip', 'addCsvTrips']
const UID = 'u1'
const C = (n) => `c-${String(n).repeat(16)}`
function state() {
  let s = emptyState()
  for (const [text, fileName, accountLabel] of [[V17_FILE_1, 'jun-a.csv', 'Sim Eval 1'], [V17_FILE_2, 'jun-b.csv', 'Sim Eval 1'], [V17_OTHER_FILE, 'other.csv', 'Sim Eval 2']]) {
    const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: 'America/New_York' }
    s = addImport(s, parsePerformanceCsv(text, meta), meta).state
  }
  return s
}
async function boot(at = '2026-06-09T20:30:00Z', { uid = UID, csv = true } = {}) { // Tue 16:30 ET: after the session; the giveback session is today
  vi.setSystemTime(new Date(at))
  render(<App auth={{ user: { uid, email: `${uid}@test` }, projectId: 'test', signOut: () => {} }} />)
  await act(async () => { await Promise.resolve() })
  if (csv) {
    const s = state(), lab = deriveLab(s)
    const j = journalCandidates(lab, { historyId: 'h1', lotImports: s.lotImports, imports: s.imports })
    act(() => { bridge.setLabJournalCandidates(j); bridge.setLabExecution({ ...executionSnapshot(lab, s, j), scope: labStorageScope(uid) }) })
  }
}
const reboot = async (at, opts) => { cleanup(); bridge.setLabExecution(null); bridge.setLabJournalCandidates(null); await boot(at, opts); goView('Today') } // a reload lands where the tab was; the tests start again from Today
const panel = (k) => document.getElementById(`view-panel-${k}`)
const today = () => panel('today')
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })
const key = (uid = UID) => disciplineKey(labStorageScope(uid))
const stored = (uid = UID) => readDiscipline(window.localStorage.getItem(key(uid)))
const seed = (s, uid = UID) => window.localStorage.setItem(key(uid), disciplineRecord(s))
const row = (label) => within(today()).getAllByTestId('today-day').find((d) => new RegExp(label).test(d.textContent))
const openDay = async (label = 'Sim Eval 1') => { fireEvent.click(within(row(label)).getByRole('button', { name: /^Review my trading/ })); await tick() }
const rc = () => screen.getByTestId('reflect-commit')
const stage3 = () => within(today()).getByTestId('today-stage-note')
const type = (el, v) => fireEvent.change(el, { target: { value: v } })
const TEXT = 'Stop trading once my stopping condition is reached.'
const checkStates = () => [...panel('check').querySelectorAll('.gate')].map((g) => g.className).join('|') + panel('check').querySelector('[data-testid="sc-limits"]').textContent + panel('check').querySelector('[data-testid="sc-next"]')?.textContent

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  Element.prototype.scrollIntoView = vi.fn(); journal.entries = []; window.localStorage.clear(); window.sessionStorage.clear()
  for (const f of WRITERS) fsMod[f].mockClear()
  vi.spyOn(console, 'error'); vi.spyOn(console, 'warn')
})
afterEach(() => {
  cleanup(); bridge.setLabJournalCandidates(null); bridge.setLabExecution(null)
  try {
    for (const f of WRITERS) expect(fsMod[f]).not.toHaveBeenCalled() // nothing in the loop writes to the cloud
    expect(console.error.mock.calls.map((c) => String(c[0]).slice(0, 300))).toEqual([]); expect(console.warn).not.toHaveBeenCalled()
  } finally { vi.useRealTimers(); vi.restoreAllMocks() }
})

describe('16 · a finding opened from Today, reflected on, committed, and back', () => {
  it('Worth a look → Review my trading → Reflect on it (context shown, never prefilled) → reflection saved with the finding → one commitment for the next session → back to Today shows it', async () => {
    await boot()
    expect(within(row('Sim Eval 1')).getByTestId('today-finding').textContent).toMatch(/^Worth a look: Up \+\$875\.00/)
    expect(stage3().textContent).toMatch(/Reflect & commit/)
    expect(within(stage3()).getByTestId('discipline-none').textContent).toMatch(/No commitment for the next session \(Wed, Jun 10\) yet/)
    await openDay()
    const find = screen.getByTestId('ex-finding-giveback')
    fireEvent.click(within(find).getByRole('button', { name: /^Reflect on it/ })); await tick()
    expect(document.activeElement.id).toBe('rc-h')
    expect(within(rc()).getByTestId('rc-context').textContent).toMatch(/^Reflecting on: Up \+\$875\.00 at the best closed-trade point, finished at −\$500\.00\./)
    const form = within(rc()).getByRole('form', { name: 'Reflection' })
    const [happened, intended, differently] = within(form).getAllByRole('textbox')
    expect([happened.value, intended.value, differently.value]).toEqual(['', '', '']) // nothing filled in for the owner
    type(happened, 'Kept trading after I was up.'); type(intended, 'Stop at my condition.'); type(differently, 'Close the platform at the condition.')
    fireEvent.click(within(form).getByRole('button', { name: 'Save reflection' })); await tick()
    expect(within(form).getByRole('status').textContent).toBe('Reflection saved on this device.')
    expect(stored().reflections[`Sim Eval 1|${V17_GIVEBACK.day}`]).toMatchObject({ happened: 'Kept trading after I was up.', intended: 'Stop at my condition.', differently: 'Close the platform at the condition.', finding: 'giveback', findingTitle: 'Up +$875.00 at the best closed-trade point, finished at −$500.00' })
    // one commitment: the label is the default scope, the next session (Wed, Jun 10) the default target
    const cf = within(rc()).getByTestId('commitment-form')
    expect(within(cf).getByRole('radio', { name: 'Sim Eval 1' }).checked).toBe(true)
    expect(within(cf).getByRole('radio', { name: 'The next session · Wed, Jun 10' }).checked).toBe(true)
    fireEvent.click(within(cf).getByRole('button', { name: 'Set commitment' })); await tick()
    expect(within(rc()).getByRole('alert', { hidden: true }) ? true : true).toBe(true)
    type(within(cf).getByRole('textbox'), TEXT)
    fireEvent.click(within(cf).getByRole('button', { name: 'Set commitment' })); await tick()
    const c = Object.values(stored().commitments)
    expect(c).toHaveLength(1)
    expect(c[0]).toMatchObject({ text: TEXT, account: 'Sim Eval 1', target: 'next', fromDay: '2026-06-10', status: 'active', from: { day: V17_GIVEBACK.day, account: 'Sim Eval 1', finding: 'giveback' } })
    expect(within(rc()).getByTestId('rc-commitment').textContent).toMatch(/Stop trading once my stopping condition is reached\. · Sim Eval 1 · the next session · Wed, Jun 10/)
    // the way back, then Today shows the commitment as the next step (its words, no verdict)
    fireEvent.click(screen.getAllByRole('button', { name: 'Back to Today' })[0]); await tick()
    expect(document.activeElement.id).toBe('today-review-h')
    const a = within(stage3()).getByTestId('discipline-active')
    expect(a.textContent).toMatch(/Your commitment for the next session · Sim Eval 1 · the next session · Wed, Jun 10Stop trading once my stopping condition is reached\./)
    expect(a.textContent).not.toMatch(/followed|score|%/i)
  })
})

describe('6 · carried into the next session; 1 / 2 / 5 · the owner answers, the CSV is context only', () => {
  it('Session Check shows the commitment the next morning as the owner\'s words; every check state is the same with or without it', async () => {
    await boot('2026-06-10T13:00:00Z'); goView('Session Check')
    const before = checkStates()
    expect(panel('check').querySelector('[data-testid="sc-commitment"]')).toBeNull()
    await reboot('2026-06-10T13:00:00Z')
    act(() => { seed(addCommitment(emptyDiscipline(), { text: TEXT, account: 'Sim Eval 1', target: 'next', fromDay: '2026-06-10' }, 5, C(1))) })
    await reboot('2026-06-10T13:00:00Z'); goView('Session Check')
    const card = panel('check').querySelector('[data-testid="sc-commitment"]')
    expect(card.textContent).toMatch(/Your commitment for this session Stop trading once my stopping condition is reached\. \(Sim Eval 1 · the next session · Wed, Jun 10\) Your words — not a rule this check uses or enforces\./)
    expect(checkStates()).toBe(before)
    // View or edit goes to Insights › Discipline › Commitments
    fireEvent.click(within(card).getByRole('button', { name: 'View or edit' })); await tick()
    expect(document.activeElement.id).toBe('cm-h')
  })
  it('after the session Today asks once; a losing day answered "Followed", a winning day "Not followed" — both stored as given, each label its own', async () => {
    let s = addCommitment(emptyDiscipline(), { text: TEXT, account: 'Sim Eval 1', target: 'ongoing', fromDay: V17_GIVEBACK.day }, 5, C(1))
    s = addCommitment(s, { text: 'Wait for my setup before entering.', account: 'Sim Eval 2', target: 'ongoing', fromDay: V17_GIVEBACK.day }, 6, C(2))
    seed(s)
    await boot('2026-06-09T13:00:00Z') // before the window: nothing to answer yet, nothing asked
    expect(within(stage3()).queryByTestId('discipline-due')).toBeNull()
    await reboot() // 16:30 ET, the session is over
    let due = within(stage3()).getByTestId('discipline-due')
    expect(due.textContent).toMatch(/How did it go\? · Tue, Jun 9 \(today\) · Sim Eval 2Wait for my setup before entering\./)
    expect(within(due).getByTestId('discipline-evidence').textContent).toBe('From your CSV · context, not proof: +$25.00 gross · 2 round trips · $25.00 given back after the best closed-trade point · 2 not proven yet') // won / lost wait for the flat check, as on Today
    expect(due.textContent).toMatch(/Self-reported: only you can say whether you followed it\. A green day does not mean you did; a red day does not mean you did not\./)
    expect(due.querySelectorAll('[aria-pressed="true"]')).toHaveLength(0) // nothing pre-selected
    fireEvent.click(within(due).getByRole('button', { name: 'Not followed' })); await tick()
    expect(stored().assessments[`${C(2)}|${V17_GIVEBACK.day}`]).toMatchObject({ answer: 'not_followed', textSnapshot: 'Wait for my setup before entering.' })
    // the other label's commitment is asked next — one at a time, never a list
    due = within(stage3()).getByTestId('discipline-due')
    expect(due.textContent).toMatch(/Sim Eval 1Stop trading once my stopping condition is reached\./)
    expect(within(due).getByTestId('discipline-evidence').textContent).toBe('From your CSV · context, not proof: −$500.00 gross · 5 round trips · $1,375.00 given back after the best closed-trade point · 5 not proven yet') // the session ends the latest export: nothing proven yet, won / lost withheld as on Today
    fireEvent.click(within(due).getByRole('button', { name: 'Followed' })); await tick()
    expect(stored().assessments[`${C(1)}|${V17_GIVEBACK.day}`]).toMatchObject({ answer: 'followed' })
    expect(within(stage3()).queryByTestId('discipline-due')).toBeNull()
    expect(within(stage3()).getByTestId('discipline-saved').textContent).toMatch(/Saved for Tue, Jun 9: Followed — your own answer, kept on this device\./)
    // Learn: both rows as given — a red day followed, a green day not — with the CSV beside them as context
    goInsights('discipline'); await tick()
    const cm = screen.getByTestId('commitments-panel')
    expect(within(cm).getByTestId('cm-counts').textContent).toMatch(/^2 answers: 1 followed · 1 not followed · 0 couldn’t assess · a share is shown from 10 assessed sessions \(2 so far\)/)
    const rows = within(cm).getAllByRole('listitem').filter((li) => li.className.includes('cm-row'))
    expect(rows.map((r) => r.textContent)).toEqual(expect.arrayContaining([
      expect.stringMatching(/Tue, Jun 9, 2026FollowedStop trading once my stopping condition is reached\. · Sim Eval 1CSV · context, not proof: −\$500\.00 gross/),
      expect.stringMatching(/Tue, Jun 9, 2026Not followedWait for my setup before entering\. · Sim Eval 2CSV · context, not proof: \+\$25\.00 gross/),
    ]))
    expect(rows).toHaveLength(2)
    expect(cm.textContent).not.toMatch(/profitab|increased|because/i)
  })
})

describe('3 / 4 · missing and incomplete evidence', () => {
  it('a session with no CSV: the answer can be given, and the evidence says nothing is verified', async () => {
    seed(addCommitment(emptyDiscipline(), { text: TEXT, account: null, target: 'ongoing', fromDay: '2026-06-10' }, 5, C(1)))
    await boot('2026-06-11T13:00:00Z') // Thu morning: Wed is the most recent session; the CSV ends Tue
    const due = within(stage3()).getByTestId('discipline-due')
    expect(due.textContent).toMatch(/How did it go\? · Wed, Jun 10 · all accounts/)
    expect(within(due).getByTestId('discipline-evidence').textContent).toBe('No CSV for this day on this device — nothing here is verified.')
    fireEvent.click(within(due).getByRole('button', { name: 'Couldn’t assess' })); await tick()
    expect(stored().assessments[`${C(1)}|2026-06-10`]).toMatchObject({ answer: 'na' })
  })
  it('a session whose CSV is not proven complete says so beside the answer (the same words the day\'s review uses)', async () => {
    seed(addCommitment(emptyDiscipline(), { text: TEXT, account: 'Sim Eval 1', target: 'ongoing', fromDay: V17_GIVEBACK.day }, 5, C(1)))
    await boot()
    expect(within(within(stage3()).getByTestId('discipline-due')).getByTestId('discipline-evidence').textContent).toMatch(/\d not proven yet/)
  })
  it('without any CSV at all the loop still works: a commitment is set from Insights and answered from Today', async () => {
    await boot('2026-06-09T20:30:00Z', { csv: false })
    expect(within(stage3()).getByTestId('discipline-none').textContent).toMatch(/No commitment for the next session \(Wed, Jun 10\) yet\. Set one/)
    fireEvent.click(within(stage3()).getByRole('button', { name: 'Set one' })); await tick()
    const cm = screen.getByTestId('commitments-panel')
    fireEvent.click(within(cm).getByRole('button', { name: 'New commitment' })); await tick()
    const cf = within(cm).getByTestId('commitment-form')
    expect(within(cf).queryByRole('radio', { name: 'Sim Eval 1' })).toBeNull() // no label known: all accounts
    type(within(cf).getByRole('textbox'), TEXT)
    fireEvent.click(within(cf).getByRole('radio', { name: /^Ongoing/ }))
    fireEvent.click(within(cf).getByRole('button', { name: 'Set commitment' })); await tick()
    expect(Object.values(stored().commitments)[0]).toMatchObject({ text: TEXT, account: null, target: 'ongoing', fromDay: '2026-06-10' })
    await reboot('2026-06-10T21:00:00Z', { csv: false })
    const due = within(stage3()).getByTestId('discipline-due')
    expect(within(due).getByTestId('discipline-evidence').textContent).toBe('No CSV for this day on this device — nothing here is verified.')
  })
})

describe('8 · skipping is fine; 10 · reload keeps everything; 7 · editing never rewrites history', () => {
  it('an unanswered session is asked once, quietly; weeks of unanswered sessions are still ONE question, never a backlog', async () => {
    seed(addCommitment(emptyDiscipline(), { text: TEXT, account: null, target: 'ongoing', fromDay: '2026-06-01' }, 5, C(1)))
    await boot('2026-06-30T13:00:00Z')
    expect(within(stage3()).getAllByTestId('discipline-due')).toHaveLength(1)
    expect(within(stage3()).getByTestId('discipline-due').textContent).toMatch(/Mon, Jun 29/)
    expect(today().textContent).not.toMatch(/overdue|streak|missed/i)
    await reboot('2026-06-30T13:00:00Z')
    expect(within(stage3()).getAllByTestId('discipline-due')).toHaveLength(1)
    // the earlier sessions stay answerable by choice, in Insights
    goInsights('discipline'); await tick()
    const cm = screen.getByTestId('commitments-panel')
    fireEvent.click(within(cm).getByText('Answer for an earlier session'))
    const [pickC] = within(cm).getAllByRole('combobox')
    fireEvent.change(pickC, { target: { value: C(1) } }); await tick()
    const pickD = within(cm).getAllByRole('combobox')[1]
    expect([...pickD.options].map((o) => o.textContent).slice(0, 3)).toEqual(['Choose…', 'Mon, Jun 29, 2026', 'Fri, Jun 26, 2026'])
    fireEvent.change(pickD, { target: { value: '2026-06-26' } }); await tick()
    fireEvent.click(within(within(cm.querySelector('.cm__earlier')).getByTestId('discipline-due')).getByRole('button', { name: 'Followed' })); await tick()
    expect(stored().assessments[`${C(1)}|2026-06-26`]).toMatchObject({ answer: 'followed' })
  })
  it('the same-day note, reflection and commitment all survive a reload, under one digest key that never names the user', async () => {
    await boot(); await openDay()
    const form = within(rc()).getByRole('form', { name: 'Reflection' })
    type(within(form).getAllByRole('textbox')[0], 'My reading.')
    fireEvent.click(within(form).getByRole('button', { name: 'Save reflection' })); await tick()
    const cf = within(rc()).getByTestId('commitment-form')
    type(within(cf).getByRole('textbox'), TEXT); fireEvent.click(within(cf).getByRole('button', { name: 'Set commitment' })); await tick()
    const dn = screen.getByTestId('day-note')
    type(within(dn).getByRole('textbox'), 'My note.'); fireEvent.click(within(dn).getByRole('button', { name: 'Save note' })); await tick()
    expect(Object.keys(window.localStorage).filter((k) => k.includes(UID) || k.includes('@test'))).toEqual([])
    await reboot(); await openDay()
    expect(within(within(rc()).getByRole('form', { name: 'Reflection' })).getAllByRole('textbox')[0].value).toBe('My reading.')
    expect(within(rc()).getByTestId('rc-commitment').textContent).toMatch(TEXT)
    expect(within(screen.getByTestId('day-note')).getByRole('textbox').value).toBe('My note.')
  })
  it('editing a commitment that already has an answer makes a new version; the answer keeps the wording it was given for; retiring keeps the history', async () => {
    let s = addCommitment(emptyDiscipline(), { text: TEXT, account: 'Sim Eval 1', target: 'ongoing', fromDay: '2026-06-01' }, 5, C(1))
    s = withAssessment(s, { commitmentId: C(1), day: '2026-06-08', answer: 'not_followed', note: 'Went one more.' }, 6)
    seed(s)
    await boot(); goInsights('discipline'); await tick()
    const cm = screen.getByTestId('commitments-panel')
    const active = within(cm).getByTestId('cm-active')
    fireEvent.click(within(active).getByRole('button', { name: 'Edit' })); await tick()
    const ef = within(cm).getByTestId('commitment-edit')
    expect(ef.textContent).toMatch(/This commitment already has an answer: saving makes a new version; the earlier answers keep the wording they were given for\./)
    type(within(ef).getByRole('textbox'), 'Stop at the condition — no exceptions.')
    fireEvent.click(within(ef).getByRole('button', { name: 'Save commitment' })); await tick()
    const st = stored()
    expect(st.commitments[C(1)]).toMatchObject({ status: 'superseded', text: TEXT })
    const nw = Object.values(st.commitments).find((c) => c.status === 'active')
    expect(nw).toMatchObject({ text: 'Stop at the condition — no exceptions.', supersedes: C(1), account: 'Sim Eval 1' })
    expect(st.assessments[`${C(1)}|2026-06-08`]).toMatchObject({ commitmentId: C(1), textSnapshot: TEXT, answer: 'not_followed' })
    const hist = within(cm).getAllByRole('listitem').filter((li) => li.className.includes('cm-row'))
    expect(hist[0].textContent).toMatch(/Mon, Jun 8, 2026Not followedStop trading once my stopping condition is reached\. · Sim Eval 1 · replaced by a newer wordingWent one more\./)
    fireEvent.click(within(cm).getByText(/^Earlier commitments \(1\)/))
    // retire the new one: it leaves the active list, the history stays
    fireEvent.click(within(within(cm).getByTestId('cm-active')).getByRole('button', { name: 'Retire' })); await tick()
    fireEvent.click(within(cm).getByRole('button', { name: 'Retire it' })); await tick()
    expect(within(cm).queryByTestId('cm-active')).toBeNull()
    expect(within(cm).getAllByRole('listitem').filter((li) => li.className.includes('cm-row'))).toHaveLength(1)
    expect(stored().commitments[nw.id].status).toBe('retired')
  })
})

describe('9 · months of answers; 15 · two sign-ins on one device; 14 · the device refuses the write; 17 · the 18:00 ET roll', () => {
  it('several months: counts, a share only from 10 assessed with its denominator, months as counts — no causal claim', async () => {
    let s = addCommitment(emptyDiscipline(), { text: TEXT, account: null, target: 'ongoing', fromDay: '2026-03-02' }, 5, C(1))
    const days = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-04-01', '2026-04-02', '2026-04-06', '2026-05-04', '2026-05-05', '2026-05-06', '2026-05-07', '2026-06-01', '2026-06-02']
    const answers = ['followed', 'followed', 'na', 'not_followed', 'followed', 'followed', 'followed', 'na', 'followed', 'not_followed', 'followed', 'followed']
    days.forEach((d, i) => { s = withAssessment(s, { commitmentId: C(1), day: d, answer: answers[i], note: '' }, 10 + i) })
    seed(s)
    await boot(); goInsights('discipline'); await tick()
    const cm = screen.getByTestId('commitments-panel')
    expect(within(cm).getByTestId('cm-counts').textContent).toMatch(/^12 answers: 8 followed · 2 not followed · 2 couldn’t assess · 8 of 10 assessed sessions followed — your own answers; “couldn’t assess” is never counted either way\./)
    expect([...within(cm).getByTestId('cm-months').querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'Jun 2026: 2 followed · 0 not followed · 0 couldn’t assess', 'May 2026: 2 followed · 1 not followed · 1 couldn’t assess',
      'Apr 2026: 2 followed · 1 not followed · 0 couldn’t assess', 'Mar 2026: 2 followed · 0 not followed · 1 couldn’t assess',
    ])
    expect(cm.textContent).not.toMatch(/%/)
    expect(within(cm).getByTestId('cm-rows').querySelectorAll('li')).toHaveLength(12)
  })
  it('another sign-in on the same device sees nothing of the first, writes nothing under its key, and the first is untouched', async () => {
    seed(addCommitment(emptyDiscipline(), { text: TEXT, account: null, target: 'ongoing', fromDay: '2026-06-01' }, 5, C(1)), 'u1')
    const u1 = window.localStorage.getItem(key('u1'))
    await boot('2026-06-09T20:30:00Z', { uid: 'u2' })
    expect(within(stage3()).queryByTestId('discipline-due')).toBeNull()
    expect(within(stage3()).getByTestId('discipline-none')).toBeTruthy()
    goView('Session Check'); expect(panel('check').querySelector('[data-testid="sc-commitment"]')).toBeNull()
    goInsights('discipline'); await tick()
    expect(screen.getByTestId('commitments-panel').textContent).not.toMatch(/Stop trading once/)
    expect(window.localStorage.getItem(key('u2'))).toBe(null)
    expect(window.localStorage.getItem(key('u1'))).toBe(u1)
    expect(key('u1')).not.toMatch(/u1/); expect(key('u1')).not.toBe(key('u2'))
    expect(Object.keys(window.localStorage).some((k) => /u1|u2|@test/.test(k))).toBe(false)
  })
  it('the device refusing the write is said, the answer is not lost from the screen, and nothing crashes', async () => {
    seed(addCommitment(emptyDiscipline(), { text: TEXT, account: 'Sim Eval 1', target: 'ongoing', fromDay: V17_GIVEBACK.day }, 5, C(1)))
    await boot()
    const before = window.localStorage.getItem(key())
    const real = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (k, v) { if (k === key()) throw new DOMException('full', 'QuotaExceededError'); return real.call(this, k, v) })
    fireEvent.click(within(within(stage3()).getByTestId('discipline-due')).getByRole('button', { name: 'Followed' })); await tick()
    expect(within(stage3()).getByTestId('discipline-saved').textContent).toMatch(/Saved for Tue, Jun 9: Followed/)
    expect(window.localStorage.getItem(key())).toBe(before)
    await openDay()
    expect(within(rc()).getByRole('form', { name: 'Reflection' }).textContent).toMatch(/Could not save on this device \(storage full or blocked\)/)
  })
  it('18:00 ET roll: before it a commitment is for the next trading day; after it the question is about the session just ended, and Friday rolls to Monday', async () => {
    await boot('2026-06-09T21:59:00Z'); await openDay() // Tue 17:59 ET
    expect(within(within(rc()).getByTestId('commitment-form')).getByRole('radio', { name: 'The next session · Wed, Jun 10' }).checked).toBe(true)
    seed(addCommitment(emptyDiscipline(), { text: TEXT, account: null, target: 'ongoing', fromDay: V17_GIVEBACK.day }, 5, C(1)))
    await reboot('2026-06-09T22:01:00Z') // Tue 18:01 ET: the trade date is Wed, Jun 10; the session to answer for is Tue
    expect(within(stage3()).getByTestId('discipline-due').textContent).toMatch(/How did it go\? · Tue, Jun 9 · all accounts/)
    goView('Session Check')
    expect(panel('check').querySelector('[data-testid="sc-commitment"]').textContent).toMatch(/every session from Tue, Jun 9/)
    seed(emptyDiscipline()) // no active commitment: the form shows the next session again
    await reboot('2026-06-12T21:59:00Z'); await openDay() // Fri 17:59 ET: the next session is Monday
    expect(within(within(rc()).getByTestId('commitment-form')).getByRole('radio', { name: 'The next session · Mon, Jun 15' })).toBeTruthy()
    await reboot('2026-06-18T22:30:00Z'); await openDay() // Thu Jun 18, 18:30 ET: Juneteenth, then the weekend
    expect(within(within(rc()).getByTestId('commitment-form')).getByRole('radio', { name: 'The next session · Mon, Jun 22' })).toBeTruthy()
  })
})
