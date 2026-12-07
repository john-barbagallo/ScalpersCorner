// V1.5 post-deploy finding (2026-11-02): the sign-in screen is the first thing the trader reads, so it carries the
// product name, Scalpers Corner — never the old "Trading Cockpit" / "cockpit" wording. Firebase is mocked; nothing signs in.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import path from 'node:path'

vi.mock('../firebase.js', () => ({ auth: {} }))
vi.mock('firebase/auth', () => ({ signInWithEmailAndPassword: vi.fn(), createUserWithEmailAndPassword: vi.fn(), sendEmailVerification: vi.fn(), sendPasswordResetEmail: vi.fn(), signOut: vi.fn() }))
const { default: Login } = await import('./Login.jsx')

afterEach(() => { cleanup() })

describe('sign-in branding', () => {
  it('the sign-in screen names Scalpers Corner and never the cockpit', () => {
    const { container } = render(<Login />)
    expect(container.querySelector('.auth-title').textContent).toBe('Scalpers Corner')
    expect(container.textContent).not.toMatch(/cockpit/i)
  })
  it('the page title is Scalpers Corner', () => {
    const html = readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8')
    expect(html).toMatch(/<title>Scalpers Corner<\/title>/)
  })
})
