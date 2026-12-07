import { describe, it, expect } from 'vitest'
import { emptyState, addImport, setExternal, setDayFee } from './store.js'
import { deriveLab } from './index.js'
import { SYNTHETIC_CSV, BODY, toCsv, importText, parse } from '../test/fixtures/review/fixtures.js'

describe('imports — duplicates, overlaps, conflicts', () => {
  it('the same file twice is a no-op with a notice', () => {
    const first = importText(emptyState(), SYNTHETIC_CSV)
    const again = importText(first.state, SYNTHETIC_CSV)
    expect(again.state).toBe(first.state)
    expect(again.notice.message).toMatch(/already imported/)
  })

  it('overlapping exports union by fill pair: same totals, both imports recorded as sources', () => {
    const a = toCsv(BODY.slice(0, 9), '\n')
    const b = toCsv(BODY.slice(5), '\r\n') // overlaps rows 5..8, different bytes (CRLF) = different file
    let s = importText(emptyState(), a, { fileName: 'mon-wed.csv' }).state
    const r = importText(s, b, { fileName: 'tue-fri.csv' })
    s = r.state
    expect(r.notice.message).toMatch(/4 already imported/)
    expect(Object.keys(s.lots)).toHaveLength(14)
    const d = deriveLab(s)
    expect(d.recon.ok).toBe(true)
    expect(d.trips).toHaveLength(12)
    expect(d.analytics.overview.totalCents).toBe(243000)
    const shared = Object.entries(s.lotImports).filter(([, ids]) => ids.length === 2)
    expect(shared).toHaveLength(4)
  })

  it('an exact repeated row inside one file counts once and is reported', () => {
    const r = importText(emptyState(), toCsv([...BODY, BODY[0]]))
    expect(Object.keys(r.state.lots)).toHaveLength(14)
    expect(r.state.duplicates).toEqual([expect.objectContaining({ line: 16, firstLine: 2 })])
    const d = deriveLab(r.state)
    expect(d.recon.checks.find((c) => c.id === 'duplicates').status).toBe('warn')
  })

  it('the same fill pair with different values is a CONFLICT — never overwritten, blocks analytics', () => {
    const s = importText(emptyState(), SYNTHETIC_CSV).state
    const altered = toCsv([BODY[3].replace('5008.00,$(100.00)', '5008.25,$(87.50)')])
    const r = importText(s, altered, { fileName: 'other.csv' })
    expect(r.state.lots['Eval A::900000000104|900000000105'].sellPrice).toBe(5008)
    expect(r.state.conflicts).toHaveLength(1)
    const d = deriveLab(r.state)
    expect(d.recon.ok).toBe(false)
    expect(d.analytics).toBeNull()
  })

  it('the same fills under a second account label are a conflict (accounts never combined)', () => {
    const s = importText(emptyState(), SYNTHETIC_CSV).state
    const r = importText(s, toCsv(BODY.slice(0, 3)), { accountLabel: 'Other' })
    expect(r.state.conflicts).toHaveLength(3)
    expect(r.state.conflicts[0].reason).toMatch(/under account "Eval A"/)
    expect(deriveLab(r.state).recon.ok).toBe(false)
  })

  it('a rejected parse changes nothing', () => {
    const s = emptyState()
    const parsed = parse('symbol\nES\n')
    const r = addImport(s, parsed, { importId: 'x', fileName: 'bad.csv', ...{ accountLabel: 'A', timeZone: 'UTC' } })
    expect(r.state).toBe(s)
    expect(r.notice.level).toBe('error')
  })

  it('warns when one account is read in two time zones', () => {
    const s = importText(emptyState(), toCsv(BODY.slice(0, 3))).state
    const r = importText(s, toCsv(BODY.slice(3, 5)), { timeZone: 'America/Chicago' })
    expect(r.notice.level).toBe('warn')
    expect(r.notice.message).toMatch(/America\/Chicago/)
  })

  it('external figures and day fees are stored apart from source lots', () => {
    let s = importText(emptyState(), SYNTHETIC_CSV).state
    const lots = s.lots
    s = setExternal(s, { reportFeesCents: 1000 })
    s = setDayFee(s, '2026-03-03', 400)
    expect(s.lots).toBe(lots)
    expect(s.external).toMatchObject({ reportFeesCents: 1000, dayFeesCents: { '2026-03-03': 400 } })
    s = setDayFee(s, '2026-03-03', null)
    expect(s.external.dayFeesCents).toEqual({})
  })
})

describe('fees entered for a day without trades (adversarial review HIGH)', () => {
  it('fails reconciliation, naming the day, instead of silently leaving the fee out of net', () => {
    let s = importText(emptyState(), SYNTHETIC_CSV).state
    s = setDayFee(s, '2026-03-03', 500)
    s = setDayFee(s, '2026-03-05', 500) // no round trip exits on 03-05
    const d = deriveLab(s)
    expect(d.recon.ok).toBe(false)
    expect(d.recon.checks.find((c) => c.id === 'fees-stray').detail).toMatch(/2026-03-05/)
    expect(d.analytics).toBeNull()
    expect(deriveLab(setDayFee(s, '2026-03-05', null)).recon.ok).toBe(true)
  })
})
