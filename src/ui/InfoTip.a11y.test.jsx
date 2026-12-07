// 2026-11-13 mobile accessibility review: the info pop-up closes on a second tap even though the tap focused the button,
// closes on a pointer tap outside (iOS sends no mouse event for a tap on plain text), and is tied to its button.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { InfoTip } from './InfoTip.jsx'

afterEach(cleanup)
describe('InfoTip on touch', () => {
  it('tap opens (described by its pop-up); a second tap closes it although the button keeps focus', () => {
    render(<InfoTip label="Session limits" text="3 trades or 2 losing trades per trade date." />)
    const b = screen.getByRole('button', { name: 'Info: Session limits' })
    fireEvent.focus(b); fireEvent.click(b)
    const tip = screen.getByRole('tooltip')
    expect(b.getAttribute('aria-describedby')).toBe(tip.id)
    fireEvent.click(b)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })
  it('a pointer tap outside closes an opened tip', () => {
    render(<div><p>outside</p><InfoTip label="Readiness" text="Worst-of." /></div>)
    fireEvent.click(screen.getByRole('button', { name: 'Info: Readiness' }))
    expect(screen.getByRole('tooltip')).toBeTruthy()
    fireEvent.pointerDown(screen.getByText('outside'))
    fireEvent.blur(screen.getByRole('button', { name: 'Info: Readiness' }))
    expect(screen.queryByRole('tooltip')).toBeNull()
  })
})
