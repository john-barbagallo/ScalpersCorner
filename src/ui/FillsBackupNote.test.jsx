import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import FillsBackupNote from './FillsBackupNote.jsx'

afterEach(cleanup)

describe('FillsBackupNote — persistence-health chip (E.5.2)', () => {
  it('HEALTHY: shows the recent backed-up count, no alarm', () => {
    const { container } = render(<FillsBackupNote fillsStore={{ count: 12, ok: true }} />)
    expect(screen.getByText('12')).toBeTruthy()
    expect(screen.getByText(/fills backed up/i)).toBeTruthy()
    expect(container.querySelector('.fills-backup--bad')).toBeNull()
  })
  it('FAILING: loud warning that fills are NOT backing up + that trips can still expire', () => {
    const { container } = render(<FillsBackupNote fillsStore={{ count: 0, ok: false }} />)
    expect(screen.getByText(/NOT backing up/i)).toBeTruthy()
    expect(screen.getByText(/unconfirmed trips can still expire/i)).toBeTruthy()
    expect(container.querySelector('.fills-backup--bad')).toBeTruthy()
  })
  it('renders nothing when fillsStore is absent (older server / not wired) — no false pulse', () => {
    const { container } = render(<FillsBackupNote fillsStore={undefined} />)
    expect(container.firstChild).toBeNull()
  })
})
