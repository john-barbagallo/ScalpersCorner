// Session Check · Step 4 count assistance (2026-11-13, CSV-assisted counts + safe corrections). Presentation only.
//   CsvCounts        — what the imported CSV for THIS trade date supports, with one-tap adoption that only fills or raises
//                      a count (the losing count only with the trader's explicit after-fee confirmation)
//   LimitRestriction — the restriction's state (ACTIVE / ACTIVE · AWAITING CORRECTION / ACTIVE · CORRECTION ON RECORD), the
//                      correction of a mistaken entry (kept with the original reading; it never lifts the restriction) and
//                      the limit history of earlier dates (HISTORICALLY REACHED)
//   CountsInvalid    — impossible counts (losing > trades) at a reached limit, named, with the way to correct them
// The gate reads the counts exactly as before (engine + session/check.js); nothing here decides a check.
import { useEffect, useId, useState } from 'react'
import { NOTE_MIN, NOTE_MAX } from '../../session/limitAudit.js'

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const usd = (c) => `${c > 0 ? '+' : c < 0 ? '−' : ''}$${(Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const clock = (ms) => new Date(ms).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })
const focusSoon = (id) => setTimeout(() => document.getElementById(id)?.focus(), 0)
const FEE_TEXT = {
  supplied: 'fees supplied by you for this date (per day — never per trade)',
  estimated: 'fees estimated from your fee rate (per day — never per trade)',
  mixed: 'fees partly supplied, partly estimated (per day — never per trade)',
  conflict: 'your fee figures for this date disagree (see the Lab)',
  unknown: 'no fee source for this date',
}

export function CsvCounts({ offer, tradeDate, adopt, adopted = {}, importOff = false, latched = false, onCorrect = null }) {
  const [confirmLoss, setConfirmLoss] = useState(false)
  const [said, setSaid] = useState('')
  const cid = useId()
  // a confirmation is for the number it was given against: a newer CSV with another number needs it again (fin L3)
  const offered = offer ? offer.adoptLosses : null
  useEffect(() => { setConfirmLoss(false) }, [offered])
  if (!offer) return null
  const o = offer
  const doAdopt = (field, v) => {
    const ok = adopt(field, v, tradeDate)
    setSaid(ok ? `Recorded ${field === 'trades' ? `${plural(v, 'trade')} taken` : `${plural(v, 'losing trade')}`} from your CSV for trade date ${tradeDate} — self-reported, confirmed by you.` : 'Not recorded: the counts or the trade date changed — check them and tap again.')
    if (ok && field === 'losses') setConfirmLoss(false)
    // the button just pressed goes away: keep the place on the panel heading, never the page (UX review M2)
    focusSoon('ca-csv-h')
  }
  const one = o.accounts.length === 1
  const labels = o.accounts.length ? o.accounts.map((a) => (one ? a.label : `${a.label} (${plural(a.trips, 'round trip')})`)).join(', ') : plural(o.accountCount, 'account label')
  const settled = o.tradesAction === 'matches' && (o.lossesAction === 'matches' || o.lossesAction === 'more-recorded' || o.lossesAction == null)
  const facts = (
    <>
      <dl className="ca-csv__facts">
        <dt>Completed round trips</dt>
        <dd><b>{o.trips}</b>{o.provisional ? <> + <b>{o.provisional}</b> still open at the end of the file</> : null} · {labels}</dd>
        <dt>Lost before fees</dt>
        <dd>{o.losersGross == null ? 'not known' : <><b>{o.losersGross}</b>{o.breakEvenGross ? <> · {o.breakEvenGross} break-even</> : null}</>}{o.grossCents != null && o.accountCount <= 1 ? <> · {usd(o.grossCents)} gross</> : null} · {FEE_TEXT[o.feeState] || FEE_TEXT.unknown}</dd>
        <dt>Coverage</dt>
        <dd>{o.coverage === 'complete' ? 'the imported files cover these round trips in full'
          : o.coverage === 'partial' ? <>{o.unproven ? `${plural(o.unproven, 'round trip')} not proven complete by the files${o.ownerConfirmed ? ` — you confirmed the export boundaries for ${o.ownerConfirmed}` : ' (export boundaries)'}` : null}{o.unproven && o.provisional ? ' · ' : null}{o.provisional ? `${plural(o.provisional, 'position')} open at the end of the file` : null}</>
            : 'not known — the CSV has no time range'}</dd>
      </dl>
      <p className="ca__note" data-testid="ca-csv-scope">
        {importOff ? 'Broker import is off: this' : 'This'} is only what you uploaded{o.snapshot ? ', up to the moment you exported it — trades after that are not in it' : ''}, and only for the account labels above. Round trips are rebuilt flat to flat — not your broker&apos;s or evaluation firm&apos;s own trade counter, orders or fills.
      </p>
    </>
  )
  return (
    <section className="ca-csv" aria-labelledby="ca-csv-h" data-testid="ca-csv">
      <h3 id="ca-csv-h" className="ca__h" tabIndex={-1}>From your imported CSV · trade date {tradeDate}</h3>
      {/* both counts already agree with the CSV: one line, the detail on request (UX review L14) */}
      {settled ? <details className="ca-more"><summary>What the CSV shows</summary>{facts}</details> : facts}

      <div className="ca-csv__row" data-testid="ca-trades">
        {o.tradesAction === 'adopt' ? (
          <><span>No trade count entered yet.</span> <button type="button" className="sflow__btn" onClick={() => doAdopt('trades', o.adoptTrades)} data-testid="ca-adopt-trades">Use {o.adoptTrades} as trades taken</button></>
        ) : o.tradesAction === 'raise' ? (
          <><span className="ca__warn">Your count is lower than the CSV shows ({o.tradesSeen}).</span> <button type="button" className="sflow__btn" onClick={() => doAdopt('trades', o.adoptTrades)} data-testid="ca-adopt-trades">Use {o.adoptTrades} as trades taken</button></>
        ) : o.tradesAction === 'matches' ? (
          <span className="ca__ok">Trades taken match the CSV ({o.tradesSeen}){adopted.trades ? ' — taken from it at ' + clock(adopted.trades.atMs) : ''}.</span>
        ) : (
          <span data-testid="ca-trades-fewer">The CSV shows fewer round trips ({o.tradesSeen}) than your count — <b>your count is kept</b>: the CSV may be partial, older than your last trade, or from fewer accounts.{onCorrect ? <> If your count was a typing mistake, <button type="button" className="sc-link-btn" onClick={onCorrect}>{latched ? 'record a correction' : 'correct it'}</button>.</> : null}</span>
        )}
      </div>

      {o.lossesAction ? (
        <div className="ca-csv__row" data-testid="ca-losses">
          {o.lossesAction === 'confirm' || o.lossesAction === 'raise' ? (
            <>
              {/* the before-fee figure is only a FLOOR after commission (UX review M7): the trader confirms the exact count */}
              <p className="ca__note">{o.losersGross ? <>The CSV proves <b>at least {plural(o.losersGross, 'losing trade')}</b> — it counts losses <b>before fees</b>.</> : <>The CSV shows <b>no losing trade before fees</b>.</>} After commission a break-even or a small winner can also be a loss, so check your own records before confirming.</p>
              <label className="ca__confirm"><input type="checkbox" id={`${cid}-loss`} checked={confirmLoss} onChange={(ev) => setConfirmLoss(ev.target.checked)} data-testid="ca-confirm-losses" /> I checked: exactly {plural(o.adoptLosses, 'trade')} lost money after commission on trade date {tradeDate}</label>
              <button type="button" className="sflow__btn" disabled={!confirmLoss} onClick={() => { if (confirmLoss) doAdopt('losses', o.adoptLosses) }} data-testid="ca-adopt-losses">Use {o.adoptLosses} as losing trades</button>
            </>
          ) : o.lossesAction === 'after-trades' ? (
            <span className="ca__note" data-testid="ca-losses-after">Losing trades: {o.tradesAction === 'raise' ? 'update trades taken first' : 'enter or use trades taken first'} — a losing trade is one of the trades taken.</span>
          ) : o.lossesAction === 'matches' ? (
            <span className="ca__ok">Losing trades: {o.losersGross} lost before fees in the CSV — your after-fee count is the same{adopted.losses ? ' (confirmed by you)' : ''}.</span>
          ) : (
            <span>Losing trades: your count is higher than the {o.losersGross} the CSV shows before fees — kept (fees can turn a small winner into a loss).</span>
          )}
        </div>
      ) : null}
      <div className="lab-vh" role="status" aria-live="polite">{said}</div>
    </section>
  )
}

const WHY = {
  counts: ['enter both corrected counts as whole numbers', 't'],
  'losses-exceed-trades': ['losing trades cannot be more than trades taken', 'l'],
  unchanged: ['the corrected counts are the same as the recorded ones', 't'],
  note: [`explain what happened in at least ${NOTE_MIN} characters`, 'n'],
  'note-long': [`keep the explanation under ${NOTE_MAX} characters`, 'n'],
  acknowledge: ['tick the confirmation that the restriction stays in force', 'a'],
  storage: ['this device could not keep the correction — nothing was changed', null],
  rolled: ['the trade date rolled at 18:00 ET — nothing was changed', null],
  'no-latch': ['no limit is recorded for this trade date', null],
}
export const STATE_LABEL = { active: 'ACTIVE', 'awaiting-correction': 'ACTIVE · AWAITING CORRECTION', corrected: 'ACTIVE · CORRECTION ON RECORD' }

export function LimitRestriction({ restriction, latch, tradeDate, limits, submitCorrection, auditInvalid = false, formRef = null }) {
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ trades: '', losses: '', note: '', acknowledged: false })
  const [err, setErr] = useState(null) // [text, field]
  const [said, setSaid] = useState('')
  const fid = useId()
  const r = restriction
  const history = r.history.slice(0, 5)
  if (!latch && !history.length) return null
  const bad = (f) => (err && err[1] === f ? true : undefined)
  const submit = (ev) => {
    ev.preventDefault()
    const x = submitCorrection(form, tradeDate)
    if (!x.ok) {
      const e = WHY[x.why] || ['not saved', null]
      setErr(e)
      if (e[1]) focusSoon(`${fid}-${e[1]}`) // the field to fix (UX review L12)
      return
    }
    setErr(null); setOpen(false); setForm({ trades: '', losses: '', note: '', acknowledged: false })
    setSaid('Correction kept on this device. The limit stays in force for this trade date until the 18:00 ET roll.')
    focusSoon('ca-correction') // the form closes under the focus: land on what was recorded (UX review M3)
  }
  return (
    <section className="ca-limit" aria-labelledby="ca-limit-h" data-testid="ca-limit">
      {latch ? (
        <>
          <h3 id="ca-limit-h" className="ca__h" tabIndex={-1}>
            Restriction: <span className={`ca-badge ca-badge--${r.state}`} data-testid="ca-limit-state">{STATE_LABEL[r.state] || 'ACTIVE'}</span>
          </h3>
          {/* the ONE place the rule is stated in full (UX review M5) */}
          <p className="ca__note">Reached on trade date {tradeDate} at {latch.trades} of {limits.maxTrades} trades · {latch.losses} of {limits.maxLosses} losing trades. No more trades until the 18:00 ET roll. A lower count, a newer CSV or a correction never lifts it. The one exception: if a “+1” tap reached it by mistake, “Undo last change” appears under the count buttons for one minute after that tap.</p>
          {r.correction ? (
            <p className="ca__note" id="ca-correction" tabIndex={-1} data-testid="ca-correction">You recorded that reading as a data-entry mistake (at {clock(r.correction.atMs)} ET): correct counts <b>{plural(r.correction.corrected.trades, 'trade')}</b>, <b>{plural(r.correction.corrected.losses, 'losing trade')}</b> — “{r.correction.note}”. Kept with the original reading for your records and your session declaration; the restriction stays in force today.</p>
          ) : null}
          {auditInvalid ? <p className="ca__warn">This device&apos;s limit history could not be read, so a correction cannot be kept here. The restriction is unaffected.</p> : (
            <details className="ca-fix" open={open} onToggle={(ev) => setOpen(ev.currentTarget.open)}>
              <summary ref={formRef}>{r.correction ? 'Change the correction' : 'These counts were a typing mistake?'}</summary>
              <form onSubmit={submit} className="ca-fix__form" noValidate>
                <p className="ca__note">Record the counts you really have for trade date {tradeDate}. The reading above stays on record beside your correction, and <b>the restriction stays in force until the 18:00 ET roll</b> — a correction never re-opens trading.</p>
                <div className="ca-fix__nums">
                  <label htmlFor={`${fid}-t`}>Trades taken<input id={`${fid}-t`} inputMode="numeric" autoComplete="off" value={form.trades} aria-invalid={bad('t')} aria-describedby={bad('t') ? `${fid}-err` : undefined} onChange={(ev) => setForm((f) => ({ ...f, trades: ev.target.value }))} /></label>
                  <label htmlFor={`${fid}-l`}>Losing trades<input id={`${fid}-l`} inputMode="numeric" autoComplete="off" value={form.losses} aria-invalid={bad('l')} aria-describedby={bad('l') ? `${fid}-err` : undefined} onChange={(ev) => setForm((f) => ({ ...f, losses: ev.target.value }))} /></label>
                </div>
                <label htmlFor={`${fid}-n`} className="ca-fix__note">What happened<textarea id={`${fid}-n`} rows={2} maxLength={NOTE_MAX} value={form.note} aria-invalid={bad('n')} aria-describedby={bad('n') ? `${fid}-err` : undefined} onChange={(ev) => setForm((f) => ({ ...f, note: ev.target.value }))} placeholder="e.g. typed 21 instead of 1" /></label>
                <label className="ca__confirm"><input type="checkbox" id={`${fid}-a`} checked={form.acknowledged} aria-invalid={bad('a')} aria-describedby={bad('a') ? `${fid}-err` : undefined} onChange={(ev) => setForm((f) => ({ ...f, acknowledged: ev.target.checked }))} /> I understand the restriction stays in force for trade date {tradeDate}</label>
                {err ? <p className="srf__err" id={`${fid}-err`} role="alert">Not saved: {err[0]}.</p> : null}
                <button type="submit" className="sflow__btn">Keep this correction</button>
              </form>
            </details>
          )}
        </>
      ) : <h3 id="ca-limit-h" className="ca__h" tabIndex={-1}>Limit history on this device</h3>}
      {history.length ? (
        <details className="ca-hist" data-testid="ca-history">
          <summary>Earlier trade dates with a limit reached ({history.length})</summary>
          <ul>{history.map((h) => <li key={h.tradeDate}>{h.tradeDate}: HISTORICALLY REACHED at {h.trades} trades · {h.losses} losing{h.correction ? ` — corrected by you to ${h.correction.trades} · ${h.correction.losses} (“${h.correction.note}”)` : ''}</li>)}</ul>
        </details>
      ) : null}
      <div className="lab-vh" role="status" aria-live="polite">{said}</div>
    </section>
  )
}

// impossible counts at a REACHED limit (below a limit the flow card itself says "Counts need correcting"): named, never
// erased, never auto-fixed
export function CountsInvalid({ trades, losses, onCorrect }) {
  return (
    <p className="ca__warn" data-testid="ca-invalid" role="status">
      <b>Counts need correcting:</b> {plural(losses, 'losing trade')} but {plural(trades, 'trade')} taken — a losing trade is one of the trades taken. Nothing has been changed for you.{' '}
      {onCorrect ? <button type="button" className="sc-link-btn" onClick={onCorrect}>Record a correction</button> : null}
    </p>
  )
}
