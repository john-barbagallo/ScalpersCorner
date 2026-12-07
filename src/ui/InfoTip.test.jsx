import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { InfoTip } from './InfoTip.jsx'

// Real render confirmation (jsdom): the popover actually mounts on hover AND click,
// shows the label + text, and is dismissable. This is what the old native title="" hint
// could not guarantee.
afterEach(cleanup)

describe('InfoTip — real popover', () => {
  it('is hidden until interacted with', () => {
    render(<InfoTip text="Current price (last trade)." label="Close" />)
    expect(screen.queryByRole('tooltip')).toBeNull()
    expect(screen.getByRole('button')).toBeInTheDocument() // the ⓘ
  })

  it('shows on hover and hides on mouse leave', () => {
    render(<InfoTip text="the VWAP line" label="VWAP" />)
    const btn = screen.getByRole('button')
    fireEvent.mouseEnter(btn)
    expect(screen.getByRole('tooltip')).toHaveTextContent('the VWAP line')
    fireEvent.mouseLeave(btn)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('click locks it open (persists through hover-out) with label + body', () => {
    render(<InfoTip text="highest-volume price" label="POC" />)
    const btn = screen.getByRole('button')
    fireEvent.click(btn)
    const tip = screen.getByRole('tooltip')
    expect(tip).toHaveTextContent('POC')
    expect(tip).toHaveTextContent('highest-volume price')
    fireEvent.mouseEnter(btn)
    fireEvent.mouseLeave(btn)
    expect(screen.getByRole('tooltip')).toBeInTheDocument() // still open (click-locked)
  })

  it('Escape closes a click-locked tip', () => {
    render(<InfoTip text="ATR in points" label="ATR" />)
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('outside click dismisses it', () => {
    render(
      <div>
        <InfoTip text="value area high" label="VAH" />
        <span data-testid="outside">elsewhere</span>
      </div>,
    )
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    fireEvent.mouseDown(screen.getByTestId('outside'))
    expect(screen.queryByRole('tooltip')).toBeNull()
  })
})

describe('InfoTip — Escape always dismisses (keyboard focus included)', () => {
  it('a tip shown by keyboard focus closes on Escape while focus stays on the button', () => {
    render(<InfoTip text="help text" label="Focus" />)
    const btn = screen.getByRole('button', { name: 'Info: Focus' })
    fireEvent.focus(btn)
    expect(screen.getByRole('tooltip')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).toBeNull()
  })
  it('a click-locked tip closes on Escape too', () => {
    render(<InfoTip text="help text" label="Stress" />)
    const btn = screen.getByRole('button', { name: 'Info: Stress' })
    fireEvent.click(btn)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).toBeNull()
  })
})
