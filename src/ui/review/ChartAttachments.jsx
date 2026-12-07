// Trade Review Lab — CHART SCREENSHOTS on one trade (Trade detail). The trader's own images, kept on THIS device only
// (review/chartAttachmentStore.js) — never uploaded. Validation, limits, linkage and the backup file:
// review/chartAttachments.js; design: docs/cockpit2/TRADE_CHART_ATTACHMENTS.md.
//
// Images are shown from their checked bytes with the checked type (PNG / JPEG / WebP) through a blob: or data: URL —
// never an SVG, never a URL from outside. The full-size view is a modal dialog of its own: focus moves into it and stays,
// Escape or Close returns focus to the thumbnail (the Trade detail's own Escape is not triggered).

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ACCEPT, MAX_BYTES, MAX_PER_TRADE, MAX_CAPTION, DOWNSCALE_EDGE, checkImage, buildAttachment, attachmentsForTrip, unattachedCount,
  buildBackup, parseBackup, planRestore, backupFilename, bytesOf, dataUrlOf, fileSizeError } from '../../review/chartAttachments.js'
import { createChartStore } from '../../review/chartAttachmentStore.js'
import { downloadText } from '../../export/download.js'
import { sha256BytesHex } from '../../review/sha256Bytes.js'
import { fmtEtDateTime } from '../../review/time.js'
import './chartAttachments.css'

const mb = (n) => `${(n / 1024 / 1024).toFixed(n < 1024 * 1024 ? 2 : 1)} MB`
async function readBytes(file) {
  if (typeof file.arrayBuffer === 'function') return new Uint8Array(await file.arrayBuffer())
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(new Uint8Array(r.result))
    r.onerror = () => reject(r.error || new Error('unreadable'))
    r.readAsArrayBuffer(file)
  })
}
async function readText(file) {
  if (typeof file.text === 'function') return file.text()
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error || new Error('unreadable'))
    r.readAsText(file)
  })
}
// An image over the size limit: a smaller JPEG copy drawn by the browser, where it can (else null). Re-checked like any image.
async function downscale(bytes, mime) {
  try {
    if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null
    const bmp = await createImageBitmap(new Blob([bytes], { type: mime }))
    const k = Math.min(1, DOWNSCALE_EDGE / Math.max(bmp.width, bmp.height))
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k))
    const ctx = c.getContext && c.getContext('2d')
    if (!ctx || typeof c.toBlob !== 'function') return null
    ctx.drawImage(bmp, 0, 0, c.width, c.height)
    const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.85))
    return blob ? readBytes(blob) : null
  } catch { return null }
}

// object URL of a checked record (revoked when the list changes or the panel closes)
function useImageUrls(items) {
  const urls = useMemo(() => {
    const m = new Map()
    for (const { rec } of items) {
      const b = bytesOf(rec)
      if (!b) continue
      m.set(rec.id, typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(new Blob([b], { type: rec.mime })) : dataUrlOf(rec))
    }
    return m
  }, [items])
  useEffect(() => () => { for (const u of urls.values()) if (u.startsWith('blob:') && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(u) }, [urls])
  return urls
}
const thumbOf = (root, id) => [...root.querySelectorAll('.ca-thumb')].find((b) => b.dataset.id === id) || null
const removeBtnOf = (root, id) => [...root.querySelectorAll('[data-remove]')].find((b) => b.dataset.remove === id) || null
const headingOf = (root) => root.querySelector('#td-h-shots')
const altOf = (rec, symbol) => rec.caption || `Chart screenshot attached to this ${symbol} trade (no caption)`

// Review Desk V3: the same full-size viewer opens from the Review workstation's screenshot panel
export function ShotViewer({ rec, url, symbol, onClose }) {
  const ref = useRef(null)
  useEffect(() => { const b = ref.current && ref.current.querySelector('button'); if (b) b.focus() }, [])
  const onKeyDown = (e) => {
    // the Trade detail listens at the document: this dialog's keys stop here
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return }
    if (e.key !== 'Tab') return
    e.stopPropagation()
    const f = [...ref.current.querySelectorAll('button, [href]')]
    if (!f.length) return
    const first = f[0], last = f[f.length - 1]
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
  }
  return (
    <div className="ca-viewer-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="ca-viewer" role="dialog" aria-modal="true" aria-label={`Chart screenshot: ${altOf(rec, symbol)}`} ref={ref} onKeyDown={onKeyDown}>
        <div className="ca-viewer-head">
          <span className="ca-viewer-title">{rec.caption || 'Chart screenshot'}</span>
          <button type="button" className="lab-btn" onClick={onClose}>Close</button>
        </div>
        <img className="ca-viewer-img" src={url} alt={altOf(rec, symbol)} />
        <p className="cal-sub">{rec.fileName} · {rec.width} × {rec.height} px · {mb(rec.size)} · attached {fmtEtDateTime(rec.addedAt)} ET · SHA-256 <span className="sl-mono">{rec.sha256.slice(0, 16)}…</span></p>
      </div>
    </div>
  )
}

