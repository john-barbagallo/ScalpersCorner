// Trade Review Lab test helpers. The CSV fixtures are SYNTHETIC (invented fill ids and prices in the exact
// Tradovate Performance format) — the owner's real export is never committed.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parsePerformanceCsv } from '../../../review/performance.js'
import { emptyState, addImport } from '../../../review/store.js'
import { sha256Hex } from '../../../review/sha256.js'

const here = path.dirname(fileURLToPath(import.meta.url))

// Normalised to LF so tests do not depend on git's line-ending conversion; tests add CRLF explicitly.
export const SYNTHETIC_CSV = fs.readFileSync(path.join(here, 'synthetic-performance.csv'), 'utf8').replace(/\r\n?/g, '\n')
export const HEADER = SYNTHETIC_CSV.split('\n')[0]
export const BODY = SYNTHETIC_CSV.split('\n').slice(1).filter(Boolean)
export const toCsv = (rows, eol = '\n') => [HEADER, ...rows].join(eol) + eol

export const OPTS = { accountLabel: 'Eval A', timeZone: 'America/New_York' }

export function parse(text, opts = {}) {
  const importId = sha256Hex(text)
  return parsePerformanceCsv(text, { importId, fileName: opts.fileName || 'perf.csv', ...OPTS, ...opts })
}

export function importText(state, text, opts = {}) {
  const meta = { importId: sha256Hex(text), fileName: opts.fileName || 'perf.csv', ...OPTS, ...opts }
  const parsed = parsePerformanceCsv(text, meta)
  return { ...addImport(state, parsed, meta), parsed }
}

export const syntheticState = () => importText(emptyState(), SYNTHETIC_CSV).state

// One Performance row. prices as strings exactly as written.
export function row({ sym = 'ESH6', buy, sell, qty = 1, bp, sp, pnl, bt, st, dur = '1min 0sec' }) {
  return [sym, '-2', '0', '0.25', buy, sell, qty, bp, sp, pnl, bt, st, dur].join(',')
}

// The synthetic CSV bracketed by one earlier and one later trade per contract (ES and MES), so every original trade is
// INSIDE the imported period (not at its edge) — what a wider export looks like. SYNTHETIC ids 9000000002xx.
export const BRACKET_ROWS = {
  before: [
    row({ sym: 'ESH6', buy: '900000000201', sell: '900000000202', bp: '4990.00', sp: '4991.00', pnl: '$50.00', bt: '03/02/2026 09:40:00', st: '03/02/2026 09:45:00' }),
    row({ sym: 'MESH6', buy: '900000000203', sell: '900000000204', bp: '4990.00', sp: '4991.00', pnl: '$5.00', bt: '03/02/2026 09:41:00', st: '03/02/2026 09:46:00' }),
  ],
  after: [
    row({ sym: 'ESH6', buy: '900000000205', sell: '900000000206', bp: '5060.00', sp: '5061.00', pnl: '$50.00', bt: '03/11/2026 10:00:00', st: '03/11/2026 10:05:00' }),
    row({ sym: 'MESH6', buy: '900000000207', sell: '900000000208', bp: '5060.00', sp: '5061.00', pnl: '$5.00', bt: '03/11/2026 10:01:00', st: '03/11/2026 10:06:00' }),
  ],
}
export const BRACKETED_CSV = toCsv([...BRACKET_ROWS.before, ...BODY, ...BRACKET_ROWS.after])
