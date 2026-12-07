import { describe, it, expect } from 'vitest'
import { classifyImport, noteChip, withThousands, MISSING, FAILURE_HELP } from './copy.js'
import { mins, avgCount } from './format.js'
import { SYNTHETIC_CSV, HEADER, parse } from '../../test/fixtures/review/fixtures.js'

describe('Trade Review Lab copy — import outcomes are told apart', () => {
  it('unreadable, empty, unsupported, invalid rows, no trades, ok', () => {
    expect(classifyImport(null, 'a.csv').kind).toBe('unreadable')
    expect(classifyImport(parse(''), 'a.csv').kind).toBe('empty-file')
    expect(classifyImport(parse('Date,Amount\n1,2\n'), 'a.csv').kind).toBe('unsupported')
    expect(classifyImport(parse(SYNTHETIC_CSV.replace('$200.00', 'two hundred')), 'a.csv').kind).toBe('invalid-rows')
    const none = classifyImport(parse(`${HEADER}\n`), 'a.csv')
    expect(none).toMatchObject({ kind: 'no-trades', level: 'warn' })
    expect(classifyImport(parse(SYNTHETIC_CSV), 'a.csv')).toMatchObject({ kind: 'ok', level: 'ok' })
  })

  it('no failure explanation tells you to edit the broker export to make it reconcile', () => {
    for (const text of Object.values(FAILURE_HELP)) {
      // any mention of editing / changing the file must be a "do not"
      expect(text).not.toMatch(/(?<!not )\b(edit|change|fix) (the|your) (csv|file|export)\b/i)
    }
    expect(FAILURE_HELP['row-pnl']).toMatch(/Do not edit the CSV/)
  })
})

describe('Trade Review Lab copy — formatting', () => {
  it('long durations read in hours and days', () => {
    expect(mins(0.5)).toBe('30s')
    expect(mins(2.5)).toBe('2.5 min')
    expect(mins(60)).toBe('1 h')
    expect(mins(915)).toBe('15 h 15 min')
    expect(mins(7365)).toBe('5 d 2 h')
    expect(mins(2880)).toBe('2 d')
    expect(mins(null)).toBe(MISSING.none)
  })

  it('averages shown as counts drop a needless decimal', () => {
    expect(avgCount(3)).toBe('3')
    expect(avgCount(2.5)).toBe('2.5')
  })

  it('core detail money gets thousands separators, nothing else changes', () => {
    expect(withThousands('rows $2430.00 · round trips $2430.00')).toBe('rows $2,430.00 · round trips $2,430.00')
    expect(withThousands('file says $360.00')).toBe('file says $360.00')
    expect(withThousands('-$12345.50')).toBe('-$12,345.50')
  })

  it('long per-row notes become short chips with the full sentence kept', () => {
    const long = 'first trade of this contract in the data — if a position was open at the export start, it may be truncated'
    expect(noteChip(long)).toEqual({ label: 'export start', title: long })
    expect(noteChip('line 7: same-second lot, direction from fill-id order').label).toBe('same-second fill (line 7)')
    expect(noteChip('2 entries')).toEqual({ label: '2 entries', title: '2 entries' })
  })
})
