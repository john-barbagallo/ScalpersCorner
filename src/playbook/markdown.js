// A deliberately small, SAFE Markdown reader for the read-only Playbook view. PURE (no DOM, no HTML strings).
//
// It produces a block tree that the view renders as React elements — never innerHTML — so the document cannot
// inject markup. It covers exactly what docs/registry/PLAYBOOK.md uses: '#'..'######' headings, '- ' list items
// (continuation lines indented), paragraphs (wrapped lines joined), '---' rules, and inline **bold**, *italic*,
// `code`. Anything else is kept as plain paragraph text — content is never dropped or rewritten. A fidelity test
// checks that every word of the source survives.

// -> [{ type: 'h', level, inline } | { type: 'p', inline } | { type: 'ul', items: [inline] } | { type: 'hr' }]
export function parseMarkdown(src) {
  const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n')
  const blocks = []
  let para = null
  let list = null
  const flush = () => {
    if (para) blocks.push({ type: 'p', inline: parseInline(para.join(' ')) })
    if (list) blocks.push({ type: 'ul', items: list.map((t) => parseInline(t)) })
    para = null
    list = null
  }
  for (const line of lines) {
    if (!line.trim()) { flush(); continue }
    const h = /^(#{1,6})\s+(.*)$/.exec(line)
    if (h) { flush(); blocks.push({ type: 'h', level: h[1].length, inline: parseInline(h[2].trim()) }); continue }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { flush(); blocks.push({ type: 'hr' }); continue }
    const li = /^-\s+(.*)$/.exec(line)
    if (li) {
      if (para) { blocks.push({ type: 'p', inline: parseInline(para.join(' ')) }); para = null }
      list = list || []
      list.push(li[1].trim())
      continue
    }
    if (list && /^\s+\S/.test(line)) { list[list.length - 1] += ' ' + line.trim(); continue } // continuation
    if (list) { blocks.push({ type: 'ul', items: list.map((t) => parseInline(t)) }); list = null }
    para = para || []
    para.push(line.trim())
  }
  flush()
  return blocks
}

// Inline spans: [{ t: 'text'|'b'|'i'|'code', v }]. Unmatched markers stay literal text.
export function parseInline(s) {
  const out = []
  const re = /(\*\*([^*]+)\*\*|`([^`]+)`|\*([^*\s][^*]*?)\*)/g
  let last = 0
  let m
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ t: 'text', v: s.slice(last, m.index) })
    if (m[2] != null) out.push({ t: 'b', v: m[2] })
    else if (m[3] != null) out.push({ t: 'code', v: m[3] })
    else out.push({ t: 'i', v: m[4] })
    last = re.lastIndex
  }
  if (last < s.length) out.push({ t: 'text', v: s.slice(last) })
  return out
}

// Plain text of the parsed tree (fidelity checks + search).
export function blocksToText(blocks) {
  const inl = (xs) => xs.map((x) => x.v).join('')
  return blocks.map((b) => (b.type === 'ul' ? b.items.map(inl).join(' ') : b.type === 'hr' ? '' : inl(b.inline))).join(' ')
}
