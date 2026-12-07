// VISUAL-FIRST TERMINAL V2 — the session tape with its day and account picker, as the Scalper desk's centerpiece (and the
// Review desk's trade picker). Reads the execution snapshot the shell already builds (review/executionSnapshot.js); a
// day without rows is never drawn as a $0 day, and a history that does not reconcile draws nothing.
import { useMemo, useState } from 'react'
import { SessionTape, tapeModel } from './SessionTape.jsx'
import { fmtTradeDate } from '../../journal/journalView.js'
import { Icon } from '../Icon.jsx'

const short = (day) => fmtTradeDate(day).replace(/, \d{4}$/, '')

export default function DayTape({ execSnap, tradeDate, id = 'tape', title = 'Session tape', window: win = null, onOpenTrip = null, onImport = null, onSelect = null, initialDay = null, initialAccount = null, className = '' }) {
  const ready = execSnap && execSnap.status === 'ready'
  const accounts = ready ? (execSnap.accounts || []).filter((a) => a.list && a.list.length) : []
  const [acct, setAcct] = useState(initialAccount)
  const block = accounts.find((a) => a.account === acct) || accounts[0] || null
  const days = useMemo(() => (block ? [...new Set(block.list.map((r) => r.day))].sort() : []), [block])
  const [pick, setPick] = useState(initialDay)
  const day = days.includes(pick) ? pick : days[days.length - 1] || null
  const model = useMemo(() => (block && day ? tapeModel(block, day) : null), [block, day])
  const i = day ? days.indexOf(day) : -1

  if (!model) {
    // the designed empty state: the clock frame, the reason, the one way forward — no invented trades or prices
    return (
      <section className={`db-chart term-tape term-tape--empty ${className}`} aria-labelledby={`${id}-h`} data-testid={`${id}-empty`}>
        <div className="db-chart__head"><span className="db-chart__icon" aria-hidden="true"><Icon name="review" size={16} /></span><h3 id={`${id}-h`} className="db-chart__t" tabIndex={-1}>{title}</h3></div>
        <div className="term-empty">
          <div className="term-empty__art" aria-hidden="true">
            {[18, 34, 12, 46, 24, 30].map((w, k) => <span key={k} style={{ width: `${w}%`, marginLeft: `${(k * 13) % 40}%` }} />)}
          </div>
          <div className="term-empty__t">
            <p><b>{!execSnap ? 'No trades on this device yet.' : !ready ? 'Withheld: your CSV history does not reconcile yet.' : 'This history holds no round trips yet.'}</b></p>
            <p className="tdy-muted">{!execSnap || ready ? 'Import your Tradovate Performance or NinjaTrader Executions CSV and each trading day appears here as a tape: every round trip on the ET clock, how long you held it, what it made before fees, and how soon you re-entered after a loss.' : 'Open Review to see which check failed; nothing is drawn until it does.'} The outline above is a placeholder, not data.</p>
            {onImport ? <p><button type="button" className="tdy-act" onClick={onImport}>{!execSnap || ready ? 'Import CSV in Review' : 'Open Review'}</button></p> : null}
          </div>
        </div>
      </section>
    )
  }

  const nav = (
    <span className="term-nav" role="group" aria-label="Trading day shown">
      {accounts.length > 1 ? (
        <select className="term-nav__acct" aria-label="Account label" value={block.account} onChange={(e) => setAcct(e.target.value)}>
          {accounts.map((a) => <option key={a.account} value={a.account}>{a.account}</option>)}
        </select>
      ) : null}
      <button type="button" className="db-navbtn" aria-label="Previous trading day" disabled={i <= 0} onClick={() => setPick(days[i - 1])}>‹</button>
      <span className="term-nav__day" aria-live="polite">{short(day)}{day === tradeDate ? ' · today' : ''}</span>
      <button type="button" className="db-navbtn" aria-label="Next trading day" disabled={i >= days.length - 1} onClick={() => setPick(days[i + 1])}>›</button>
    </span>
  )
  return <SessionTape key={`${block.account}|${day}`} id={id} title={title} model={model} nav={nav} window={day === tradeDate ? win : null} nowMs={day === tradeDate && win ? Date.now() : null} onOpenTrip={onOpenTrip} onSelect={onSelect} className={className} />
}
