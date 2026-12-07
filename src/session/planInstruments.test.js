// Session plan instrument (pcplan 2026-11-20): the saved plan's instrument is any instrument-registry root — a label
// only. The client list is DERIVED from the registry, and firestore.rules validPlan lists exactly the same roots (pinned
// here so the two can never drift). docs/cockpit2/SESSION_PLAN_INSTRUMENTS.md.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { ROOTS, INSTRUMENTS } from '../instruments/registry.js'
import { PLAN_INSTRUMENTS, LEGACY_PLAN_INSTRUMENTS, validatePlan, planInstrumentLabel, planInstrumentGroups, isPlanInstrument } from './declaration.js'
import { planPatch } from './sessionDoc.js'

describe('PLAN_INSTRUMENTS is the registry', () => {
  it('derived from the registry (same array, same order, all 16 roots)', () => {
    expect(PLAN_INSTRUMENTS).toBe(ROOTS)
    expect(PLAN_INSTRUMENTS).toHaveLength(16)
    expect([...PLAN_INSTRUMENTS].sort()).toEqual(Object.keys(INSTRUMENTS).sort())
    expect(Object.isFrozen(PLAN_INSTRUMENTS)).toBe(true)
  })
  it('the legacy pair is still a subset (old documents stay valid)', () => {
    expect(LEGACY_PLAN_INSTRUMENTS).toEqual(['MES', 'ES'])
    for (const r of LEGACY_PLAN_INSTRUMENTS) expect(PLAN_INSTRUMENTS).toContain(r)
  })
  it('firestore.rules validPlan enum lists exactly the registry roots (no drift)', () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8')
    const fn = /function validPlan\(p\) \{[\s\S]*?\n {4}\}/.exec(rules)
    expect(fn).toBeTruthy()
    const m = /p\.get\('instrument', null\) in \[([^\]]*)\]/.exec(fn[0])
    expect(m).toBeTruthy()
    const listed = m[1].split(',').map((x) => x.trim().replace(/^'|'$/g, ''))
    expect(listed).toEqual([...ROOTS])
  })
})

describe('validatePlan: every root accepted, anything else refused', () => {
  it('accepts each of the 16 roots, unchanged', () => {
    for (const r of ROOTS) {
      const v = validatePlan({ note: 'n', instrument: r, balance: '' })
      expect(v.ok).toBe(true)
      expect(v.value.instrument).toBe(r)
      expect(planPatch(v.value).plan.instrument).toBe(r)
    }
  })
  it('existing ES / MES plans validate exactly as before', () => {
    expect(validatePlan({ note: ' two setups ', instrument: 'ES', balance: '50,000' }).value).toEqual({ note: 'two setups', instrument: 'ES', balanceCents: 5000000 })
    expect(validatePlan({ instrument: 'MES' }).value).toEqual({ note: '', instrument: 'MES', balanceCents: null })
    expect(validatePlan({ instrument: '' }).value.instrument).toBeNull()
    expect(validatePlan({ instrument: null }).value.instrument).toBeNull()
  })
  it('refuses unknown roots, case / whitespace variants, contract symbols and non-strings', () => {
    for (const bad of ['ZB', 'es', 'Es', 'ES ', ' ES', 'MESZ6', 'ESH27', 'S&P', 'nq', '6E', 'BTC', 42, true, {}, ['ES']]) {
      const v = validatePlan({ instrument: bad })
      expect(v.ok, String(bad)).toBe(false)
      expect(v.errors.instrument).toMatch(/Choose a contract from the list/)
    }
  })
  it('isPlanInstrument', () => {
    expect(isPlanInstrument('MNG')).toBe(true)
    expect(isPlanInstrument('ZB')).toBe(false)
    expect(isPlanInstrument(undefined)).toBe(false)
  })
})

describe('labels and groups (registry names; unknown shown as stored)', () => {
  it('a known root reads "ROOT — registry name"', () => {
    expect(planInstrumentLabel('ES')).toBe('ES — E-mini S&P 500')
    expect(planInstrumentLabel('MNQ')).toBe('MNQ — Micro E-mini Nasdaq-100')
    for (const r of ROOTS) expect(planInstrumentLabel(r)).toBe(`${r} — ${INSTRUMENTS[r].name}`)
  })
  it('an unknown stored value is shown as stored, never guessed, never a crash', () => {
    expect(planInstrumentLabel('ZB')).toBe('ZB')
    expect(planInstrumentLabel('es')).toBe('es')
    expect(planInstrumentLabel(7)).toBe('7')
    expect(planInstrumentLabel('toString')).toBe('toString') // no prototype lookups
    expect(planInstrumentLabel(null)).toBe('')
    expect(planInstrumentLabel('')).toBe('')
  })
  it('groups by market in registry order, covering every root once', () => {
    const g = planInstrumentGroups()
    expect(g.map((x) => x.label)).toEqual(['S&P 500', 'Nasdaq-100', 'Dow Jones', 'Russell 2000', 'Gold', 'Silver', 'WTI crude oil', 'Natural gas'])
    expect(g.flatMap((x) => x.roots.map((r) => r.value))).toEqual([...ROOTS])
  })
})
