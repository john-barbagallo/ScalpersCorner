// S5 guard — the playbook text must not reach a DEFAULT production bundle (Firebase Hosting serves the JS to
// anyone). Static checks on the wiring that guarantees the import is dropped at build time; the build itself was
// verified with `vite build` + a grep of dist/ (docs/cockpit2/PLAYBOOK_VIEW.md).

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')

describe('playbook bundling is opt-in for production builds', () => {
  it('the only import of PLAYBOOK.md sits behind the build-time constant __BUNDLE_PLAYBOOK__', () => {
    const view = read('src/ui/shell/PlaybookView.jsx')
    const imports = view.match(/import\([^)]*PLAYBOOK\.md[^)]*\)/g) || []
    expect(imports).toHaveLength(1)
    expect(view).toMatch(/const loadBundled = __BUNDLE_PLAYBOOK__ \? \(\) => import\(/)
    expect(view).not.toMatch(/import\s+\w+\s+from\s+['"][^'"]*PLAYBOOK\.md/) // no static import
  })
  it('vite.config.js makes the constant false for a production build — release.config.js decides it, not the shell (SC-R1.6)', () => {
    const cfg = read('vite.config.js')
    expect(cfg).toMatch(/__BUNDLE_PLAYBOOK__: on\('bundlePlaybook', command === 'serve' \|\| mode === 'test' \|\| process\.env\.VITE_BUNDLE_PLAYBOOK === '1'\)/)
  })
  it('no other source file imports the playbook', () => {
    const hits = []
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name)
        if (e.isDirectory()) walk(p)
        else if (/\.(js|jsx)$/.test(e.name) && !/\.test\./.test(e.name) && /PLAYBOOK\.md\?raw/.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(root, p))
      }
    }
    walk(path.join(root, 'src'))
    expect(hits.map((h) => h.replace(/\\/g, '/'))).toEqual(['src/ui/shell/PlaybookView.jsx'])
  })
})
