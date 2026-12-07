// Playbook — a READ-ONLY view of docs/registry/PLAYBOOK.md, rendered from the actual document (never retyped or
// summarised here). Version-stamped: the document's last git commit and the SHA-256 of the exact text shown.
//
// Source of the text:
//   - bundled at build time when the build allows it (dev server, or a build with VITE_BUNDLE_PLAYBOOK=1). A
//     production build leaves it OUT by default: Firebase Hosting serves the JS bundle to anyone, signed in or
//     not, so bundling would publish the playbook. That is an owner decision (see docs/cockpit2/PLAYBOOK_VIEW.md).
//   - otherwise, "Open PLAYBOOK.md": the trader picks the file from their computer; it is read in this tab only,
//     never uploaded or stored.

import { useEffect, useMemo, useState } from 'react'
import { parseMarkdown } from '../../playbook/markdown.js'
import { sha256Hex } from '../../review/sha256.js'
import { readFileText } from '../review/ImportSection.jsx'

/* global __PLAYBOOK_COMMIT__, __BUNDLE_PLAYBOOK__ */
const PLAYBOOK_COMMIT = typeof __PLAYBOOK_COMMIT__ !== 'undefined' ? __PLAYBOOK_COMMIT__ : 'unknown'
// __BUNDLE_PLAYBOOK__ is a build-time constant (vite.config.js): false in a default production build, so the
// bundler removes this import and the playbook text never reaches the served assets.
const loadBundled = __BUNDLE_PLAYBOOK__ ? () => import('../../../docs/registry/PLAYBOOK.md?raw').then((m) => m.default) : null

function Inline({ spans }) {
  return spans.map((s, i) => (s.t === 'b' ? <b key={i}>{s.v}</b> : s.t === 'i' ? <em key={i}>{s.v}</em> : s.t === 'code' ? <code key={i} className="sl-mono">{s.v}</code> : <span key={i}>{s.v}</span>))
}

export function PlaybookDocument({ text }) {
  const blocks = useMemo(() => parseMarkdown(text), [text])
  return (
    <article className="pb-doc">
      {blocks.map((b, i) => {
        if (b.type === 'h') {
          const H = `h${Math.min(6, b.level + 2)}`
          return <H key={i} className={`pb-h pb-h${b.level}`}><Inline spans={b.inline} /></H>
        }
        if (b.type === 'ul') return <ul key={i} className="pb-ul">{b.items.map((it, j) => <li key={j}><Inline spans={it} /></li>)}</ul>
        if (b.type === 'hr') return <hr key={i} className="pb-hr" />
        return <p key={i} className="pb-p"><Inline spans={b.inline} /></p>
      })}
    </article>
  )
}

export default function PlaybookView() {
  const [doc, setDoc] = useState(null) // { text, source: 'bundled'|'file', fileName? }
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!loadBundled) return undefined
    let live = true
    // never replace a copy the trader opened while the bundle was still loading
    loadBundled().then((text) => { if (live) setDoc((d) => d || { text, source: 'bundled' }) }).catch(() => { if (live) setErr('The bundled playbook could not be loaded.') })
    return () => { live = false }
  }, [])
  const hash = useMemo(() => (doc ? sha256Hex(doc.text) : null), [doc])

  const onFile = async (e) => {
    const f = e.target.files && e.target.files[0]
    e.target.value = ''
    if (!f) return
    if (f.size > 1_000_000) { setErr('That file is too large to be the playbook.'); return }
    try {
      setDoc({ text: await readFileText(f), source: 'file', fileName: f.name })
      setErr('')
    } catch {
      setErr('Could not read that file.')
    }
  }

  return (
    <div className="panel pb-panel">
      <h2>Historical Playbook <span className="lab-local">research findings · read-only · from docs/registry/PLAYBOOK.md</span></h2>
      <div className="pb-scope" role="note">
        Findings from earlier research studies, shown exactly as written, with their limits. They are <b>not</b> your current
        one-minute ES method and not execution guidance — your own method belongs in My Playbook.
      </div>
      <div className="pb-meta" role="note">
        {doc ? (
          doc.source === 'bundled' ? (
            <>Showing the document as built into this app · last changed in commit <code className="sl-mono">{PLAYBOOK_COMMIT}</code> · SHA-256 <code className="sl-mono pb-hash">{hash.slice(0, 16)}…</code></>
          ) : (
            <>Showing <b>{doc.fileName}</b> opened from your computer (read in this tab only, not stored) · SHA-256 <code className="sl-mono pb-hash">{hash.slice(0, 16)}…</code></>
          )
        ) : (
          <>This build does not include the playbook text (a production bundle can be downloaded without signing in). Open your copy of <code className="sl-mono">PLAYBOOK.md</code> to read it here.</>
        )}
      </div>
      <label className="lab-file pb-open">
        <span>{doc ? 'Open a different copy…' : 'Open PLAYBOOK.md…'}</span>
        <input type="file" accept=".md,text/markdown,text/plain" aria-label="Open PLAYBOOK.md from your computer" onChange={onFile} />
      </label>
      {err ? <div className="auth-error" role="alert">{err}</div> : null}
      {doc ? <PlaybookDocument text={doc.text} /> : null}
      <div className="sc-note">Base rates for discretionary context — not trading rules, not a signal, not permission to trade.</div>
    </div>
  )
}
