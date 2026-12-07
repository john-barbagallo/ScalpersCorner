import { describe, it, expect } from 'vitest'
import { parseCsv } from './csv.js'

const fields = (r) => r.records.map((x) => x.fields)

describe('parseCsv — RFC 4180', () => {
  it('splits plain records and keeps line numbers + source text', () => {
    const r = parseCsv('a,b\n1,2\n')
    expect(r.error).toBeNull()
    expect(fields(r)).toEqual([['a', 'b'], ['1', '2']])
    expect(r.records.map((x) => x.line)).toEqual([1, 2])
    expect(r.records[1].text).toBe('1,2')
  })

  it('handles quoted commas, escaped quotes and blank cells', () => {
    const r = parseCsv('x,"$1,575.00","say ""hi""",,""\n')
    expect(fields(r)).toEqual([['x', '$1,575.00', 'say "hi"', '', '']])
  })

  it('handles CRLF, lone CR and a missing final newline identically', () => {
    const want = [['a', 'b'], ['1', '2'], ['3', '4']]
    expect(fields(parseCsv('a,b\r\n1,2\r\n3,4\r\n'))).toEqual(want)
    expect(fields(parseCsv('a,b\r1,2\r3,4'))).toEqual(want)
    expect(fields(parseCsv('a,b\n1,2\n3,4'))).toEqual(want)
  })

  it('keeps a line break inside quotes and still numbers the next record by physical line', () => {
    const r = parseCsv('a,b\n"multi\nline",2\n3,4\n')
    expect(fields(r)[1]).toEqual(['multi\nline', '2'])
    expect(r.records[2].line).toBe(4)
  })

  it('strips a UTF-8 BOM', () => {
    expect(fields(parseCsv('﻿symbol,qty\nES,1\n'))[0]).toEqual(['symbol', 'qty'])
  })

  it('reports blank lines instead of turning them into records', () => {
    const r = parseCsv('a\n\n1\n')
    expect(fields(r)).toEqual([['a'], ['1']])
    expect(r.blankLines).toEqual([2])
  })

  it('rejects an unterminated quote and a stray character after a closing quote', () => {
    expect(parseCsv('a,"open\n1,2').error.message).toMatch(/unterminated/)
    expect(parseCsv('a,"x"y\n').error.message).toMatch(/after a closing quote/)
    expect(parseCsv('a,b"c\n').error.message).toMatch(/inside an unquoted field/)
  })

  it('empty input -> no records', () => {
    expect(parseCsv('').records).toEqual([])
  })
})
