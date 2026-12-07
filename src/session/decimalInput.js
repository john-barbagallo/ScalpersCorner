// SC-R1.8 — the one reading of a typed price, distance or count (audit SC-031). PURE. A text that could mean two numbers is
// refused with both readings; nothing is rounded, clamped or guessed. Money amounts have their own readers (parseEntry,
// parseUsd, readBudget), where a comma can only be a thousands separator.

const PLAIN = /^(?:\d{1,9}(?:\.\d{0,6})?|\.\d{1,6})$/
const GROUPED = /^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d{0,6})?$/ // 6,000 | 1,234,567.5
const COMMA = /^\d{0,9},\d{1,6}$/ // a decimal comma: 0,25 | 5801,25

// -> { status: 'empty' | 'ambiguous' | 'grouped' | 'invalid' } | { status: 'ok', value }
export function readDecimal(text) {
  const t = text == null ? '' : String(text).trim()
  if (t === '') return { status: 'empty' }
  if (PLAIN.test(t)) return { status: 'ok', value: Number(t) }
  const grouped = GROUPED.test(t), comma = COMMA.test(t)
  if (grouped && comma) return { status: 'ambiguous' } // one group of three and no point: 6,000
  if (grouped) return { status: 'grouped' } // 6,000.25: clear, but a grouped price or stop was never accepted here (v32-risk-declaration.test.jsx)
  if (comma) return { status: 'ok', value: Number(t.replace(',', '.')) }
  return { status: 'invalid' }
}

// whole numbers (contracts, ticks) -> number | NaN
export function readWhole(text) {
  const t = text == null ? '' : String(text).trim()
  return /^\d{1,9}$/.test(t) ? Number(t) : NaN
}

// what is wrong with a typed number, in words | null when it reads (or is empty)
export function decimalProblem(text) {
  const r = readDecimal(text), t = text == null ? '' : String(text).trim()
  if (r.status === 'ambiguous') return `“${t}” could mean ${t.replace(',', '')} or ${t.replace(',', '.')}. Type it without the comma.`
  if (r.status === 'grouped') return `Type “${t}” without the thousands comma: ${t.replace(/,/g, '')}.`
  return r.status === 'invalid' ? `“${t}” is not a number like 5801.25.` : null
}
