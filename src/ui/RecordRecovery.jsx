// SC-R1.3 — device records this build cannot read (storage/recordGuard.js): said in plain words, kept, never written over.
import { useState } from 'react'

export default function RecordRecovery({ held, onDownload, onSetAside }) {
  const [error, setError] = useState(null)
  if (!held.length) return null
  const newer = held.filter((h) => h.state === 'newer'), damaged = held.filter((h) => h.state === 'damaged')
  const names = (list) => list.map((h) => h.label).join(', ')
  return (
    <section className="app__signout-warn record-recovery" role="status" aria-label="Records that need attention" data-testid="record-recovery">
      <div>
        {newer.length ? <p>Saved by a newer version of the app: {names(newer)}. Reload after the app has updated and they should be back.</p> : null}
        {damaged.length ? <p>On this device, these could not be read: {names(damaged)}.</p> : null}
        <p>Nothing was deleted. New entries of this kind are not saved here until you set the old record aside.</p>
        {error ? <p role="alert">{error}</p> : null}
      </div>
      {held.map((h) => (
        <span key={h.key} className="record-recovery__acts">
          <button type="button" className="app__signout" onClick={() => onDownload(h)}>Download {h.label}</button>
          <button type="button" className="app__signout" onClick={() => { const r = onSetAside(h); setError(r.ok ? null : `Not set aside: ${r.message}.`) }}>Set aside {h.label} (keeps a copy) and start fresh</button>
        </span>
      ))}
    </section>
  )
}
