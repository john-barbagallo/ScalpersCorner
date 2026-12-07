// "Dates covered" says where the history lives: on this device when the device copy works, otherwise only in this tab.
// It must never tell the trader the trades vanish on reload while they are being kept on the device (or the reverse).

import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import CoverageSection from './CoverageSection.jsx'
import { deriveLab } from '../../review/index.js'
import { syntheticState } from '../../test/fixtures/review/fixtures.js'

afterEach(cleanup)

const state = syntheticState()
const { trips } = deriveLab(state)

describe('CoverageSection — where the history lives', () => {
  it('device copy working: "Kept on this device", never "gone on reload"', () => {
    const { container } = render(<CoverageSection state={state} trips={trips} deviceOn />)
    expect(container.textContent).toMatch(/Kept on this device\..*come back on\s+reload/)
    expect(container.textContent).toMatch(/not a cloud backup/)
    expect(container.textContent).not.toMatch(/gone on reload|not a permanent history/)
  })
  it('device copy working but the last save failed: says the latest changes are not saved, never "kept"', () => {
    const { container } = render(<CoverageSection state={state} trips={trips} deviceOn saveFailed />)
    expect(container.textContent).toMatch(/The latest changes are not saved on this device\./)
    expect(container.textContent).not.toMatch(/Kept on this device/)
  })
  it('device copy not working (unavailable, corrupt, conflict...): the tab-only warning', () => {
    const { container } = render(<CoverageSection state={state} trips={trips} />)
    expect(container.textContent).toMatch(/This tab is not a permanent history\..*gone on reload/)
    expect(container.textContent).not.toMatch(/Kept on this device/)
  })
})