// props: scope (whose device), historyId, evalId, readOnly (archived history), trip (this trade), trips / tripsByKey
// (the whole history, for re-import re-identification), symbol; idb (tests), now
export default function ChartAttachments({ scope = null, historyId = null, evalId = null, readOnly = false, trip = null, trips = [], tripsByKey = {}, symbol = '', idb, now = () => Date.now() }) {
  const store = useMemo(() => createChartStore(idb === undefined ? { scope } : { scope, idb }), [scope, idb])
  const usable = store.available && Boolean(historyId)
  const [state, setState] = useState({ phase: 'loading', records: [], unreadable: 0 })
  const [pending, setPending] = useState(null) // { bytes, fileName, source, check, downscaled }
  const [caption, setCaption] = useState('')
  const [msg, setMsg] = useState(null) // { level, text }
  const [viewing, setViewing] = useState(null)
  const [confirmRemove, setConfirmRemove] = useState(null)
  const [restoreAsk, setRestoreAsk] = useState(null) // a parsed backup from another history awaiting confirmation
  const opener = useRef(null)
  const capId = useId()
  const pasteHelpId = useId()
  // Focus never falls to <body> when the pressed control unmounts: a request is resolved after the next render(s)
  // against this section (the finder returns the element to focus, or null to keep waiting for a later render).
  const rootRef = useRef(null)
  const focusReq = useRef(null)
  const [, setFocusTick] = useState(0)
  const requestFocus = (find) => { focusReq.current = find; setFocusTick((t) => t + 1) }
  useEffect(() => {
    const find = focusReq.current
    if (!find || !rootRef.current) return
    const el = find(rootRef.current)
    if (el) { focusReq.current = null; el.focus() }
  })

  const reload = useCallback(async () => {
    if (!usable) return
    const r = await store.list(historyId, evalId)
    setState(r.failed ? { phase: 'failed', records: [], unreadable: 0 } : { phase: 'ready', records: r.records, unreadable: r.unreadable })
  }, [store, usable, historyId, evalId])
  useEffect(() => { reload() }, [reload])

  const items = useMemo(() => attachmentsForTrip(state.records, trip, tripsByKey, trips), [state.records, trip, tripsByKey, trips])
  const urls = useImageUrls(items)
  const elsewhere = useMemo(() => unattachedCount(state.records, tripsByKey, trips), [state.records, tripsByKey, trips])

  const accept = async (file, source) => {
    setMsg(null)
    if (!file) return
    const big = fileSizeError('image', file.size)
    if (big) { setMsg({ level: 'err', text: `Not attached: ${big}. Nothing was attached.` }); return }
    let bytes
    try { bytes = await readBytes(file) } catch { setMsg({ level: 'err', text: 'The file could not be read. Nothing was attached.' }); return }
    let c = checkImage(bytes)
    let downscaled = null
    if (c.error && c.tooBig) {
      const small = await downscale(bytes, c.mime)
      const c2 = small ? checkImage(small) : null
      if (!c2 || c2.error) { setMsg({ level: 'err', text: `Not attached: ${c.error}. Save a smaller screenshot (this browser could not shrink it).` }); return }
      downscaled = { fromSize: bytes.length, fromSha256: sha256BytesHex(bytes) }
      bytes = small; c = c2
    }
    if (c.error) { setMsg({ level: 'err', text: `Not attached: ${c.error}.` }); return }
    setCaption('')
    requestFocus((root) => root.querySelector('.ca-pending input'))
    setPending({ bytes, fileName: source === 'paste' ? (file.name && file.name !== 'image.png' ? file.name : 'pasted image') : file.name, source, check: c, downscaled })
  }
  const save = async () => {
    const rec = buildAttachment({ bytes: pending.bytes, trip, historyId, evalId, fileName: pending.fileName, caption, source: pending.source, downscaled: pending.downscaled, now: now() })
    if (rec.error) { setMsg({ level: 'err', text: `Not attached: ${rec.error}.` }); return }
    const r = await store.add(rec)
    if (!r.ok) { setMsg({ level: 'err', text: `Not attached: ${r.message}.` }); return }
    await reload()
    setPending(null)
    setMsg({ level: 'ok', text: `Screenshot attached to this trade${pending.downscaled ? ` (shrunk from ${mb(pending.downscaled.fromSize)} to ${mb(rec.size)})` : ''} — kept on this device only.` })
    requestFocus((root) => thumbOf(root, rec.id) || headingOf(root)) // the new thumbnail
  }
  const remove = async (id) => {
    const at = items.findIndex((x) => x.rec.id === id)
    const r = await store.remove(historyId, id)
    setConfirmRemove(null)
    setMsg(r.ok ? { level: 'ok', text: 'Screenshot removed from this device.' } : { level: 'err', text: `Not removed: ${r.message}.` })
    // the next thumbnail (the previous one when the last went), else the section heading
    requestFocus((root) => {
      if (!r.ok) return removeBtnOf(root, id) || headingOf(root)
      const t = [...root.querySelectorAll('.ca-thumb')].filter((b) => b.dataset.id !== id)
      return t.length ? t[Math.min(Math.max(at, 0), t.length - 1)] : headingOf(root)
    })
    reload()
  }
  const askRemove = (id) => { setConfirmRemove(id); requestFocus((root) => root.querySelector('.ca-confirm .ca-keep')) }
  const keep = (id) => { setConfirmRemove(null); requestFocus((root) => removeBtnOf(root, id)) }
  const relink = async (id) => {
    const r = await store.relink(historyId, id, trip)
    setMsg(r.ok ? { level: 'ok', text: 'Confirmed: the screenshot now follows this trade under its new key.' } : { level: 'err', text: `Not changed: ${r.message}.` })
    requestFocus((root) => thumbOf(root, id) || headingOf(root)) // the confirm button leaves; its thumbnail stays
    reload()
  }
  const cancelPending = () => { setPending(null); requestFocus((root) => root.querySelector('.ca-attach input[type="file"]') || headingOf(root)) }
  const focusRestore = () => requestFocus((root) => root.querySelector('.ca-restore input[type="file"]') || root.querySelector('.ca-backup summary'))
  const backup = () => {
    const { text, counts } = buildBackup(state.records, { owner: scope, historyId, evalId, createdAt: new Date(now()).toISOString() })
    downloadText(text, backupFilename(new Date(now()).toISOString(), historyId))
    setMsg({ level: 'ok', text: `Chart attachments backup saved: ${counts.attachments} screenshot${counts.attachments === 1 ? '' : 's'} of this account history (${mb(counts.bytes)}).` })
  }
  const runRestore = async (incoming, acrossHistories) => {
    setRestoreAsk(null)
    if (acrossHistories) focusRestore()
    const fresh = await store.list(historyId) // every record of this history, whatever evaluation filter
    if (fresh.failed) { setMsg({ level: 'err', text: 'Not restored: device storage could not be read.' }); return }
    const plan = planRestore(fresh.records, incoming, { scope, historyId, evalId, trips, tripsByKey, acrossHistories })
    const why = { none: 'the backup holds no screenshots', 'other-user': 'the backup belongs to another sign-in', 'other-evaluation': 'the backup belongs to another evaluation', 'over-cap': plan.message }
    if (plan.status === 'other-history') { setRestoreAsk(incoming); return }
    if (plan.status !== 'ok') { setMsg({ level: 'err', text: `Not restored: ${why[plan.status] || 'the backup could not be used'}. Nothing was changed.` }); return }
    const r = plan.add.length ? await store.restore(historyId, plan.add) : { ok: true }
    if (!r.ok) { setMsg({ level: 'err', text: `Not restored: ${r.message}. Nothing was changed.` }); return }
    setMsg({ level: 'ok', text: `Restore: ${plan.add.length} added, ${plan.same} already here${plan.kept.length ? `, ${plan.kept.length} kept as they are on this device` : ''}${plan.skipped ? `, ${plan.skipped} skipped (their trade is not in this history)` : ''}. Nothing was overwritten.` })
    reload()
  }
  const restoreFile = async (file) => {
    setMsg(null)
    if (!file) return
    const big = fileSizeError('backup', file.size)
    if (big) { setMsg({ level: 'err', text: `Backup refused: ${big}. Nothing was changed.` }); return }
    let text
    try { text = await readText(file) } catch { setMsg({ level: 'err', text: 'The backup could not be read. Nothing was changed.' }); return }
    const p = parseBackup(text)
    if (p.error) { setMsg({ level: 'err', text: `Backup refused: ${p.error}.` }); return }
    runRestore(p, false)
  }
  const onPaste = (e) => {
    const files = e.clipboardData && e.clipboardData.files ? [...e.clipboardData.files] : []
    if (!files.length) { setMsg({ level: 'err', text: 'Nothing to attach: the clipboard holds no image.' }); return }
    e.preventDefault()
    accept(files[0], 'paste')
  }
  const view = (id, el) => { opener.current = el; setViewing(id) }
  const closeView = () => { setViewing(null); const o = opener.current; if (o && o.isConnected) o.focus() }

  const viewed = viewing ? items.find((x) => x.rec.id === viewing) : null
  const canEdit = usable && !readOnly && state.phase === 'ready' && Boolean(trip)
  return (
    <section className="td-sec ca" aria-labelledby="td-h-shots" ref={rootRef}>
      <h4 id="td-h-shots" className="perf-h4" tabIndex={-1}>Your chart screenshots <span className="cal-n">{usable ? `${items.length} of ${MAX_PER_TRADE}` : ''}</span></h4>
      <p className="cal-sub">Your own chart images for this trade (PNG, JPEG or WebP, up to {mb(MAX_BYTES)} each), kept on this device only — never uploaded. They are pictures: nothing is read from them and no prices, excursions or statistics come from them.</p>
      {!usable ? <div className="td-chart" role="note"><b>Unavailable:</b> screenshots are kept per signed-in account history on this device, and none is open here.</div>
        : state.phase === 'failed' ? <div className="td-chart" role="alert"><b>Unavailable:</b> this browser’s device storage could not be read.</div>
          : (
            <>
              {state.unreadable ? <p className="cal-sub td-chart-err" role="alert">{state.unreadable} stored screenshot{state.unreadable === 1 ? '' : 's'} of this history failed their checks and {state.unreadable === 1 ? 'is' : 'are'} not shown.</p> : null}
              {items.length ? (
                <ul className="ca-list" aria-label="Screenshots of this trade">
                  {items.map(({ rec, state: link }) => (
                    <li key={rec.id} className="ca-item">
                      <button type="button" className="ca-thumb" data-id={rec.id} onClick={(e) => view(rec.id, e.currentTarget)} aria-label={`View full size: ${altOf(rec, symbol)}`}>
                        <img src={urls.get(rec.id)} alt="" />
                      </button>
                      <div className="ca-meta">
                        <div className="ca-cap">{rec.caption || <span className="td-muted">No caption</span>}</div>
                        <div className="cal-sub">{rec.fileName} · {mb(rec.size)} · attached {fmtEtDateTime(rec.addedAt)} ET{rec.downscaled ? ` · shrunk from ${mb(rec.downscaled.fromSize)}` : ''}</div>
                        {link === 'reimported' ? (
                          <p className="cal-sub ca-warn" role="note">Re-identified: attached when this trade had another last fill (a later import extended it — same account, contract and first fill). Check it is the same trade.
                            {canEdit ? <> <button type="button" className="lab-btn btn-attn" onClick={() => relink(rec.id)}>Confirm same trade</button></> : null}</p>
                        ) : null}
                        {canEdit ? (confirmRemove === rec.id
                          ? <div className="ca-confirm" role="group" aria-label="Confirm removal"><span>Remove this screenshot from this device?</span>
                            <button type="button" className="lab-btn lab-btn--danger" onClick={() => remove(rec.id)}>Remove</button>
                            <button type="button" className="lab-btn ca-keep" onClick={() => keep(rec.id)}>Keep</button></div>
                          : <button type="button" className="lab-btn" data-remove={rec.id} onClick={() => askRemove(rec.id)} aria-label={`Remove screenshot: ${rec.caption || rec.fileName}`}>Remove…</button>) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : <p className="cal-sub">No screenshots on this trade.</p>}
              {pending ? (
                <div className="ca-pending" role="group" aria-label="New screenshot">
                  <p className="cal-sub">{pending.fileName} — {pending.check.mime.slice(6).toUpperCase()}, {pending.check.width} × {pending.check.height} px, {mb(pending.check.size)}{pending.downscaled ? ` (shrunk from ${mb(pending.downscaled.fromSize)})` : ''}.</p>
                  <label htmlFor={capId} className="ca-label">Caption (optional, also the image description for screen readers)</label>
                  <input id={capId} type="text" className="ca-input" maxLength={MAX_CAPTION} value={caption} onChange={(e) => setCaption(e.target.value)} />
                  <div className="td-chart-tools">
                    <button type="button" className="lab-btn lab-btn--go" onClick={save}>Attach to this trade</button>
                    <button type="button" className="lab-btn" onClick={cancelPending}>Cancel</button>
                  </div>
                </div>
              ) : canEdit && items.length < MAX_PER_TRADE ? (
                <div className="td-chart-tools ca-attach">
                  <label className="lab-btn td-chart-load">Attach screenshot
                    <input type="file" accept={ACCEPT} className="lab-vh" onChange={(e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; accept(f, 'file') }} />
                  </label>
                  <input type="text" inputMode="none" className="ca-paste" value="" onChange={() => {}} onPaste={onPaste} placeholder="or paste an image here" aria-label="Paste a chart screenshot here (Ctrl+V or Cmd+V)" aria-describedby={pasteHelpId} />
                  <p id={pasteHelpId} className="cal-sub ca-paste-help">On a phone or tablet: copy the image, then long-press this field and choose Paste.</p>
                </div>
              ) : null}
              {readOnly ? <p className="cal-sub">This account history is archived: screenshots can be viewed, not added or removed.</p> : null}
              <details className="ca-backup">
                <summary>Back up or restore this history’s screenshots</summary>
                <p className="cal-sub">A separate chart-attachments file (not part of the trading-history file): every screenshot of this account history with its checksum.{elsewhere ? ` ${elsewhere} of them belong to trades not in this history now and show on no trade.` : ''} A restore only adds — nothing on this device is overwritten.</p>
                <div className="td-chart-tools">
                  <button type="button" className="lab-btn" onClick={backup} disabled={!state.records.length}>Download chart attachments backup</button>
                  {!readOnly ? <label className="lab-btn td-chart-load ca-restore">Restore chart attachments
                    <input type="file" accept=".json,application/json" className="lab-vh" onChange={(e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; restoreFile(f) }} />
                  </label> : null}
                </div>
                {restoreAsk ? (
                  <div className="ca-confirm" role="group" aria-label="Restore into this history?">
                    <span>This backup was made from another account history. Add only the screenshots whose trade is in THIS history (same account, contract and first fill)?</span>
                    <button type="button" className="lab-btn" onClick={() => runRestore(restoreAsk, true)}>Add matching screenshots</button>
                    <button type="button" className="lab-btn" onClick={() => { setRestoreAsk(null); focusRestore() }}>Cancel</button>
                  </div>
                ) : null}
              </details>
            </>
          )}
      {/* always mounted, so the first message is announced; errors go to their own alert */}
      <p className="cal-sub ca-status" role="status">{msg && msg.level !== 'err' ? msg.text : ''}</p>
      {msg && msg.level === 'err' ? <p className="cal-sub td-chart-err" role="alert">{msg.text}</p> : null}
      {viewed ? <ShotViewer rec={viewed.rec} url={urls.get(viewed.rec.id)} symbol={symbol} onClose={closeView} /> : null}
    </section>
  )
}
