// Trade Review Lab — display formatting (cents in, strings out). No logic.

// built once: toLocaleString(locale, options) constructs a new formatter on every call (identical output)
const USD2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const usd = (cents, { sign = true } = {}) => {
  if (cents == null || !Number.isFinite(cents)) return '—'
  const abs = USD2.format(Math.abs(cents) / 100)
  if (cents < 0) return `-$${abs}`
  return `${sign && cents > 0 ? '+' : ''}$${abs}`
}
export const pct = (v, digits = 0) => (v == null || !Number.isFinite(v) ? '—' : `${(v * 100).toFixed(digits)}%`)
export const num = (v, digits = 2) => (v == null || !Number.isFinite(v) ? '—' : v.toFixed(digits))
// minutes -> "45s" · "8.0 min" · "15 h 15 min" · "5 d 2 h" (an hour or more reads in hours / days)
export const mins = (v) => {
  if (v == null || !Number.isFinite(v)) return '—'
  if (v < 1) return `${Math.round(v * 60)}s`
  if (v < 60) return `${v.toFixed(1)} min`
  const total = Math.round(v)
  const d = Math.floor(total / 1440), h = Math.floor((total % 1440) / 60), m = total % 60
  if (d) return h ? `${d} d ${h} h` : `${d} d`
  return m ? `${h} h ${m} min` : `${h} h`
}
// an average shown as a count: 3 -> "3", 2.5 -> "2.5"
export const avgCount = (v) => (v == null || !Number.isFinite(v) ? '—' : Number.isInteger(v) ? String(v) : v.toFixed(1))
export const tone = (cents) => (cents == null ? '' : cents > 0 ? 'lab-pos' : cents < 0 ? 'lab-neg' : '')
