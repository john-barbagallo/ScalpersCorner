// JOURNAL → SESSIONS (Session Management & Risk Intelligence V1): every trade date with a Journal record, a stored session
// or a CSV day on this device, newest first, with its declaration status — so a missing or conflicting session is seen
// where the trades are. A row opens that day's declaration in place and can show only that day's trades.
// Pure presentation over session/sessionReconcile.js.

import { useId, useMemo, useState } from 'react'
import { sessionRows } from '../../session/sessionReconcile.js'
import { fmtTradeDate } from '../../journal/journalView.js'
import SessionDeclaration, { StatusChip } from './SessionDeclaration.jsx'

const PAGE = 10

export default function JournalSessions({ entries = [], sessions = {}, csvDays = null, onConfirm = null, onReopen = null, onShowDay = null, activeDay = 'all', error = null }) {
  const uid = useId().replace(/:/g, '')
  const rows = useMemo(() => sessionRows({ entries, sessions, csvDays, limit: 400 }), [entries, sessions, csvDays])
  const [open, setOpen] = useState(null)
  const [more, setMore] = useState(PAGE)
  const [said, setSaid] = useState('')
  const notDeclared = rows.filter((r) => r.status === 'not-declared' || r.status === 'reopened').length
  const attention = rows.filter((r) => r.status === 'attention').length
  if (!rows.length && !error) return null
  const shown = rows.slice(0, more)
  return (
    <section className="jr-sessions" aria-labelledby={`${uid}-h`}>
      <div className="jr-sessions__head">
        <h3 id={`${uid}-h`} className="jr-sessions__h">Sessions</h3>
        <span className="jr-sessions__n">{rows.length} trade date{rows.length === 1 ? '' : 's'}{notDeclared ? ` · ${notDeclared} not declared` : ''}{attention ? ` · ${attention} need${attention === 1 ? 's' : ''} attention` : ''}{!notDeclared && !attention ? ' · all declared complete' : ''}</span>
      </div>
      {error ? <p className="ss-warn" role="alert">Your session declarations could not be read: {error}</p> : null}
      <ul className="jr-sessions__list">
        {shown.map((r) => {
          const isOpen = open === r.date
          const decl = r.session && r.session.declaration
          return (
            <li key={r.date} className={`jr-srow jr-srow--${r.status}${activeDay === r.date ? ' jr-srow--active' : ''}`}>
              <div className="jr-srow__main">
                <span className="jr-srow__date">{fmtTradeDate(r.date)}</span>
                <StatusChip status={r.status} small />
                <span className="jr-srow__facts">
                  {decl ? `Declared ${decl.trades} · ` : ''}Journal {r.journal.records}{r.csv ? ` · CSV ${r.csv.trades}` : ''}
                  {r.conflicts ? ` · ${r.conflicts} conflict${r.conflicts === 1 ? '' : 's'}` : ''}{r.missing ? ` · ${r.missing} missing` : ''}
                </span>
              </div>
              <div className="jr-srow__actions">
                {onShowDay && r.journal.records ? <button type="button" onClick={() => { onShowDay(r.date); setSaid(activeDay === r.date ? 'Showing every trade date.' : `Showing the ${r.journal.records} Journal record${r.journal.records === 1 ? '' : 's'} of ${fmtTradeDate(r.date)}.`) }} aria-pressed={activeDay === r.date}>Show only this date's trades</button> : null}
                <button type="button" aria-expanded={isOpen} aria-controls={`${uid}-${r.date}`} onClick={() => setOpen(isOpen ? null : r.date)}>{isOpen ? 'Close' : decl ? 'Review' : 'Declare'}</button>
              </div>
              {isOpen ? (
                <div id={`${uid}-${r.date}`} className="jr-srow__body">
                  <SessionDeclaration tradeDate={r.date} session={r.session} journal={r.journal} csvRow={csvDays && csvDays[r.date] ? csvDays[r.date] : null}
                    onConfirm={onConfirm ? (v, x, rev) => onConfirm(r.date, v, x, rev) : null} onReopen={onReopen ? (rev) => onReopen(r.date, rev) : null} headingLevel={4} idPrefix="jsd" />
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>
      <p className="lab-vh" role="status" aria-live="polite">{said}</p>
      {rows.length > more ? <div className="mt-actions"><button type="button" onClick={() => setMore((m) => m + PAGE)}>Show {Math.min(PAGE, rows.length - more)} more</button></div> : null}
    </section>
  )
}
