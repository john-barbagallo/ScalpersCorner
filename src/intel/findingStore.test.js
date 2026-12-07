import { describe, it, expect } from 'vitest'
import { readAdopt, adoptRecord, adoptError, adoptionsInScope, adoptKey, planAdoptRestore, applyAdoptRestore, evidenceOf, newAdoptId, ADOPT_MAX } from './findingStore.js'
import { prepareDeviceNotes, parseDeviceNotes, planNotesRestore, applyNotesRestore, restoreIsNoop } from '../backup/deviceNotes.js'
import { eraseDeviceEntries } from '../session/entryStore.js'

const SCOPE = 'u-' + 'a'.repeat(32)
const side = (n, avg) => ({ n, wins: 0, losses: n, scratches: 0, winRate: n ? 0 : null, avgCents: avg, totalCents: Math.round(n * (avg || 0)) })
const item = (over = {}) => ({
  id: newAdoptId(1795400000000), at: 1795400000000, h: 'h-primary', e: null, account: 'Eval A', finding: 'post-loss-quick', title: 'New positions within 5 min of a losing close',
  ruleKey: 'loss', versionId: 'gv-abc123', change: 'add', filters: { from: null, to: null, root: null, setup: null },
  evidence: { engine: 'FINDINGS-1', group: side(13, -2500), rest: side(39, 1500), uncertain: 0, tripKeys: ['Eval A|ESZ6|1|2'], days: 13, strength: 'repeated' }, ...over,
})

describe('Trading Intelligence V1 — adopted findings store', () => {
  it('seals, reads back, and fails closed on any change', () => {
    const rec = adoptRecord({ items: [item()] })
    expect(readAdopt(rec)).toMatchObject({ invalid: false, items: [expect.objectContaining({ finding: 'post-loss-quick' })] })
    expect(readAdopt(null)).toEqual({ items: [], invalid: false })
    const o = JSON.parse(rec); o.items[0].evidence.group.n = 1 // someone edits the stored evidence
    expect(readAdopt(JSON.stringify(o)).invalid).toBe(true)
    expect(readAdopt('{not json').invalid).toBe(true)
    expect(adoptKey(SCOPE)).toBe(`tc-adopt-${SCOPE}`)
    expect(adoptKey('nope')).toBeNull()
  })

  it('validates strictly: unknown fields, a finding that maps to no rule, malformed evidence', () => {
    expect(adoptError({ items: [item()] })).toBeNull()
    expect(adoptError({ items: [item({ extra: 1 })] })).toMatch(/malformed/)
    expect(adoptError({ items: [item({ finding: 'time-window' })] })).toMatch(/malformed/) // no rule type: never adoptable
    expect(adoptError({ items: [item({ evidence: { ...item().evidence, tripKeys: 'x' } })] })).toMatch(/malformed/)
    expect(adoptError({ items: [item({ endedAt: 1 })] })).toMatch(/malformed/) // ended before it started
    const one = item(); expect(adoptError({ items: [one, item({ id: one.id })] })).toMatch(/repeats an id/)
    expect(adoptError({ items: Array.from({ length: ADOPT_MAX + 1 }, (_, i) => item({ id: `fa-x${String(i).padStart(6, '0')}` })) })).toMatch(/at most/)
  })

  it('keeps each account history and evaluation apart', () => {
    const a = item({ id: 'fa-aaaaaa', h: 'h-primary' }), b = item({ id: 'fa-bbbbbb', h: 'h-other' }), c = item({ id: 'fa-cccccc', h: null, e: 'e-1234567890abcdef' })
    expect(adoptionsInScope([a, b, c], { historyId: 'h-primary' }).map((x) => x.id)).toEqual(['fa-aaaaaa'])
    expect(adoptionsInScope([a, b, c], { historyId: null, evalId: 'e-1234567890abcdef', mode: 'workspace' }).map((x) => x.id)).toEqual(['fa-cccccc'])
    expect(adoptionsInScope([a, b, c], { historyId: null, evalId: 'e-other', mode: 'workspace' })).toEqual([])
  })

  it('keeps the finding’s own evidence, capped', () => {
    const f = { group: { ...side(3, -1), extra: 9 }, rest: side(5, 2), uncertain: 2, tripKeys: Array.from({ length: 900 }, (_, i) => `k${i}`), strength: { level: 'observed', days: 3 } }
    const ev = evidenceOf(f, 'FINDINGS-1')
    expect(ev.group).toEqual(side(3, -1))
    expect(ev.tripKeys.length).toBe(500)
    expect(ev).toMatchObject({ uncertain: 2, days: 3, strength: 'observed' })
  })

  it('backs up in the Daily notes file and restores additively (another sign-in’s never added)', () => {
    const it1 = item()
    const prep = prepareDeviceNotes({ dayNotes: {}, flatChecks: {}, discipline: null, adoptions: { items: [it1], owner: SCOPE } }, { createdAt: '2026-11-22T12:00:00.000Z', commit: 'test' })
    expect(prep.error).toBeUndefined()
    expect(prep.counts.findingAdoptions).toBe(1)
    const parsed = parseDeviceNotes(prep.text)
    expect(parsed.adoptions.items).toEqual([it1])
    const local = { dayNotes: {}, flatChecks: {}, discipline: null, scope: SCOPE, adoptions: { items: [], invalid: false } }
    const plan = planNotesRestore(local, parsed)
    expect(plan.adoptions).toMatchObject({ status: 'ok', add: [it1] })
    expect(restoreIsNoop(plan)).toBe(false)
    expect(applyNotesRestore(local, plan).adoptions.items).toEqual([it1])
    // already here -> nothing to do
    const here = { ...local, adoptions: { items: [it1], invalid: false } }
    expect(restoreIsNoop(planNotesRestore(here, parsed))).toBe(true)
    // another sign-in
    expect(planAdoptRestore(local.adoptions, { owner: 'u-' + 'b'.repeat(32), items: [it1] }, { scope: SCOPE }).status).toBe('other-user')
    // an unreadable record here is never written over
    expect(planAdoptRestore({ items: [], invalid: true }, { owner: SCOPE, items: [it1] }, { scope: SCOPE }).status).toBe('local-unreadable')
    expect(applyAdoptRestore({ items: [] }, { status: 'other-user', add: [it1] })).toBeNull()
    // a damaged section refuses the whole file
    const o = JSON.parse(prep.text); o.findingAdoptions.items[0].title = 'changed'
    expect(parseDeviceNotes(JSON.stringify(o)).error).toMatch(/adopted findings/)
  })

  it('is erased with the sign-in’s device records', () => {
    const m = new Map([[`tc-adopt-${SCOPE}`, adoptRecord({ items: [item()] })], ['other', 'x']])
    const storage = { getItem: (k) => (m.has(k) ? m.get(k) : null), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i], get length() { return m.size } }
    eraseDeviceEntries(storage, SCOPE)
    expect(m.has(`tc-adopt-${SCOPE}`)).toBe(false)
    expect(m.get('other')).toBe('x')
  })
})
