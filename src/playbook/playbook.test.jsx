// S5 — the read-only Playbook view renders the ACTUAL document: every word of docs/registry/PLAYBOOK.md survives
// parsing, nothing is injected as HTML, and the view is version-stamped.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { parseMarkdown, parseInline, blocksToText } from './markdown.js'
import PlaybookView, { PlaybookDocument } from '../ui/shell/PlaybookView.jsx'
import { sha256Hex } from '../review/sha256.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const SRC = fs.readFileSync(path.join(here, '..', '..', 'docs', 'registry', 'PLAYBOOK.md'), 'utf8')
// markup characters are removed (not replaced by spaces) on BOTH sides, so only the words themselves are compared
const words = (s) => s.replace(/^-{3,}$/gm, ' ').replace(/^\s*-\s/gm, ' ').replace(/^#+\s/gm, ' ').replace(/[*`]/g, '').split(/\s+/).filter(Boolean)

describe('markdown reader — fidelity to PLAYBOOK.md', () => {
  it('every word of the source appears, in order, in the parsed text (nothing dropped or rewritten)', () => {
    const out = words(blocksToText(parseMarkdown(SRC)))
    expect(out).toEqual(words(SRC))
  })
  it('recognises the document structure: title, P1–P6 sections, lists, rules', () => {
    const b = parseMarkdown(SRC)
    expect(b[0]).toMatchObject({ type: 'h', level: 1 })
    const h2 = b.filter((x) => x.type === 'h' && x.level === 2).map((x) => x.inline.map((s) => s.v).join(''))
    expect(h2.map((t) => t.slice(0, 2))).toEqual(['P1', 'P2', 'P3', 'P4', 'P5', 'P6'])
    expect(b.some((x) => x.type === 'ul')).toBe(true)
    expect(b.some((x) => x.type === 'hr')).toBe(true)
  })
  it('inline markers; unmatched markers stay literal', () => {
    expect(parseInline('a **b** *c* `d` e')).toEqual([
      { t: 'text', v: 'a ' }, { t: 'b', v: 'b' }, { t: 'text', v: ' ' }, { t: 'i', v: 'c' }, { t: 'text', v: ' ' }, { t: 'code', v: 'd' }, { t: 'text', v: ' e' },
    ])
    expect(parseInline('2 * 3 and **open')).toEqual([{ t: 'text', v: '2 * 3 and **open' }])
  })
})

describe('PlaybookDocument / PlaybookView', () => {
  it('HTML in a document is shown as text, never rendered', () => {
    const { container } = render(<PlaybookDocument text={'# T\n\n<img src=x onerror="alert(1)"> **<b>x</b>**'} />)
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).toMatch(/<img src=x onerror="alert\(1\)">/)
  })
  it('in this (dev/test) build the bundled document is shown with its commit and SHA-256 stamp', async () => {
    render(<PlaybookView />)
    await waitFor(() => expect(screen.getByRole('heading', { name: /Playbook — example template \(synthetic\)/ })).toBeTruthy())
    expect(screen.getByText(/as built into this app/).textContent).toMatch(/commit/)
    expect(screen.getByText(`${sha256Hex(SRC).slice(0, 16)}…`)).toBeTruthy()
  })
  it('a copy opened from the computer is shown with its file name and hash, read in the tab only', async () => {
    render(<PlaybookView />)
    const text = '# Local copy\n\n- one'
    fireEvent.change(screen.getByLabelText('Open PLAYBOOK.md from your computer'), { target: { files: [new File([text], 'PLAYBOOK.md', { type: 'text/markdown' })] } })
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Local copy' })).toBeTruthy())
    expect(screen.getByText(/opened from your computer/).textContent).toMatch(/not stored/)
  })
})
