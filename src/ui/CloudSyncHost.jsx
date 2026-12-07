// CLOUD HISTORY P2 — runs the automatic sync of the current history (useCloudSync.js) and hands its state and actions to
// the app. A lazy chunk: built only with VITE_CLOUD_SYNC=1 (App.jsx), so a P1 build ships none of the sync engine.
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useCloudSync, cloudDeps } from './useCloudSync.js'

export default function CloudSyncHost({ onChange, onOpenChip, ...props }) {
  const api = useCloudSync(props)
  const deps = useMemo(() => (props.db && props.scope ? cloudDeps({ db: props.db, scope: props.scope }) : null), [props.db, props.scope])
  useEffect(() => { onChange({ ...api, deps }) }, [api.status, api.link, api.outboxProblem, deps]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onChange(null), []) // eslint-disable-line react-hooks/exhaustive-deps
  // the header chip, rendered into App's slot (App holds no sync code of its own)
  const [slot, setSlot] = useState(null)
  useEffect(() => { setSlot(typeof document !== 'undefined' ? document.getElementById('ch-chip-slot') : null) }, [])
  return slot ? createPortal(<CloudSyncChip sync={api} onOpen={onOpenChip} />, slot) : null
}

// the header's one-line sync state (phones: a dot + a word or two). "Synced" only with the time of this tab's last verified
// round, and only while nothing waits; a tab that does not sync says so.
const LABEL = { syncing: 'Syncing', conflicts: 'Choose', offline: 'Offline', paused: 'Paused', 'paused-cap': 'Paused', follower: 'Other tab', stopped: 'Stopped', error: 'Retrying', starting: 'Starting', off: 'Off' }
const clock = (iso) => { const d = new Date(iso); if (Number.isNaN(d.getTime())) return null; return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) }
export function syncLabel(st) {
  const ph = (st && st.phase) || 'starting'
  if (ph !== 'idle') return LABEL[ph] || ph
  if (st.pendingLocal) return 'Sending soon'
  if (st.pendingCloud) return 'Receiving'
  const at = st.lastSyncAt ? clock(st.lastSyncAt) : null
  return at ? `Synced ${at}` : 'Starting'
}
export function CloudSyncChip({ sync, onOpen }) {
  if (!sync || !sync.link) return null
  const ph = (sync.status && sync.status.phase) || 'starting'
  const label = syncLabel(sync.status)
  const warn = ['conflicts', 'stopped', 'error', 'paused-cap'].includes(ph) || Boolean(sync.outboxProblem)
  return (
    <button type="button" className={`ch-chip ch-chip--${warn ? 'warn' : label.startsWith('Synced') ? 'ok' : 'off'}`} onClick={onOpen} data-testid="ch-chip"
      aria-label={`Cloud sync: ${label}. Open Accounts & backup`} title={(sync.status && sync.status.message) || 'Cloud sync'}>
      <span className="ch-chip__dot" aria-hidden="true" />{warn ? <span className="ch-chip__mark" aria-hidden="true">!</span> : null}<span className="ch-chip__text">Cloud · {label}</span>
    </button>
  )
}
