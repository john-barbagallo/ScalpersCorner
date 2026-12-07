// The stale-bundle guard (tools/bundle-freshness.js, V1.4 release gate requirement 2): a bundle that is not built from the
// commit it is tested as must FAIL — whatever else it contains.
import { describe, it, expect } from 'vitest'
import { entryOf, checkFresh, buildRelevant } from '../../tools/bundle-freshness.js'

const html = (src) => `<!doctype html><html><head><script type="module" crossorigin src="${src}"></script></head><body></body></html>`
const T0 = Date.parse('2026-11-01T18:00:00Z')

describe('entryOf', () => {
  it('finds the module entry, with or without a base path', () => {
    expect(entryOf(html('/assets/index-AbC.js'))).toBe('assets/index-AbC.js')
    expect(entryOf(html('/tok123/assets/index-AbC.js'), '/tok123/')).toBe('assets/index-AbC.js')
    expect(entryOf('<html><body>no script</body></html>')).toBe(null)
  })
})

describe('checkFresh', () => {
  const ok = { indexHtml: html('/assets/index-AbC.js'), entryText: 'const a="88fe214";', entryMs: T0 + 60000, commit: '88fe214', commitMs: T0 }
  it('PASS: entry stamped with HEAD and built after it', () => {
    const r = checkFresh(ok)
    expect(r.ok).toBe(true)
    expect(r.entry).toBe('assets/index-AbC.js')
  })
  it('FAIL: a bundle of an earlier commit (the stamp is another commit)', () => {
    const r = checkFresh({ ...ok, entryText: 'const a="1f7a506";' })
    expect(r.ok).toBe(false)
    expect(r.checks.find((c) => c.name === 'commit stamp').detail).toMatch(/MISSING/)
  })
  it('FAIL: a harness stamp that is not a commit ("harness")', () => {
    expect(checkFresh({ ...ok, entryText: 'const a="harness";' }).ok).toBe(false)
  })
  it('FAIL: the entry script is older than the commit (not rebuilt)', () => {
    const r = checkFresh({ ...ok, entryMs: T0 - 1 })
    expect(r.ok).toBe(false)
    expect(r.checks.find((c) => c.name === 'built after the commit').ok).toBe(false)
  })
  it('FAIL: index.html loads no entry, or the entry file is missing', () => {
    expect(checkFresh({ ...ok, indexHtml: '<html></html>' }).ok).toBe(false)
    expect(checkFresh({ ...ok, entryText: undefined }).ok).toBe(false)
  })
  it('FAIL: no commit given', () => {
    expect(checkFresh({ ...ok, commit: '' }).ok).toBe(false)
  })
  it('FAIL: a build made from a dirty tree (stamp "<sha>-dirty"), even when the tree is clean at check time', () => {
    expect(checkFresh({ ...ok, entryText: 'const a="88fe214-dirty";' }).ok).toBe(false)
  })
})

describe('buildRelevant (what makes a tree dirty for a build)', () => {
  it('every tracked change; untracked files only where Vite reads input; never ignored files', () => {
    const lines = [' M src/App.jsx', 'A  tools/x.js', '?? src/new.js', '?? public/logo.svg', '?? index.html', '?? docs/note.md', '?? scratch.txt', '']
    expect(buildRelevant(lines)).toEqual([' M src/App.jsx', 'A  tools/x.js', '?? src/new.js', '?? public/logo.svg', '?? index.html'])
    expect(buildRelevant([])).toEqual([])
  })
})
