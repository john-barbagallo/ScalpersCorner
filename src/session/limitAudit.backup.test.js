// Weekly Review V1 evidence protection: the Session Check limit history (limitAudit.js) rides in the Daily notes &
// discipline file as an OPTIONAL section. SYNTHETIC events only. Round trip, tamper, older files, additive restore with
// today held, another sign-in refused, the sealed record readable by the live store.
import { describe, it, expect } from 'vitest'
import { prepareDeviceNotes, parseDeviceNotes, planNotesRestore, applyNotesRestore, restoreIsNoop } from '../backup/deviceNotes.js'
import { readAudit, auditRecord, planAuditRestore, AUDIT_MAX_EVENTS } from './limitAudit.js'
import { emptyDiscipline } from '../discipline/disciplineStore.js'

const SCOPE = 'u-' + 'a'.repeat(32), OTHER = 'u-' + 'b'.repeat(32)
const META = { createdAt: '2026-11-20T23:00:00Z', commit: 'test' }
const at = (d, h = 15) => Date.parse(`${d}T${String(h).padStart(2, '0')}:00:00Z`)
const reached = (d) => ({ tradeDate: d, kind: 'reached', atMs: at(d), trades: 3, losses: 2 })
const correction = (d) => ({ tradeDate: d, kind: 'correction', atMs: at(d, 16), trades: 3, losses: 2, corrected: { trades: 2, losses: 1 }, note: 'Synthetic: one trade was typed twice by mistake.' })
const EVENTS = [reached('2026-11-17'), correction('2026-11-17'), reached('2026-11-19')]
const base = { dayNotes: {}, flatChecks: {}, discipline: emptyDiscipline() }
const local = (events = [], today = '2026-11-21') => ({ ...base, scope: SCOPE, today, limitHistory: { events, invalid: false } })

describe('limit history backup section', () => {
  it('is written, read back and counted; a file without it is unchanged', () => {
    const f = prepareDeviceNotes({ ...base, limitHistory: { events: EVENTS, owner: SCOPE } }, META)
    expect(f.error).toBeUndefined()
    expect(f.counts.limitHistory).toBe(3)
    const p = parseDeviceNotes(f.text)
    expect(p.limitHistory.events).toEqual(EVENTS)
    const none = prepareDeviceNotes(base, META)
    expect(JSON.parse(none.text).limitHistory).toBeUndefined()
    expect(parseDeviceNotes(none.text).limitHistory).toBeNull()
  })

  it('a changed or half-removed section is refused as a whole', () => {
    const o = JSON.parse(prepareDeviceNotes({ ...base, limitHistory: { events: EVENTS, owner: SCOPE } }, META).text)
    const tampered = { ...o, limitHistory: { ...o.limitHistory, events: [{ ...EVENTS[0], trades: 9 }, ...EVENTS.slice(1)] } }
    expect(parseDeviceNotes(JSON.stringify(tampered)).error).toMatch(/checksum mismatch — the limit history/)
    const { limitHistory, ...stripped } = o
    expect(limitHistory).toBeTruthy()
    expect(parseDeviceNotes(JSON.stringify(stripped)).error).toMatch(/names a limit history it does not hold/)
  })

  it('restore is additive; events for today or later are held; the result is a sealed record the live store reads', () => {
    const f = parseDeviceNotes(prepareDeviceNotes({ ...base, limitHistory: { events: [...EVENTS, reached('2026-11-21')], owner: SCOPE } }, META).text)
    const mine = [EVENTS[0]]
    const plan = planNotesRestore(local(mine), f)
    expect(plan.limitHistory).toMatchObject({ status: 'ok', same: 1, today: 1 })
    expect(plan.limitHistory.add).toEqual([EVENTS[1], EVENTS[2]])
    expect(restoreIsNoop(plan)).toBe(false)
    const out = applyNotesRestore(local(mine), plan)
    const back = readAudit(JSON.stringify(out.limitHistory))
    expect(back.invalid).toBe(false)
    expect(back.events).toEqual(EVENTS) // oldest first; nothing on this device changed
    // and the live store keeps appending to it as before
    expect(() => auditRecord(back.events, reached('2026-11-21'), '2026-11-21')).not.toThrow()
    // a second restore of the same file adds nothing
    expect(restoreIsNoop(planNotesRestore(local(EVENTS, '2026-11-25'), parseDeviceNotes(prepareDeviceNotes({ ...base, limitHistory: { events: EVENTS, owner: SCOPE } }, META).text)))).toBe(true)
  })

  it('review L9: an event older than the days this device keeps is not added (it would be pruned later) and is said', () => {
    const old = reached('2026-07-01') // > 90 days before 2026-11-21
    const plan = planAuditRestore({ events: [], invalid: false }, { owner: SCOPE, events: [old, EVENTS[0]] }, { scope: SCOPE, today: '2026-11-21' })
    expect(plan.tooOld).toBe(1)
    expect(plan.add).toEqual([EVENTS[0]])
  })

  it('restoring the same file again and again never duplicates an event, and never removes or changes one on this device', () => {
    const today = '2026-11-21'
    const onlyHere = reached('2026-11-18') // on this device only, not in the file
    const fileText = prepareDeviceNotes({ ...base, limitHistory: { events: EVENTS, owner: SCOPE } }, META).text
    let events = [onlyHere]
    for (let i = 0; i < 3; i++) {
      const plan = planNotesRestore(local(events, today), parseDeviceNotes(fileText))
      const out = applyNotesRestore(local(events, today), plan)
      if (i === 0) expect(plan.limitHistory.add).toHaveLength(3)
      else { expect(plan.limitHistory.add).toHaveLength(0); expect(restoreIsNoop(plan)).toBe(true); expect(out.limitHistory).toBeUndefined() }
      if (out.limitHistory) events = readAudit(JSON.stringify(out.limitHistory)).events
    }
    expect(events).toHaveLength(4)
    expect(new Set(events.map((e) => JSON.stringify(e))).size).toBe(4) // no duplicates
    expect(events).toContainEqual(onlyHere) // nothing on this device removed or changed
    expect(events.filter((e) => JSON.stringify(e) === JSON.stringify(onlyHere))).toHaveLength(1)
  })

  it('an event repeated inside the file itself is added once', () => {
    const plan = planAuditRestore({ events: [], invalid: false }, { owner: SCOPE, events: [EVENTS[0], EVENTS[0], EVENTS[1]] }, { scope: SCOPE, today: '2026-11-21' })
    expect(plan.add).toEqual([EVENTS[0], EVENTS[1]])
    expect(plan.same).toBe(1)
  })

  it('another sign-in’s history, an unreadable local history, or too many events: nothing is added', () => {
    const f = parseDeviceNotes(prepareDeviceNotes({ ...base, limitHistory: { events: EVENTS, owner: OTHER } }, META).text)
    expect(planNotesRestore(local(), f).limitHistory.status).toBe('other-user')
    expect(planAuditRestore({ events: [], invalid: true }, { owner: SCOPE, events: EVENTS }, { scope: SCOPE, today: '2026-11-21' }).status).toBe('local-unreadable')
    const many = Array.from({ length: AUDIT_MAX_EVENTS }, (_, i) => ({ ...reached('2026-11-01'), atMs: at('2026-11-01') + i }))
    expect(planAuditRestore({ events: many, invalid: false }, { owner: SCOPE, events: EVENTS }, { scope: SCOPE, today: '2026-11-21' }).overCap).toBe(true)
  })
})
