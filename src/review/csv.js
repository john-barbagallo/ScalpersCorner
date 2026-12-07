// Trade Review Lab — RFC 4180 CSV reader. PURE (no DOM, no network).
//
// Handles quoted fields, escaped quotes (""), commas and line breaks inside quotes, CRLF / LF / CR line
// endings, a leading UTF-8 BOM and blank cells. Every record keeps the PHYSICAL line number it started on so
// an import error can point the owner at the exact row in the file. Nothing is coerced here — every field stays a
// string; typed parsing (money, prices, timestamps) is the report contract's job (performance.js).

// -> { records: [{ line, fields, text }], blankLines: [line], error: null | { line, message } }
// `text` is the record's original source text (without its line terminator) — kept for provenance.
export function parseCsv(input) {
  let s = String(input ?? '')
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1) // UTF-8 BOM

  const records = []
  const blankLines = []
  let fields = []
  let field = ''
  let quoted = false // inside a quoted field
  let wasQuoted = false // current field started with a quote (a stray char after the closing quote is an error)
  let line = 1 // physical line of the current position
  let recLine = 1 // physical line the current record started on
  let recStart = 0 // offset of the current record's first char

  const endRecord = (endOffset) => {
    fields.push(field)
    const text = s.slice(recStart, endOffset)
    if (fields.length === 1 && fields[0] === '' && !wasQuoted) blankLines.push(recLine)
    else records.push({ line: recLine, fields, text })
    fields = []
    field = ''
    wasQuoted = false
  }

  let i = 0
  while (i < s.length) {
    const ch = s[i]
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 2; continue } // escaped quote
        quoted = false
        i++
        const nx = s[i]
        if (nx !== undefined && nx !== ',' && nx !== '\r' && nx !== '\n') {
          return { records, blankLines, error: { line, message: 'unexpected character after a closing quote' } }
        }
        continue
      }
      if (ch === '\n' || (ch === '\r' && s[i + 1] !== '\n')) line++
      field += ch
      i++
      continue
    }
    if (ch === '"') {
      if (field !== '') return { records, blankLines, error: { line, message: 'a quote appears inside an unquoted field' } }
      quoted = true
      wasQuoted = true
      i++
      continue
    }
    if (ch === ',') { fields.push(field); field = ''; wasQuoted = false; i++; continue }
    if (ch === '\r' || ch === '\n') {
      endRecord(i)
      i += ch === '\r' && s[i + 1] === '\n' ? 2 : 1
      line++
      recLine = line
      recStart = i
      continue
    }
    field += ch
    i++
  }
  if (quoted) return { records, blankLines, error: { line: recLine, message: 'unterminated quoted field (file ends inside quotes)' } }
  // final record (no trailing newline); a file ending with a newline leaves nothing pending
  if (field !== '' || fields.length > 0 || wasQuoted) endRecord(s.length)
  return { records, blankLines, error: null }
}
