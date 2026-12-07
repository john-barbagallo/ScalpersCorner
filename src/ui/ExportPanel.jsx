// R5 data export — the owner-only "Export cloud records" panel (V1.8: was titled "export all data", but it holds the
// cloud records only — not the Lab's histories or the daily notes kept in this browser). READ-ONLY: reads the two Firestore subcollections,
// builds a single lossless JSON backup, VERIFIES the doc counts against the source (hard-fail on mismatch),
// then downloads it. No restore button — restore is a documented manual procedure (docs/DATA_EXPORT_SCHEMA.md).

import { useState } from 'react'
import { readAllForExport } from '../export/firestore.js'
import { buildExport, verifyExport } from '../export/serialize.js'
import { exportFilename, downloadJson } from '../export/download.js'

// Injected at build time by vite (vite.config.js `define`); 'dev' in tests / non-git builds.
const APP_COMMIT = typeof __APP_COMMIT__ !== 'undefined' ? __APP_COMMIT__ : 'dev'

export default function ExportPanel({ uid }) {
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState(null) // { ok, comparison, filename, exportedAt } | { error, comparison? }

  const run = async () => {
    if (!uid) return
    setBusy(true)
    setStatus(null)
    try {
      const data = await readAllForExport(uid)
      const now = new Date().toISOString()
      const exp = buildExport(
        { journal: data.journal.docs, shadow: data.shadow.docs, fills: data.fills.docs, ...(data.sessions ? { sessions: data.sessions.docs } : {}) },
        { exportedAt: now, appCommit: APP_COMMIT },
      )
      const v = verifyExport(exp, { journal: data.journal.count, shadow: data.shadow.count, fills: data.fills.count, ...(data.sessions ? { sessions: data.sessions.count } : {}) })
      if (!v.ok) {
        setStatus({ error: v.error, comparison: v.comparison }) // HARD FAILURE — do not download
        return
      }
      downloadJson(exp, exportFilename(now))
      setStatus({ ok: true, comparison: v.comparison, filename: exportFilename(now), exportedAt: now, sessionsError: data.sessionsError || null })
    } catch (e) {
      setStatus({ error: 'Export failed: ' + ((e && e.message) || 'unknown error') })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="panel export-panel">
      <h2>Cloud records — export <span className="acct-ro">read-only · Journal + Shadow Ledger + broker fills + session declarations</span></h2>
      <div className="reads-hint export-hint">
        Downloads one verified file of your cloud records: every Journal entry, Shadow Ledger call, saved broker fill
        and session declaration, exactly as stored (ids, times and grades included). It does <b>not</b> hold your
        trade histories or daily notes — they are kept in this browser; back them up above. Keep the file somewhere
        other than this computer. There is no restore button: the file is your own record of the cloud data.
      </div>
      <div className="acct-actions">
        <button className="primary" onClick={run} disabled={busy}>{busy ? 'Exporting…' : 'Export cloud records'}</button>
      </div>

      {status && status.error ? (
        <div className="auth-error export-err">
          <b>{status.error}</b>
          {status.comparison ? (
            <ul className="export-cmp">
              {status.comparison.map((c) => (
                <li key={c.collection} className={c.match ? '' : 'export-cmp--bad'}>
                  {c.collection}: Firestore {c.source} vs export {c.export} {c.match ? '✓' : '✗ MISMATCH'}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {status && status.ok ? (
        <div className="export-ok">
          ✓ Verified export downloaded — <span className="sl-mono">{status.filename}</span>
          <ul className="export-cmp">
            {status.comparison.map((c) => (
              <li key={c.collection}>{c.collection}: {c.export} docs (matches Firestore {c.source}) ✓</li>
            ))}
          </ul>
          {status.sessionsError ? <p className="reads-hint">Session declarations were not included: they could not be read ({status.sessionsError === 'permission-denied' ? 'their database rules are not published yet' : status.sessionsError}). Your Journal, Shadow Ledger and fills are complete in this file.</p> : null}
        </div>
      ) : null}
    </div>
  )
}
