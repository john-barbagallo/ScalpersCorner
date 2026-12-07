#!/usr/bin/env node
// OFFLINE candle-pack builder (S5 2026-10-20). Turns SAVED Databento ohlcv-1m responses into a candle pack the Trade
// Review Lab can load (Trade detail -> "Load candle file"). It NEVER fetches, holds no key and makes no network request:
// obtaining the response is a separate, owner-approved step (docs/cockpit2/HISTORICAL_DATA_IMPORT.md). Every record goes
// through the app's own adapter (src/review/candlePack.js databentoToSeries): exact contract via the symbology mappings,
// whole-minute bar-open timestamps inside the request, fixed-point prices on the 0.25 grid, no duplicates.
//
//   node tools/candles/pack-from-response.mjs plan  --request candle-request-ESZ6-2026-10-16.json
//       prints, for each request, the exact parameters to download and the two file names expected next to it
//   node tools/candles/pack-from-response.mjs build --request <file> --dir <folder> --out <pack.json>
//       [--licence "<licence text>"] [--cost <usd quoted>]
//       reads <dir>/req-<i>.ndjson (one JSON record per line) and <dir>/req-<i>.symbology.json for every request i,
//       writes ONE candle pack. Any refused record refuses the whole build (nothing partial is written).
// Keep the saved responses and the pack OUTSIDE Git, under the licence terms.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { databentoToSeries, buildCandlePack, REQUEST_KIND, DATASET } from '../../src/review/candlePack.js'

// request file (from the Lab) -> the Databento request object for request i, exactly as the adapter checks it
export function requestOf(reqFile, i) {
  if (!reqFile || reqFile.kind !== REQUEST_KIND || reqFile.version !== 1 || !Array.isArray(reqFile.requests)) throw new Error('not a candle request file from the Lab')
  const r = reqFile.requests[i]
  if (!r) throw new Error(`request ${i} does not exist`)
  return { dataset: DATASET, schema: 'ohlcv-1m', stype_in: 'raw_symbol', symbols: r.symbol, start: r.start, end: r.end }
}

export function planText(reqFile) {
  return reqFile.requests.map((r, i) => {
    const q = requestOf(reqFile, i)
    return [
      `request ${i}: ${q.symbols} ${q.start} -> ${q.end} (${r.minutes} minutes)`,
      `  dataset=${q.dataset} schema=${q.schema} stype_in=${q.stype_in} symbols=${q.symbols} start=${q.start} end=${q.end} encoding=json pretty_px=false pretty_ts=false map_symbols=false`,
      `  save the records as req-${i}.ndjson and the symbology mappings as req-${i}.symbology.json`,
    ].join('\n')
  }).join('\n')
}

const parseNdjson = (text, i) => text.split(/\r?\n/).filter((l) => l.trim()).map((l, n) => {
  try { return JSON.parse(l) } catch { throw new Error(`req-${i}.ndjson line ${n + 1}: not JSON`) }
})
// accepts the symbology file either as the mappings array or as { mappings: [...] } / { result: [...] }
const mappingsOf = (j) => (Array.isArray(j) ? j : Array.isArray(j && j.mappings) ? j.mappings : Array.isArray(j && j.result) ? j.result : null)

// parts: [{ ndjson, symbology }] in request order -> { ok, pack } | { ok:false, errors }
export function buildPack(reqFile, parts, { licence = '', costQuotedUsd = null, retrievedAt = null, createdAt = new Date().toISOString() } = {}) {
  const series = [], errors = []
  reqFile.requests.forEach((_, i) => {
    const part = parts[i]
    if (!part) { errors.push(`request ${i}: no saved response`); return }
    let records, mappings
    try { records = parseNdjson(part.ndjson, i) } catch (e) { errors.push(e.message); return }
    try { mappings = mappingsOf(JSON.parse(part.symbology)) } catch { errors.push(`req-${i}.symbology.json: not JSON`); return }
    if (!mappings) { errors.push(`req-${i}.symbology.json: no mappings array`); return }
    const r = databentoToSeries({ request: requestOf(reqFile, i), records, mappings, retrievedAt, costQuotedUsd, licence })
    if (!r.ok) errors.push(...r.errors.map((e) => `request ${i}: ${e}`))
    else series.push(r.series)
  })
  if (errors.length) return { ok: false, errors }
  try { return { ok: true, pack: buildCandlePack(series, { createdAt }) } } catch (e) { return { ok: false, errors: [e.message] } } // over the size policy: no pack is written
}

function arg(name) { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null }
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const cmd = process.argv[2]
  try {
    const reqFile = JSON.parse(fs.readFileSync(arg('--request'), 'utf8'))
    if (cmd === 'plan') console.log(planText(reqFile))
    else if (cmd === 'build') {
      const dir = arg('--dir'), out = arg('--out')
      if (!dir || !out) throw new Error('build needs --dir and --out')
      if (fs.existsSync(out)) throw new Error(`${out} already exists — choose a new file name (nothing is overwritten)`)
      const parts = reqFile.requests.map((_, i) => {
        const a = path.join(dir, `req-${i}.ndjson`), b = path.join(dir, `req-${i}.symbology.json`)
        return fs.existsSync(a) && fs.existsSync(b) ? { ndjson: fs.readFileSync(a, 'utf8'), symbology: fs.readFileSync(b, 'utf8') } : null
      })
      const r = buildPack(reqFile, parts, { licence: arg('--licence') || '', costQuotedUsd: arg('--cost') != null ? Number(arg('--cost')) : null, retrievedAt: new Date().toISOString() })
      if (!r.ok) { console.error('REFUSED — nothing written:\n  ' + r.errors.slice(0, 25).join('\n  ')); process.exit(1) }
      fs.writeFileSync(out, r.pack, { flag: 'wx' })
      console.log(`wrote ${out} (${reqFile.requests.length} series). Load it in Trade detail -> "Load candle file". Keep it outside Git.`)
    } else { console.error('usage: pack-from-response.mjs plan|build --request <file> [--dir <folder> --out <pack.json>]'); process.exit(2) }
  } catch (e) { console.error(String(e.message || e)); process.exit(1) }
}
