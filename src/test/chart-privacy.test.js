// Privacy boundary of the trade chart (storage/privacy review 2026-10-17; S5 2026-10-20: mounted in the Lab's Trade
// detail with candles from a candle file the trader loads): the same static rules as review-privacy.test.js, over the
// chart's import graph. No network, no storage, no Firebase, no third-party package other than React. The dev-only
// chart-preview page stays out of the production build.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ROOT = path.resolve(SRC, '..')
const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g
const code = (f) => fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

function graph(entries) {
  const seen = new Set(), bare = new Set(), unresolved = []
  const stack = entries.map((e) => path.join(SRC, e))
  while (stack.length) {
    const f = stack.pop()
    if (seen.has(f)) continue
    seen.add(f)
    for (const m of fs.readFileSync(f, 'utf8').matchAll(IMPORT_RE)) {
      const spec = m[1] || m[2] || m[3]
      if (spec.startsWith('.')) {
        const t = path.resolve(path.dirname(f), spec)
        if (/\.(js|jsx)$/.test(t) && fs.existsSync(t)) stack.push(t)
        else if (!/\.css$/.test(t)) unresolved.push(`${f} -> ${spec}`)
      } else bare.add(spec)
    }
  }
  return { files: [...seen], bare: [...bare], unresolved }
}

const g = graph(['chartPreview.jsx', 'ui/review/chart/TradeChart.jsx', 'review/candles.js', 'review/candlePack.js'])
const rel = (f) => path.relative(SRC, f).replace(/\\/g, '/')

describe('trade-chart prototype privacy boundary (static)', () => {
  it('only React from outside the repo; every import resolves', () => {
    expect(g.bare.sort()).toEqual(['react', 'react-dom/client'])
    expect(g.unresolved).toEqual([])
  })
  it.each(g.files.map(rel))('%s: no network, cloud store, browser storage or console', (f) => {
    const c = code(path.join(SRC, f))
    expect(c).not.toMatch(/\bfetch\b|XMLHttpRequest|sendBeacon|WebSocket|EventSource|new\s+Image\b|window\.open|postMessage|importScripts|new\s+Worker/)
    expect(c).not.toMatch(/localStorage|sessionStorage|indexedDB|IDBFactory|BroadcastChannel/)
    expect(c).not.toMatch(/firebase|firestore|apiBase|account\/api|journal\/firestore|shadow\/firestore/i)
    expect(c).not.toMatch(/console\./)
  })
  it('the chart preview page is not part of the production build; the app reaches the chart only through Trade detail', () => {
    expect(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')).not.toMatch(/chartPreview|chart-preview/)
    expect(fs.readFileSync(path.join(ROOT, 'vite.config.js'), 'utf8')).not.toMatch(/chartPreview|chart-preview/)
    const app = graph(['main.jsx'])
    expect(app.files.map(rel).filter((f) => /chartPreview/.test(f))).toEqual([])
    // every module of the chart path inside the app obeys the same rules (checked file by file above for the chart graph)
    const chartInApp = app.files.map(rel).filter((f) => /chart\/TradeChart|review\/candles|review\/candlePack|review\/TradeDetail/.test(f))
    expect(chartInApp.sort()).toEqual(['review/candlePack.js', 'review/candles.js', 'ui/review/TradeDetail.jsx', 'ui/review/chart/TradeChart.jsx'])
    for (const f of chartInApp) expect(code(path.join(SRC, f))).not.toMatch(/\bfetch\b|XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage|indexedDB|firebase|firestore|apiBase/i)
  })
})
