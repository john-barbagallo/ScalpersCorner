import { describe, it, expect } from 'vitest'
import { stepStates, initialStep, readinessBlockers, outstandingActions, windowTone, readSavedStep, saveStep, nextStepKey, prevStepKey } from './guidedCheck.js'
import { readinessGate } from '../engine/gates.js'

const gates = (o) => ({ readiness: { state: 'pass', missing: [] }, volatility: { state: 'pass', missing: [] }, lossLimit: { state: 'pass', missing: [] }, window: { state: 'pass', missing: [] }, ...o })
const chk = (o, state = 'complete') => ({ state, gates: gates(o), steps: { size: { state: 'info', available: false, text: 'optional ATR-based size suggestion unavailable' } } })

describe('guidedCheck — display only', () => {
  it('opens on the first step still waiting for input; never on optional sizing', () => {
    expect(initialStep(chk({ readiness: { state: 'incomplete', missing: ['focus'] } }))).toBe('mindset')
    expect(initialStep(chk({ volatility: { state: 'incomplete', missing: ['vix'] } }))).toBe('conditions')
    expect(initialStep(chk({ lossLimit: { state: 'incomplete', missing: ['counts'] } }))).toBe('discipline')
    expect(initialStep(chk({ readiness: { state: 'fail', missing: [] } }))).toBe('summary')
    expect(initialStep(chk({}))).toBe('summary')
  })

  it('a window that has not opened is a wait, never "passed"; the counts lead when they fail or are missing', () => {
    expect(windowTone('before')).toBe('wait')
    expect(windowTone('after')).toBe('fail')
    expect(windowTone('open')).toBe('pass')
    expect(stepStates(chk({ window: { state: 'fail', missing: [] } }), 'before').discipline).toEqual({ tone: 'wait', word: 'Window not open yet' })
    expect(stepStates(chk({ window: { state: 'fail', missing: [] }, lossLimit: { state: 'incomplete', missing: ['counts'] } }), 'before').discipline.tone).toBe('incomplete')
    expect(stepStates(chk({ window: { state: 'fail', missing: [] }, lossLimit: { state: 'fail', missing: [] } }), 'before').discipline.tone).toBe('fail')
    expect(stepStates(chk({ readiness: { state: 'incomplete', missing: ['focus'] } })).mindset).toEqual({ tone: 'incomplete', word: 'Not complete' })
  })

  it('readiness blockers are read from the engine gate’s own reason, at every threshold', () => {
    expect(readinessBlockers(readinessGate({ focus: 7, stress: 3, sleep: 7 }))).toEqual([])
    expect(readinessBlockers(readinessGate({ focus: 4, stress: 7, sleep: 9 })).map((b) => b.key)).toEqual(['focus', 'stress'])
    expect(readinessBlockers(readinessGate({ focus: 9, stress: 9, sleep: 1 }))[1].text).toBe('Stress 9 — 7 or higher fails readiness')
    expect(readinessBlockers(readinessGate({ focus: null, stress: null, sleep: 4 }))).toEqual([{ key: 'sleep', label: 'Sleep', value: 4, text: 'Sleep 4 — 4 or lower fails readiness' }])
  })

  it('outstanding actions name each missing input and every block; an active restriction is always listed', () => {
    const c = chk({ readiness: { state: 'incomplete', missing: ['focus', 'sleep'] }, lossLimit: { state: 'pass', missing: [] } }, 'incomplete')
    const acts = outstandingActions({ check: c, result: { gates: {} }, windowStatus: 'open', restrictionActive: true })
    expect(acts.map((a) => a.text)).toEqual(['Rate Focus and Sleep', 'Daily limit reached — no more trades until the 18:00 ET roll'])
    expect(outstandingActions({ check: chk({ window: { state: 'fail', missing: [] } }, 'failed'), result: { gates: {} }, windowStatus: 'before' })[0]).toMatchObject({ kind: 'wait', step: 'discipline' })
  })

  it('the remembered step is per scope key and trade date, and only a known step', () => {
    const mem = new Map(); const st = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) }
    saveStep('2026-10-14', 'discipline', 'tc-sc-step-u-x', st)
    expect(readSavedStep('2026-10-14', 'tc-sc-step-u-x', st)).toBe('discipline')
    expect(readSavedStep('2026-10-15', 'tc-sc-step-u-x', st)).toBeNull()
    expect(readSavedStep('2026-10-14', null, st)).toBeNull()
    saveStep('2026-10-14', 'bogus', 'tc-sc-step-u-x', st)
    expect(readSavedStep('2026-10-14', 'tc-sc-step-u-x', st)).toBe('discipline')
    st.setItem('tc-sc-step-u-x', '{oops')
    expect(readSavedStep('2026-10-14', 'tc-sc-step-u-x', st)).toBeNull()
  })

  it('step order (V3.1): mindset → conditions → size (optional) → discipline → summary', () => {
    expect(nextStepKey('conditions')).toBe('size')
    expect(nextStepKey('size')).toBe('discipline')
    expect(nextStepKey('discipline')).toBe('summary')
    expect(prevStepKey('discipline')).toBe('size')
    expect(prevStepKey('size')).toBe('conditions')
    expect(nextStepKey('summary')).toBe('summary')
    expect(prevStepKey('mindset')).toBe('mindset')
  })
})
