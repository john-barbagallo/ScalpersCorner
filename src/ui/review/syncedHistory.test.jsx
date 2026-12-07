// SC-019 — no sentence says "device only" about a synced history, and nothing changes for one that is not synced.
import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { SyncedHistory } from './syncedHistory.js'
import { BackupOverview } from '../DeviceBackup.jsx'
import WelcomePanel from '../onboarding/WelcomePanel.jsx'
import CoverageSection from './CoverageSection.jsx'
import TradeReviewLab from './TradeReviewLab.jsx'
import { rich } from '../../test/fixtures/cloudHistory.js'
import { deriveLab } from '../../review/index.js'

afterEach(cleanup)
const shown = (synced, el) => { const r = render(<SyncedHistory.Provider value={synced}>{el}</SyncedHistory.Provider>); const t = r.container.textContent; cleanup(); return t }
const DEVICE_ONLY = /on this device only|not uploaded|nothing is uploaded|nothing uploaded|copies are not sent anywhere|not a cloud backup|None of them are in the history files or the cloud/i
const cases = [
  ['the backup overview', () => <BackupOverview />, /This browser’s copies are not sent anywhere/, /cloud sync is set up for your current history/],
  ['the welcome steps', () => <WelcomePanel mode="welcome" />, /it is not uploaded/, /cloud sync sends its trades to your cloud copy while it runs/],
  ['the coverage note', () => { const s = rich(); return <CoverageSection state={s} trips={deriveLab(s).trips} deviceOn /> }, /Not a cloud backup/, /Cloud sync is set up for it/],
  ['the Lab', () => <TradeReviewLab embedded defaultOpen />, /nothing uploaded|not a cloud backup|nothing is uploaded/i, /cloud copy/],
]
describe('where a history is kept', () => {
  it('an archived history with a cloud copy: the copy is said, not that it syncs; nothing says it is up to date', () => {
    const s = rich(), t = shown('archived', <CoverageSection state={s} trips={deriveLab(s).trips} deviceOn />)
    expect(t).toMatch(/A cloud copy was made of it/); expect(t).not.toMatch(DEVICE_ONLY); expect(t).not.toMatch(/sync is set up/)
    for (const [, el] of cases) expect(shown(true, el())).not.toMatch(/sync is on|and in your cloud copy|trades sync to/i)
  })
  for (const [name, el, plain, synced] of cases) {
    it(`${name}: unchanged when not synced, never "device only" when synced`, () => {
      expect(shown(false, el())).toMatch(plain)
      const t = shown(true, el())
      expect(t).toMatch(synced); expect(t).not.toMatch(DEVICE_ONLY)
    })
  }
})
