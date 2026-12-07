// Trade Review Lab — "Dates covered": which ES trade dates the imported CSVs show, per account, and where an
// export appears to be missing. Derived from the imported rows only (review/coverage.js); nothing is stored.
// It also says plainly where the history lives: on this device when the device copy is working (deviceOn), otherwise
// only in this tab — and that the CSVs or a backup file are what survive anything else.

import { useMemo } from 'react'
import { dateCoverage } from '../../review/coverage.js'
import { plural } from './copy.js'
import { useSyncedHistory } from './syncedHistory.js'

const STATUS = {
  traded: { label: 'traded', cls: 'cov-day--traded' },
  'no-trades': { label: 'no trades in the export', cls: 'cov-day--none' },
  'not-covered': { label: 'not covered — no export includes this date', cls: 'cov-day--missing' },
}
const short = (day) => `${day.slice(5, 7)}/${day.slice(8, 10)}`

export default function CoverageSection({ state, trips, deviceOn = false, saveFailed = false }) {
  const synced = useSyncedHistory()
  const cov = useMemo(() => dateCoverage(state, trips), [state, trips])
  if (!cov.length) return null
  return (
    <div className="lab-section" id="lab-coverage">
      <h3 className="sl-h3">Dates covered</h3>
      <details className="lab-fine">
        <summary>How dates are counted</summary>
        <p>
          Trading dates (18:00 ET roll) shown by the CSVs imported in this tab. A Performance CSV does not state its
          export range, so each file covers its first to its last fill. Monday–Friday only; the Lab has no holiday
          calendar.
        </p>
      </details>
      {cov.map((a) => (
        <div key={a.account} className="cov-acct">
          <div className="cov-acct__head">
            <b>{a.account}</b>{' '}
            {a.first ? <span className="cal-sub">{a.first} → {a.last} · {plural(a.counts.traded, 'date')} traded · {plural(a.counts.noTrades, 'date')} without trades · {plural(a.counts.notCovered, 'date')} not covered</span> : null}
          </div>
          {a.counts.notCovered ? (
            <div className="lab-notice lab-notice--warn" role="note">
              Not covered: {a.days.filter((d) => d.status === 'not-covered').map((d) => d.day).join(', ')}. If you traded on
              {a.counts.notCovered === 1 ? ' that date' : ' those dates'}, import a Performance CSV that includes it — an export
              may overlap earlier ones; matching rows are counted once.
            </div>
          ) : null}
          <ul className="cov-days" aria-label={`Trade dates for ${a.account}`}>
            {a.days.map((d) => (
              <li key={d.day} className={`cov-day ${STATUS[d.status].cls}`} title={`${d.day}: ${STATUS[d.status].label}`}>
                <span aria-hidden="true">{short(d.day)}</span>
                <span className="lab-vh">{d.day}: {STATUS[d.status].label}{d.trips ? `, ${plural(d.trips, 'round trip')}` : ''}</span>
                {d.trips ? <span className="cov-day__n" aria-hidden="true">{d.trips}</span> : null}
              </li>
            ))}
          </ul>
          <div className="cov-files cal-sub">
            {a.spans.map((s, i) => <span key={i} className="cov-file">{s.fileName}: {s.from === s.to ? s.from : `${s.from} → ${s.to}`}</span>)}
          </div>
        </div>
      ))}
      {deviceOn && saveFailed ? (
        <div className="lab-notice lab-notice--info" role="note">
          <b>The latest changes are not saved on this device.</b> The last copy saved here is unchanged and comes back on
          reload, but what changed since then does not until a save succeeds — use Try again, or Save trading history to
          keep a backup file. Keep every day&apos;s Performance CSV as well.
        </div>
      ) : deviceOn ? (
        // V1.5: the storage truth is a short visible line here (the context bar says it too); the rest folds away
        <div className="cov-store" role="note">
          <b>Kept on this device.</b> {synced === 'archived' ? 'A cloud copy was made of it' : synced ? 'Cloud sync is set up for it' : 'Not a cloud backup'} — keep every day&apos;s CSV.{' '}
          <details className="lab-fine lab-fine--inline">
            <summary>More</summary>
            <p>The imported trades are saved automatically in this browser and come back on
              reload. {synced ? 'A cloud copy of it is not a backup: while sync runs it changes with this one' : 'That copy is not a cloud backup and stays with this browser'} — keep every day&apos;s Performance CSV,
              or use Save trading history, to have a copy anywhere else.</p>
          </details>
        </div>
      ) : (
        <div className="lab-notice lab-notice--info" role="note">
          <b>This tab is not a permanent history.</b> Imported rows live in memory and are gone on reload. A saved
          review keeps your ideas, notes and typed figures — not the trades — so keep every day&apos;s Performance CSV
          (or export one longer range that includes all of them) to rebuild the history here.
        </div>
      )}
    </div>
  )
}
