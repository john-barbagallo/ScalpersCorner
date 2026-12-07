// §25 regression tests for the independent reviews of 7dad902 (UX H1/H2/M2/M3, fin LOW-2). SYNTHETIC data only.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import JournalSyncLine from './review/JournalSyncLine.jsx'
import { setJournalSyncStatus } from './review/labBridge.js'
import JournalSync from './JournalSync.jsx'
import { EraseLock } from './EraseTradingData.jsx'
import { SessionFlow } from './shell/SessionFlow.jsx'
import { disciplineState } from '../session/discipline.js'
import { buildReceipt, storeOutcome, headline } from '../erase/catalog.js'
import { journalCandidates } from '../review/journalCandidates.js'
import { deriveLab } from '../review/index.js'
import { emptyState } from '../review/store.js'
import { BRACKETED_CSV, importText } from '../test/fixtures/review/fixtures.js'

afterEach(() => { cleanup(); setJournalSyncStatus(null) })
const status = (over = {}) => ({ ready: 3, check: 0, recorded: 1, conflicts: 0, ineligible: 0, signedIn: true, loaded: true, ...over })

describe('UX H1: the Lab line never offers a Journal sync that is off', () => {
  it('before a reset: the offer and the button', () => {
    setJournalSyncStatus(status())
    render(<JournalSyncLine reconciled readOnly={false} />)
    expect(screen.getByText(/3 trades ready to add to Journal/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Review trades for the Journal' })).toBeTruthy()
  })
  it('after a reset: "off — review on this device only", no button, no counts offered', () => {
    setJournalSyncStatus(status({ csvOff: 'off' }))
    render(<JournalSyncLine reconciled readOnly={false} />)
    expect(document.body.textContent).toMatch(/Journal sync is off after a reset — this CSV is for review on this device only\. Enter your trades in the Journal yourself \(More → Journal → Add a trade\)\./)
    expect(document.body.textContent).not.toMatch(/ready to add/)
    expect(screen.queryByRole('button')).toBeNull()
  })
  it('reset state unknown: "paused", no button', () => {
    setJournalSyncStatus(status({ csvOff: 'unknown' }))
    render(<JournalSyncLine reconciled readOnly={false} />)
    expect(document.body.textContent).toMatch(/Journal sync is paused/)
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('UX M3: JournalSync says "paused" (not "after a reset") when the reset state is unknown', () => {
  const st = importText(emptyState(), BRACKETED_CSV).state
  const data = journalCandidates(deriveLab(st), { historyId: 'h1', lotImports: st.lotImports, imports: st.imports })
  it('unknown -> paused; off -> off after a reset', () => {
    const { unmount } = render(<JournalSync uid="u1" entries={[]} loaded data={data} write={() => {}} resetDone="unknown" />)
    expect(document.getElementById('jsync').textContent).toMatch(/CSV sync is paused — the cockpit could not confirm whether your trading data was reset/)
    expect(document.getElementById('jsync').textContent).not.toMatch(/off after a reset/)
    unmount()
    render(<JournalSync uid="u1" entries={[]} loaded data={data} write={() => {}} resetDone="off" />)
    expect(document.getElementById('jsync').textContent).toMatch(/CSV sync to the Journal is off after a reset/)
  })
})

describe('UX H2: the lock screen of an import-off reset never mentions a statement the trader did not make', () => {
  const receipt = buildReceipt({ eraseId: 'erase-0011223344556677', mode: 'all', startedAt: 't0', finishedAt: '2026-10-24T15:00:00.000Z', generation: 1, crossDevice: 'recorded',
    stores: [storeOutcome({ key: 'journal', targeted: true, before: 2, deleted: 2, after: 0 }), storeOutcome({ key: 'fills', targeted: true, before: 1, deleted: 1, after: 0 })],
    positionBasis: 'import-off', sealMode: 'import-off', boundaryBasis: 'import-off', boundaryVerified: false })
  it('title and headline say NOT BROKER VERIFIED — broker import is off', () => {
    render(<EraseLock reason="erased-elsewhere" receipt={receipt} />)
    const h = screen.getByRole('heading', { level: 2 })
    expect(h.textContent).toMatch(/^Erased · NOT BROKER VERIFIED — broker import is off/)
    expect(document.body.textContent).not.toMatch(/rests on your statement/)
    expect(headline(receipt)).toMatch(/NOT BROKER VERIFIED/)
  })
})

describe('fin LOW-2: a resumed reset names the first (full) backup', () => {
  it('the receipt keeps the server\'s first backup next to the resume\'s', () => {
    const r = buildReceipt({ eraseId: 'erase-0011223344556677', mode: 'all', startedAt: 't0', finishedAt: 't1', stores: [storeOutcome({ key: 'journal', targeted: true, before: 2, deleted: 2, after: 0 })], sealMode: 'import-off', boundaryBasis: 'import-off',
      backup: { sha256: 'b'.repeat(64), counts: { journal: 1, shadow: 0, fills: 0 } }, firstBackup: { sha256: 'a'.repeat(64), counts: { journal: 9, shadow: 2, fills: 4 } } })
    expect(r.firstBackup).toEqual({ sha256: 'a'.repeat(64), counts: { fills: 4, journal: 9, shadow: 2 } })
    expect(r.backup.sha256).toBe('b'.repeat(64))
  })
})

describe('UX M2: a reset today AND no SW-3 window left -> counts optional, not pressed', () => {
  const limits = { maxTrades: 3, maxLosses: 2 }
  const d = disciplineState({ self: {}, broker: { trades: { value: null, status: 'unavailable' }, losses: { value: null, status: 'unavailable' } }, limits, resetToday: true })
  it('window still open: pressed (editor open, "Enter today’s counts")', () => {
    const { container } = render(<SessionFlow d={d} limits={limits} tradeDate="2026-10-22" recordCounts={() => true}><span>editor</span></SessionFlow>)
    expect(container.querySelector('details.sflow__edit').open).toBe(true)
    expect(container.textContent).toMatch(/Today's records were erased by a reset, so no stored count for trade date 2026-10-22 is used/)
    expect(container.textContent).not.toMatch(/broker's counts/)
  })
  it('window shut: optional, editor closed, the loss-limit check stays not complete', () => {
    const { container } = render(<SessionFlow d={d} limits={limits} tradeDate="2026-10-22" recordCounts={() => true} windowShut><span>editor</span></SessionFlow>)
    const det = container.querySelector('details.sflow__edit')
    expect(det.open).toBe(false)
    expect(det.querySelector('summary').textContent).toBe('Enter this trade date’s counts (optional now)')
    expect(container.textContent).toMatch(/No SW-3 window remains for trade date 2026-10-22, so no counts are needed now/)
    expect(container.textContent).toMatch(/stays not complete/)
  })
})

describe('fin LOW (003ff54 re-review): the reset backup is read from the SERVER, never a cached copy', () => {
  it('appCloud backs up through readAllForResetBackup, which uses getDocsFromServer', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const read = (p) => fs.readFileSync(path.resolve(process.cwd(), p), 'utf8')
    expect(read('src/erase/appCloud.js')).toMatch(/readAllForExport: \(\) => readAllForResetBackup\(uid\)/)
    expect(read('src/export/firestore.js')).toMatch(/export async function readAllForResetBackup\(uid\) \{[\s\S]*?readCol\(uid, 'journal', true\), readCol\(uid, 'shadow', true\), readCol\(uid, 'fills', true\)/)
    expect(read('src/export/firestore.js')).toMatch(/\(fromServer \? getDocsFromServer : getDocs\)/)
  })
})
