import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent } from '@testing-library/react'
import { welcomeMode, onboardKey, readPref } from './onboardingState.js'
import WelcomePanel from '../ui/onboarding/WelcomePanel.jsx'
import { labStorageScope } from '../review/storageScope.js'

afterEach(() => cleanup())
const A = labStorageScope('synthetic-user-a'), B = labStorageScope('synthetic-user-b')

describe('first-run welcome', () => {
  it('shows only for a loaded, empty workspace of THIS sign-in', () => {
    expect(welcomeMode(null, A, null)).toBe('none') // not loaded yet: no flash
    expect(welcomeMode({ scope: B, state: 'empty' }, A, null)).toBe('none') // another sign-in's report
    expect(welcomeMode({ scope: A, state: 'empty' }, A, null)).toBe('welcome')
    expect(welcomeMode({ scope: A, state: 'empty' }, A, 'started')).toBe('welcome')
  })
  it('an existing user with a history never sees it', () => {
    expect(welcomeMode({ scope: A, state: 'has' }, A, null)).toBe('none')
    expect(welcomeMode({ scope: A, state: 'has' }, A, 'skipped')).toBe('none')
  })
  it('skip, resume, first results, done', () => {
    expect(welcomeMode({ scope: A, state: 'empty' }, A, 'skipped')).toBe('resume')
    expect(welcomeMode({ scope: A, state: 'has' }, A, 'started')).toBe('ready')
    expect(welcomeMode({ scope: A, state: 'has' }, A, 'done')).toBe('none')
    expect(welcomeMode({ scope: A, state: 'empty' }, A, 'done')).toBe('none')
  })
  it('the preference key carries the scope digest, never a uid or email', () => {
    expect(onboardKey(A)).toMatch(/^tc-onboard-u-[0-9a-f]{32}$/)
    expect(onboardKey(A)).not.toMatch(/synthetic-user/)
    expect(onboardKey(null)).toBeNull()
    expect(readPref('junk')).toBeNull()
  })
  it('the panel: import first, skip always there, resume in one tap', () => {
    const fn = { onImport: vi.fn(), onSkip: vi.fn(), onResume: vi.fn(), onOpenDashboard: vi.fn(), onDone: vi.fn() }
    const r = render(<WelcomePanel mode="welcome" {...fn} />)
    fireEvent.click(r.getByRole('button', { name: 'Import your first CSV' }))
    fireEvent.click(r.getByRole('button', { name: 'Skip for now' }))
    expect(fn.onImport).toHaveBeenCalledOnce(); expect(fn.onSkip).toHaveBeenCalledOnce()
    r.rerender(<WelcomePanel mode="resume" {...fn} />)
    fireEvent.click(r.getByRole('button', { name: 'Show the getting-started steps' }))
    expect(fn.onResume).toHaveBeenCalledOnce()
    r.rerender(<WelcomePanel mode="ready" {...fn} />)
    fireEvent.click(r.getByRole('button', { name: 'Open the Dashboard' }))
    expect(fn.onOpenDashboard).toHaveBeenCalledOnce()
    r.rerender(<WelcomePanel mode="none" {...fn} />)
    expect(r.container.textContent).toBe('')
  })
})
