// Session Check · Step 4 Discipline as a session flow: Before trading -> Trading -> Limit reached, then After the
// session. Presentation only — the loss-limit check is computed exactly as before (engine + session/check.js) from
// the same counts; this only says where the trader is and what is needed before another trade.
//   - Missing counts are never read as 0: "Not started trading" is an explicit self-report of 0 and 0.
//   - The +1 buttons adjust a self-report the trader already made — never a broker count, never a missing count.
//   - After the session, the Lab's CSV counts are shown beside the session as RETROSPECTIVE evidence only.

import { useEffect, useRef, useState } from 'react'
import { fmtEtClock } from '../../engine/gates.js'

export const UNDO_MS = 60 * 1000
const SOURCE_SHORT = { broker: 'broker verified', self: 'self-reported', mixed: 'partly self-reported, partly broker — not fully verified', stale: 'stale broker count — not verified', none: 'not verified' }

const SOURCE_TEXT = {
  broker: 'from your broker — verified per account and contract',
  self: 'self-reported by you — not broker verified',
  mixed: 'partly self-reported, partly from your broker — not fully verified',
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

// window: the engine's session-window gate { pass, status, opensAt } (policy SW-3) — shown here so the card never reads
// as "only the counts are needed" outside the window. csvWarn: 'trades' | 'losing trades' | null — the imported CSV for THIS trade date shows
// more than recorded (display only; the CSV never changes a count or a check).
// windowShut: no SW-3 window remains for THIS trade date (it is still the calendar day whose window closed, or that has
// no window) — a missing count is then not pressed for (the check still stays incomplete: nothing is assumed or passed).
export function SessionFlow({ d, limits, tradeDate, recordCounts, brokerStale, editOpen, window: win = null, csvWarn = null, windowShut = false, children }) {
  const [said, setSaid] = useState('') // screen-reader announcement of the last change made here
  // Undo of the last quick change only: { trades, losses } before it, what it produced, and when. Offered for one
  // minute, and dropped as soon as the counts change any other way (typed, broker, roll) — never an hours-later way out
  // of a limit.
  const [undo, setUndo] = useState(null)
  // The count editor opens when a check needs it and then stays open until the trader closes it: closing it from here
  // (both counts now entered, or a refused entry) hid the field being typed in and dropped keyboard focus to the page.
  // the reset's trade date (UX L-N4a): the counts must be entered, so the editor opens by itself
  // a reset today presses for counts — unless no SW-3 window remains for this trade date (UX M2: then they are optional)
  const [editShown, setEditShown] = useState(Boolean(editOpen) || Boolean(d.resetToday && d.phase === 'unknown' && !windowShut))
  useEffect(() => { if (editOpen) setEditShown(true) }, [editOpen])
  useEffect(() => { if (d.resetToday && d.phase === 'unknown' && !windowShut) setEditShown(true) }, [d.resetToday, d.phase, windowShut])
  useEffect(() => { setUndo(null) }, [tradeDate])
  useEffect(() => {
    if (undo && (d.trades !== undo.after.trades || d.losses !== undo.after.losses)) setUndo(null)
  }, [d.trades, d.losses]) // eslint-disable-line react-hooks/exhaustive-deps
  const tell = (trades, losses) => setSaid(`Recorded: ${trades} of ${limits.maxTrades} trades, ${losses} of ${limits.maxLosses} losing trades.`)
  const stale = () => setSaid('Not recorded: the counts changed in another tab or window — check them above, then tap again.')
  const record = (trades, losses) => {
    const r = recordCounts(trades, losses, tradeDate)
    if (r === false) { setUndo(null); return } // the trade date rolled: nothing written
    if (r === 'stale') { setUndo(null); stale(); return } // another tab moved the counts on: they are shown now, nothing written
    setUndo({ trades: d.trades, losses: d.losses, after: { trades, losses }, atMs: Date.now(), tradeDate }); tell(trades, losses)
  }
  const undoLive = (u) => Boolean(u) && d.source === 'self' && u.tradeDate === tradeDate && Date.now() - u.atMs < UNDO_MS
  const undoOpen = undoLive(undo)
  // drop the Undo exactly when its minute is up (not on the next clock tick); keep focus if it was on the button
  useEffect(() => {
    if (!undo) return undefined
    const id = setTimeout(() => {
      const wasFocused = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.undo === '1'
      if (wasFocused) headRef.current?.focus() // move focus before the button goes, never to the page
      setUndo(null)
    }, Math.max(0, undo.atMs + UNDO_MS - Date.now()))
    return () => clearTimeout(id)
  }, [undo])
  // A button that was just used can disappear ("Not started trading", the +1s at the limit, Undo) or become disabled:
  // keyboard focus then falls to the page. Put it on the phase heading instead, after the new state has rendered.
  const headRef = useRef(null)
  const acted = useRef(false)
  useEffect(() => {
    if (!acted.current) return
    acted.current = false
    const a = document.activeElement
    if (!a || a === document.body || a.disabled || !a.isConnected) headRef.current?.focus()
  }, [d.phase, d.trades, d.losses])
  const act = (fn) => () => { acted.current = true; fn() }
  const tally = d.trades == null || d.losses == null ? null : <><b>{d.trades} of {limits.maxTrades}</b> trades · <b>{d.losses} of {limits.maxLosses}</b> losing</>
  const head = {
    unknown: d.canNotStart ? `Start trade date ${tradeDate}` : windowShut ? `Trade date ${tradeDate} · counts not recorded` : d.csvActivity ? 'Counts needed — your CSV shows trades' : 'Before your first trade',
    'not-started': 'No trades yet — counts clear', // never "Ready": the window and the other checks decide that
    trading: 'Trading',
    limit: 'Limit reached — done for this trade date',
    conflict: 'Counts disagree — resolve before trading',
    invalid: 'Counts need correcting — resolve before trading',
  }[d.phase]
  return (
    <div className={`sflow sflow--${d.phase}`}>
      <div className="sflow__head">
        <h3 className="sflow__phase" ref={headRef} tabIndex={-1}>{head}</h3>
        {tally ? <span className="sflow__tally">{tally}</span> : null}
      </div>
      {SOURCE_TEXT[d.source] ? <div className="sflow__src">Counts {d.source === 'mixed' && (d.trades == null || d.losses == null) ? 'partly self-reported — the other count is not entered yet' : SOURCE_TEXT[d.source]} · trade date {tradeDate} · reset at 18:00 ET</div> : null}

      {win && !win.pass && d.phase !== 'limit' ? (
        <p className="sflow__window"><b>{win.status === 'market-closed' ? 'Market closed' : win.status === 'unavailable' ? 'Market status unavailable' : 'Outside the session window'}</b> — {win.status === 'before' ? `no trade before it opens at ${fmtEtClock(win.opensAt)}` : win.status === 'unavailable' ? 'no trade until the market calendar can confirm a trading day' : 'no trade until the window opens on the next trading day'}.</p>
      ) : null}
      {csvWarn && d.phase !== 'unknown' ? (
        <p className="sflow__csv">Your imported CSV for trade date {tradeDate} shows more {csvWarn} than recorded here — <b>correct the counts before another trade</b> (use the CSV’s count above, or edit below).</p>
      ) : null}
      <p className="sflow__next" id="sflow-next">
        {d.staleLimit ? <>The broker&apos;s last read (<b>stale</b>{brokerStale ? `, ${brokerStale}` : ''}) already shows a limit reached. Refresh the broker; until then treat the day as done.</>
          : d.phase === 'invalid' ? <>More losing trades than trades taken is not possible — a losing trade is one of the trades taken. <b>Before another trade</b>, correct the counts below; until then this check stays incomplete. Nothing was changed for you.</>
          : d.attention === 'conflict' ? <>Your count differs from the broker&apos;s. <b>Before another trade</b>, refresh the broker or correct your entry — until they agree this check stays incomplete.</>
          : d.attention === 'stale' ? <>The broker&apos;s counts are <b>stale</b>{brokerStale ? ` (${brokerStale})` : ''} and are not used. <b>Before another trade</b>, refresh the broker or say where you are yourself.</>
            : d.phase === 'unknown' && d.restoreProblem ? <><b>Today&apos;s Session Check entries on this device could not be restored</b> (the saved record was unreadable). Nothing is assumed: <b>enter both counts</b> for trade date {tradeDate} below — the one-tap start is not offered today.</>
            : d.phase === 'unknown' && d.journalActivity ? <><b>Needed:</b> your Journal already holds {plural(d.journalRecords, 'record', 'records')} for trade date {tradeDate} — enter your counts below (the Journal is never the count).</>
            : d.phase === 'unknown' && d.resetToday && windowShut && !d.canNotStart ? <><b>Today&apos;s records were erased by a reset.</b> No SW-3 window remains for trade date {tradeDate}, so <b>no counts are needed now</b> — this trade date&apos;s loss-limit check stays <b>not complete</b>. Enter counts below only if you want this tab&apos;s record complete.</>
            : d.phase === 'unknown' && d.resetToday ? <><b>Today&apos;s records were erased by a reset</b>, so no stored count for trade date {tradeDate} is used. <b>Enter your real counts</b> below (self-reported); the Discipline check stays incomplete until both are known.</>
            : d.phase === 'unknown' && windowShut && !d.canNotStart && d.source !== 'stale' ? <>No SW-3 window remains for trade date {tradeDate} — no trade is permitted under it — so <b>no counts are needed now</b> — your imported CSV is shown as a review. This trade date&apos;s loss-limit check stays <b>not complete</b> (the CSV never completes it). Enter counts below only if you want this tab&apos;s record to be complete.</>
            : d.phase === 'unknown' && d.csvActivity && d.source !== 'stale' ? <><b>Needed:</b> your imported CSV already shows round trips for trade date {tradeDate} — enter your counts below, or use the CSV’s above once you have checked them (the CSV alone never completes this check: you confirm).</>
            : d.phase === 'unknown' && !d.canNotStart ? <><b>Needed:</b> finish entering <b>both</b> counts for trade date {tradeDate} below — the Discipline check stays incomplete until both are known.</>
            : d.phase === 'unknown' ? <>The Session Check does not know your trades for trade date {tradeDate} — nothing is assumed, and the Discipline check stays incomplete until you say. <b>Start session</b> records <b>0 trades and 0 losing trades</b>, self-reported (not broker verified), for this trade date only. Use it only if you have taken no trade since the 18:00 ET roll.</>
              : d.phase === 'not-started' ? <>Session started: 0 trades, 0 losing trades recorded. Trading also needs an open session window and the other session checks — see the summary. Record each trade here before the next.</>
                : d.phase === 'trading' ? <><b>Before another trade:</b> make sure every trade you have taken this session is counted.</>
                  : <>{d.hit === 'trades' ? `${d.trades} of ${limits.maxTrades} trades reached` : d.hit === 'losses' ? `${d.losses} of ${limits.maxLosses} losing trades reached` : 'A limit reached'} — no more trades until the 18:00 ET roll.{d.latched ? ' Kept on this device — see Restriction above.' : ''}</>}
      </p>

      <div className="sflow__actions">
        {d.canNotStart ? (
          <button type="button" className="sflow__btn sflow__btn--go" onClick={act(() => record(0, 0))} aria-describedby="sflow-next">Start session — no trades yet</button>
        ) : null}
        {d.canRecord ? (
          <>
            <button type="button" className="sflow__btn" onClick={act(() => record(d.trades + 1, d.losses))}>+1 trade taken</button>
            <button type="button" className="sflow__btn" onClick={act(() => record(d.trades, d.losses + 1))} disabled={!d.canAddLoss} aria-disabled={!d.canAddLoss}>Last trade was a loss (+1 losing)</button>
          </>
        ) : null}
        {undoOpen ? <button type="button" data-undo="1" className="sflow__btn sflow__btn--quiet" onClick={act(() => {
          const u = undo
          setUndo(null)
          if (!undoLive(u)) return // re-checked at the click: an expired Undo (sleep, a late tick) never reverses anything
          // the Undo of the change that reached a limit is the ONE way to lift the limit latch (App.jsx recordCounts)
          const r = recordCounts(u.trades, u.losses, tradeDate, { undo: true })
          if (r === 'stale') stale()
          else if (r !== false) tell(u.trades, u.losses)
        })}>Undo last change</button> : null}
      </div>
      {d.canRecord && !d.canAddLoss ? <div className="sflow__hint">Losing trades cannot outnumber trades taken: record the next trade first.</div> : null}
      {d.phase === 'trading' || d.phase === 'not-started' ? (
        <p className="sflow__left">
          Limit reached after <b>{plural(d.tradesLeft, 'more trade', 'more trades')}</b> or <b>{plural(d.lossesLeft, 'more losing trade', 'more losing trades')}</b>.
          {' '}A count, not permission to trade — the window and the other checks still decide.
        </p>
      ) : null}

      <div className="lab-vh" role="status" aria-live="polite">{said}</div>
      <details className="sflow__edit" open={editShown} onToggle={(ev) => setEditShown(ev.currentTarget.open)}>
        <summary>{d.phase === 'unknown' && d.resetToday && !(windowShut && !d.canNotStart) ? 'Enter today’s counts' : d.phase === 'unknown' ? (windowShut && !d.canNotStart ? 'Enter this trade date’s counts (optional now)' : 'Already traded this trade date? Enter your counts instead') : d.latched ? 'Record more trades (a lower count does not lift the limit)' : 'Correct the counts'}</summary>
        {children}
      </details>
    </div>
  )
}

// After the session — the completed-session review, filled from the imported Performance CSV for each trade date. Only
// what the CSV supports is stated: completed round trips, how many won / lost / broke even BEFORE fees, and the day's
// gross P&L before fees. What it cannot say — fees per trade, positions still open, the hours the export covers, trade
// attempts, a broker's or evaluation firm's own trade-count rule — is named as not known. Never changes a check, an
// earlier verdict or a live count; never written to the Journal; needs no count to be entered to be shown.
const VERDICT_WORD = { complete: 'Checks complete', incomplete: 'Checks incomplete', failed: 'Check failed' }
const STEP_STATE = { pass: 'passed', fail: 'failed', incomplete: 'not complete' }
export const fmtCents = (c) => {
  if (c == null || !Number.isFinite(c)) return null
  const v = (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${c > 0 ? '+' : c < 0 ? '−' : ''}$${v}`
}
// a: App's afterSession · limits: config.gates.lossLimit · top: shown above the steps (no trade is possible for the rest
// of the day) rather than inside Step 4
const usdAbs = (c) => '$' + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export function AfterSession({ a, tradeDate, onOpenLab, limits = null, top = false }) {
  if (!a || (!a.today && !a.previous)) return null
  // on top the review sits before the page's h2 "Current Session Check": its own heading is an h2 there (rows h3)
  const H = top ? 'h2' : 'h3', HR = top ? 'h3' : 'h4'
  const dayLabel = (iso) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
  const row = (r, day, current) => {
    // the SAME rule as the declaration (session/declaration.js declarationFeeOffer, carried by reconcileWithCsv as feeOffer)
    const o = r.feeOffer || null
    const fees = o && o.kind === 'conflict' ? 'your broker summary and the fee you typed disagree — check them in the Lab'
      : r.feesEntered || (o && o.kind === 'typed') ? 'entered in the Lab (fees are per day — the net result is in the Lab)'
        : o && o.prefillCents != null ? `${usdAbs(o.prefillCents)} from your broker summary for this date (user-supplied) — the net result is in the Lab`
          : o && o.kind === 'estimated' ? `estimated ${usdAbs(o.estimateCents)} ${o.part ? 'part from your own figures, part from your fee rate' : 'from your fee rate'} — an estimate, not your statement`
            : r.feesEntered == null ? 'not known' : 'not entered — net P&L and the losing count after commission are not known'
    const seen = !current && a.seen ? a.seen[day] : null
    return (
      <div className="aftr__row" key={day}>
        <HR className="aftr__day" id={current ? 'aftr-today' : 'aftr-done'}>
          Trade date {day}{' '}
          <span className="aftr__when">{current ? (a.windowShut ? '· today — the SW-3 window has closed; this trade date ends at the 18:00 ET roll' : '· this session — still open') : '· completed at the 18:00 ET roll'}</span>
        </HR>
        <dl className="aftr__facts">
          <dt>Reconstructed round trips</dt>
          <dd>
            <b>{r.csvTrades}</b>{r.accounts > 1 ? ` across ${r.accounts} account labels, added together here` : ''}{' '}
            <span className="aftr__note">(flat to flat — partial fills, scale-outs and re-entries inside one round trip are not counted separately; not your broker&apos;s or evaluation firm&apos;s own trade count)</span>
          </dd>
          <dt>Before fees</dt>
          <dd>
            {r.winnersGross == null ? 'winners not known' : <><b>{r.winnersGross}</b> won</>} · <b>{r.csvLosersGross}</b> lost
            {r.breakEvenGross == null ? <> · break-even not known</> : null}
            {r.breakEvenGross == null ? null : <> · <b>{r.breakEvenGross}</b> break-even</>}
            {r.csvTrades ? <span className="aftr__note"> (once commission is charged at least {r.csvLosersGross + (r.breakEvenGross || 0)} lost — a break-even or small winner can become a loss)</span> : null}
          </dd>
          <dt>Gross P&amp;L</dt>
          <dd>{r.grossCents == null ? 'not known' : r.csvTrades === 0 ? 'no settled round trips' : <><b className={r.grossCents < 0 ? 'aftr__neg' : undefined}>{fmtCents(r.grossCents)}</b> before fees</>}</dd>
          <dt>Fees</dt>
          <dd>{fees}</dd>
          <dt>Incomplete positions</dt>
          <dd>{r.provisional ? <><b className="aftr__warn">{r.provisional}</b> provisional round trip{r.provisional === 1 ? '' : 's'} (a position open at the end of the file) — not counted; check {r.provisional === 1 ? 'it' : 'them'} in the Lab</> : 'none in the file'}</dd>
          <dt>Export coverage</dt>
          <dd>{r.unproven == null ? 'not known — the CSV has no time range'
            : r.unproven === 0 ? 'complete — the imported files cover these days in full'
              : <><b>{r.unproven}</b> of {r.csvTrades} not proven complete by the imported files (the CSV has no time range){r.ownerConfirmed ? <> — you confirmed the export boundaries for {r.ownerConfirmed} (your confirmation, not file proof)</> : '; answer the export-boundary questions in Review'}</>}</dd>
          {limits ? <>
            {/* V1.7 terminology audit: a reconstructed round trip is not necessarily one trade as the broker, the
                evaluation firm or the trader's own count records it — the comparison is stated as such, never as a breach */}
            <dt>Round trips vs. your limits</dt>
            <dd data-testid="aftr-limits">
              {r.csvTrades > limits.maxTrades ? <span className="aftr__warn">{r.csvTrades} round trips — more than the {limits.maxTrades}-trade limit, if each round trip is counted as one trade.</span> : <>{r.csvTrades} of {limits.maxTrades} round trips.</>}{' '}
              {r.csvLosersGross >= limits.maxLosses ? <span className="aftr__warn">{r.csvLosersGross} lost before fees — at or above the {limits.maxLosses}-losing-trade limit, counted the same way.</span> : <>{r.csvLosersGross} of {limits.maxLosses} losing before fees (possibly more after commission).</>}{' '}
              <span className="aftr__note">Round trips are rebuilt from the CSV (flat to flat). Your own count and your broker&apos;s or evaluation firm&apos;s count may differ, so this is not a verified limit breach; the Session Check uses the counts you enter.</span>
            </dd>
          </> : null}
          {current ? null : <>
            <dt>Session Check then</dt>
            <dd>{seen
              ? <>{VERDICT_WORD[seen.state] || VERDICT_WORD.incomplete} · Discipline {STEP_STATE[seen.discipline] || 'not complete'} · counts {SOURCE_SHORT[seen.source] || 'not verified'} <span className="aftr__note">(last shown in this tab while the window was open, at {fmtEtClock(seen.atMin)} — kept as it was; this CSV does not change it)</span></>
              : <span className="aftr__note">not seen in this tab while the window was open — whatever it showed then stands; this CSV does not change it</span>}</dd>
          </>}
        </dl>
        {r.sessionTrades != null ? (
          <div className="aftr__cmp">
            {current ? 'This session' : 'Recorded in this tab during that session'}: {plural(r.sessionTrades, 'trade', 'trades')}, {r.sessionLosses == null ? 'losing count unknown' : `${r.sessionLosses} losing`} ({SOURCE_SHORT[r.sessionSource] || 'not verified'}).{' '}
            {r.tradesMatch == null ? <span className="aftr__note">{r.notComparedWhy === 'provisional' ? 'Not compared: the CSV has provisional round trips — check them in the Lab first.' : 'Not compared: the CSV covers several accounts; this session’s count may cover fewer.'}</span>
              : r.tradesMatch ? <span className="aftr__ok">Trade count matches.</span>
              : r.csvTrades > r.sessionTrades ? <span className="aftr__warn">The CSV shows more completed trades than {current ? 'this session recorded' : 'were recorded'}.</span>
                : <span className="aftr__warn">The CSV shows fewer completed trades — a position still open, or a CSV exported before the session ended, would explain it; otherwise check which is right.</span>}{' '}
            {r.lossesUnderRecorded ? <span className="aftr__warn">The CSV proves more losing trades than were recorded.</span> : null}
          </div>
        ) : current ? <div className="aftr__cmp">{a.windowShut ? 'No counts were recorded in this tab for this trade date — none are needed to see this review.' : 'This session’s counts were not recorded.'}</div> : null}
      </div>
    )
  }
  return (
    <section className={`aftr${top ? ' aftr--top panel' : ''}`} aria-labelledby="aftr-h" id="sc-review">
      <div className="aftr__top">
        <H id="aftr-h" className="aftr__h" tabIndex={-1}>Session review · from your imported Performance CSV</H>
        <span className="aftr__badge">Review only — not part of the current Session Check</span>
      </div>
      {top ? <p className="aftr__note aftr__lead">The SW-3 window is closed for the rest of today, so the review comes first. The Session Check below is for trade date {tradeDate}; this CSV never completes, passes or changes it.</p> : null}
      {a.today ? row(a.today, tradeDate, true) : null}
      {a.pastDays && a.pastDays.length > 1 ? (
        <label className="aftr__pick">
          <span>Completed trade date</span>
          <select value={a.prevTradeDate || ''} aria-describedby="aftr-done" onChange={(ev) => a.pickDay && a.pickDay(ev.target.value)}>
            {a.pastDays.map((d) => <option key={d} value={d}>{d} · {dayLabel(d)}{a.pastTrips && a.pastTrips[d] != null ? ` · ${plural(a.pastTrips[d], 'round trip', 'round trips')}` : ''}</option>)}
          </select>
        </label>
      ) : null}
      {a.previous ? row(a.previous, a.prevTradeDate, false) : null}
      <p className="aftr__note">
        Not in the CSV: trade attempts (orders that did not fill) and your broker&apos;s or evaluation firm&apos;s own
        trade-count rule, which may count fills or entries differently. Review only, filled in when you import a CSV. It never changes a Session Check verdict you saw during the session,
        is never used as a count for a later trade date, and writes nothing — {a.csvOff === 'unknown' ? <>syncing a CSV to the Journal is paused until the cockpit can confirm your reset status — reload to try again.</> : a.csvOff ? <>after a reset, enter your trades in the Journal yourself with Add a trade (syncing a CSV to the Journal is off).</> : <>adding trades to the Journal stays a separate
        step you confirm (More · Journal).</>}
      </p>
      {onOpenLab ? <div><button type="button" className="sc-link-btn aftr__lab" onClick={onOpenLab}>Open the Lab</button></div> : null}
    </section>
  )
}
