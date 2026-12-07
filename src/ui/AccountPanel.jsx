// F2 — Account panel: server-read snapshot (balances/positions), manual refresh + staleness, and Journal
// auto-import (fills → draft journal entries the owner confirms/annotates). READ-ONLY: this panel can only read
// account data and write JOURNAL drafts; it can never place/modify/cancel an order (no such path exists).
// Fills are REAL-account records and go to the JOURNAL — entirely separate from the Shadow Ledger.

import { useMemo, useState } from 'react'
import { pendingRoundTrips, overlappingRoundTrips, holdingTripKeys } from '../account/import.js'
import { reconcile } from '../account/reconcile.js'
import { TagInput } from './controls.jsx'
import FillsBackupNote from './FillsBackupNote.jsx'
import { brokerStatus } from '../account/brokerStatus.js'
import { resetBlocksTradeDate, resetUnimportedToday, etSessionDayKey } from '../account/tradeCount.js'
import { fmtAvgPrice, fmtFillPrice } from './priceFormat.js'

const px2 = (x) => (x == null || !isFinite(x) ? '—' : Number(x).toFixed(2))

const fmtAgo = (iso) => {
  if (!iso) return 'never'
  const ms = Date.parse(iso)
  if (!isFinite(ms)) return '—'
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000))
  if (s < 60) return s + 's ago'
  if (s < 3600) return Math.round(s / 60) + 'm ago'
  return Math.round(s / 3600) + 'h ago'
}
const money = (x) => (x == null || !isFinite(x) ? '—' : (x < 0 ? '-$' : '$') + Math.abs(Number(x)).toLocaleString(undefined, { maximumFractionDigits: 2 }))

// De-masked "not connected" reason -> a distinct, actionable message. status carries the api.js reason
// (no-base / signed-out / network / http-NNN) and/or the server error class (throttled / tradovate-auth /
// tradovate-permission / tradovate-error / unauthorized / forbidden). No secret is ever involved.
function connMessage(s) {
  const r = (s && s.reason) || ''
  const err = (s && s.error) || ''
  if (r === 'no-base') return 'The backend base URL is not set (VITE_FEED_BASE_URL / hosting rewrites).'
  if (r === 'signed-out') return 'Sign in to load account data.'
  if (r === 'network') return 'Network error reaching the server — check your connection and Retry.'
  if (r === 'http-404') return 'The account functions are not deployed yet — run: firebase deploy --only functions.'
  if (err === 'throttled' || r === 'http-429') return 'Tradovate is throttling auth (p-ticket) — wait a moment and Retry.'
  if (err === 'tradovate-auth') return 'Tradovate rejected the credentials — check the Cockpit-Journal key (cid / secret / login).'
  if (err === 'tradovate-permission') return 'Tradovate denied a read — the key needs Account Info + Orders + Positions (read).'
  if (err === 'forbidden' || r === 'http-403') return 'This sign-in is not the cockpit owner (COCKPIT_UID mismatch).'
  if (err === 'unauthorized' || r === 'http-401') return 'Your session was not accepted by the server — sign in again.'
  if (err === 'tradovate-error' || String(r).startsWith('http-5')) return 'The server could not read your Tradovate account (upstream error) — check firebase functions:log.'
  return 'The Tradovate account key is not configured on the server yet.'
}

// A completed round-trip draft: computed $ P&L + proposed R (from the inferred stop), confirm-gated.
// Nothing enters calibration until the owner picks a playbook tag and confirms the R.
// accountName: the broker account the trip's fills came from (verified), or null when it could not be verified
function RoundTripRow({ trip, onConfirm, tagSuggestions, accountName = null }) {
  const st = trip.stop || {}
  const [tag, setTag] = useState('')
  const [r, setR] = useState(trip.proposedR != null ? Number(trip.proposedR).toFixed(2) : '')
  const [rEdited, setREdited] = useState(false) // did the owner touch the R field? (drives exact rSource)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  // Confirm is the gate (deliberate action). A tag is optional — blank → uncategorized in calibration,
  // never silently dropped. Reuse a suggestion or type a new one. rSource is EXACT (not a heuristic): the R is
  // 'inferred' only if the owner left the stop-inferred proposal untouched; otherwise (edited, or none proposed)
  // it's 'manual'.
  const confirm = async () => {
    setBusy(true); setErr('')
    const resultR = r === '' ? null : Number(r)
    const rSource = !rEdited && trip.proposedR != null ? 'inferred' : 'manual'
    try { await onConfirm(trip, { setupTag: tag, resultR, reason: note, rSource }) }
    catch { setErr('Confirm failed.'); setBusy(false) }
  }
  const pnl = trip.realizedPnl
  return (
    <div className="acct-trip">
      <div className="acct-trip__hd">
        <span className={`sl-dir sl-dir--${trip.direction === 'short' ? 'short' : 'long'}`}>{trip.direction}</span>
        <span className="acct-fill__px">{trip.instrument} · {trip.qty}x · {fmtAvgPrice(trip.instrument, trip.entryAvg)}→{fmtAvgPrice(trip.instrument, trip.exitAvg)}</span>
        <span className={`acct-pnl ${pnl >= 0 ? 'acct-pnl--pos' : 'acct-pnl--neg'}`}>{money(pnl)}</span>
        <span className="acct-fill__ts">{fmtAgo(trip.exitTs)}</span>
        {trip.accountId != null
          ? <span className="acct-trip__acct">account {accountName || trip.accountId}</span>
          : <span className="acct-trip__acct acct-trip__acct--unverified" title="Its fills could not be matched to a broker account, so it is not counted as verified. Check its account and fills before confirming.">account not verified</span>}
        {trip.attribution === 'unverified' ? <span className="acct-trip__acct acct-trip__acct--unverified" title="A fill of unknown account on this contract falls inside this account's history, so this trip may pair the wrong fills.">may be mis-paired</span> : null}
      </div>
      <div className="acct-trip__stop">
        {st.hasStop
          ? <>stop {fmtFillPrice(trip.instrument, st.stopPrice)} · 1R {px2(st.oneRpoints)}pt{st.moved ? ' · stop was moved (initial risk used)' : ''} · comm {money(trip.commission)}</>
          : <>no protective stop order found — enter R manually (never guessed) · comm {money(trip.commission)}</>}
      </div>
      <div className="acct-trip__confirm">
        <TagInput
          className="acct-trip__tag"
          value={tag}
          onChange={setTag}
          suggestions={tagSuggestions || []}
          placeholder="setup tag (opt) — reuse or type new"
        />
        <label className="acct-trip__r">R&nbsp;<input type="number" step="0.1" value={r} onChange={(e) => { setR(e.target.value); setREdited(true) }} placeholder={st.hasStop ? 'proposed' : 'manual'} /></label>
        {trip.proposedR != null ? <span className="acct-trip__prop">proposed {px2(trip.proposedR)}R — confirm</span> : null}
        <input className="acct-fill__note" placeholder="note (opt)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="primary" onClick={confirm} disabled={busy}>{busy ? '…' : 'Confirm → journal'}</button>
      </div>
      {err ? <em className="sl-err">{err}</em> : null}
    </div>
  )
}

export default function AccountPanel({ snapshot, fills, journal, status, onRefresh, onConfirmRoundTrip, tagSuggestions }) {
  const [busy, setBusy] = useState(false)
  const refresh = async () => { setBusy(true); try { await onRefresh() } finally { setBusy(false) } }

  const connected = snapshot && snapshot.connected
  const pending = useMemo(() => pendingRoundTrips((fills && fills.roundTrips) || [], journal), [fills, journal])
  const openPos = fills && fills.openPosition
  // version 2: every open position (per account + contract); older servers report at most one
  const openList = fills && Array.isArray(fills.openPositions) ? fills.openPositions : openPos ? [openPos] : []
  const held = useMemo(() => overlappingRoundTrips((fills && fills.roundTrips) || [], journal), [fills, journal])
  const accountName = (id) => { const a = ((snapshot && snapshot.accounts) || []).find((x) => String(x.id) === String(id)); return a ? a.name : null }
  const recon = useMemo(() => reconcile({ journal, snapshot, nowMs: Date.now() }), [journal, snapshot])

  return (
    <div className="panel acct-panel">
      <h2>Account <span className="acct-ro">read-only · account data only · no order routing</span></h2>

      {/* §25: the server's broker-import policy is OFF — no Retry, no setup link: nothing here can turn import on */}
      {!connected && ((snapshot && snapshot.importOff) || (fills && fills.importOff)) ? (
        <div className="reads-hint acct-notconn acct-importoff" role="status">
          <b>Broker import off</b> — Scalpers Corner does not read your Tradovate account. Enter your trades in the Journal
          yourself, and enter today&apos;s trade and loss counts by hand in the Session Check.
        </div>
      ) : !connected ? (
        <div className="reads-hint acct-notconn">
          <b>Not connected — no broker values are shown.</b> {connMessage(status || snapshot)}
          {' '}Setup: <span className="sl-mono">docs/CONFIGURATION.md</span>.
          <div className="acct-actions"><button className="primary" onClick={refresh} disabled={busy}>{busy ? '…' : 'Retry'}</button></div>
        </div>
      ) : (
        <>
          <div className="acct-head">
            <span className="acct-stale">
              broker snapshot {fmtAgo(snapshot.asOf)}
              {brokerStatus(snapshot, Date.now()).state === 'stale' ? <b className="acct-stale__flag"> · STALE — not current</b> : null}
            </span>
            <button className="primary" onClick={refresh} disabled={busy}>{busy ? '…' : 'Refresh'}</button>
          </div>

          <div className="acct-grid">
            {(snapshot.balances || []).map((b) => {
              const acct = (snapshot.accounts || []).find((a) => a.id === b.accountId)
              return (
                <div key={b.accountId} className="acct-card">
                  <div className="acct-card__name">{acct ? acct.name : 'acct#' + b.accountId}</div>
                  <div className="acct-card__bal">{money(b.amount)}</div>
                  <div className="acct-card__sub">realized {money(b.realizedPnL)} · wk {money(b.weekRealizedPnL)}</div>
                </div>
              )
            })}
            {(!snapshot.balances || snapshot.balances.length === 0) ? <div className="reads-hint">No account balances returned.</div> : null}
          </div>

          <h3 className="sl-h3">Open positions · {(snapshot.positions || []).length}</h3>
          {(snapshot.positions || []).length === 0 ? <div className="reads-hint">Flat — no open positions.</div> : (
            <div className="acct-list">
              {snapshot.positions.map((p) => (
                <div key={p.contractId + '-' + p.accountId} className="acct-pos">
                  <span className={`sl-dir sl-dir--${p.netPos > 0 ? 'long' : 'short'}`}>{p.netPos > 0 ? 'long' : 'short'}</span>
                  <span className="acct-pos__c">{p.instrument}</span>
                  <span className="acct-pos__q">{Math.abs(p.netPos)} @ {fmtAvgPrice(p.instrument, p.netPrice)}</span>
                </div>
              ))}
            </div>
          )}

          {recon.status === 'incomplete' ? (
            <div className="acct-recon acct-recon--incomplete" role="note">
              <b>Reconcile (today): withheld.</b> {recon.missingPnl === 1 ? 'One of today’s recorded trades has' : `${recon.missingPnl} of today’s recorded trades have`} no
              P&amp;L, so the journal total is incomplete and is not compared with the broker. Record their P&amp;L in the Journal to
              reconcile (first check none of them duplicates a confirmed round trip, which would count that trade twice).
              <div className="acct-recon__note">Broker realized {money(recon.broker)} · {recon.counted ? <>journal {money(recon.journal)} from the {recon.counted === 1 ? 'one trade that has' : `${recon.counted} trades that have`} a P&amp;L only</> : 'no trade in the journal has a P&L yet today'}.</div>
            </div>
          ) : recon.status !== 'unavailable' ? (
            <div className={`acct-recon acct-recon--${recon.matched ? 'ok' : 'diverged'}`} role="note">
              <b>Reconcile (today, all accounts):</b> broker realized {money(recon.broker)} vs journal {money(recon.journal)} ·
              Δ {money(recon.delta)}
              {recon.matched
                ? ' ✓ journal matches the account'
                : ' — likely unconfirmed trips below (or commission); confirm to reconcile'}
              <div className="acct-recon__note">Advisory. Broker realized may be gross vs the journal’s net-of-commission, so a small Δ can be commission.</div>
            </div>
          ) : null}

          <h3 className="sl-h3">Round trips → journal · {pending.length}</h3>
          <FillsBackupNote fillsStore={fills && fills.fillsStore} />
          {fills && fills.reset ? <ResetHeldNote reset={fills.reset} /> : null}
          <div className="reads-hint acct-sep">
            Fills paired into completed trades with <b>computed $ P&amp;L</b> and a <b>proposed R</b> (from the
            inferred initial stop). Add a setup tag (optional) + confirm the R → it finalizes into calibration.
            <b> Nothing enters stats until confirmed.</b> Real-account trades — separate from the Shadow Ledger.
            {openList.map((o, i) => (
              <div key={i} className="acct-openpos">Open position (not yet a completed trade): {o.dir} {o.instrument}{o.accountId != null ? ` · account ${accountName(o.accountId) || o.accountId}${o.attribution === 'unverified' ? ' (may be mis-paired)' : ''}` : o.attribution ? ' · account not verified' : ''}.</div>
            ))}
            {fills && fills.connected && fills.version !== 2 ? <div className="acct-openpos acct-trip__acct--unverified"><b>Not verified:</b> these round trips come from an older server that can pair fills across accounts and contracts. Check each one&apos;s account, instrument and fills before confirming — a wrong trip enters your journal statistics. Today&apos;s counts are not taken from them.</div> : null}
            {held.length ? (
              <div className="acct-openpos">
                {held.length === 1 ? 'One derived trip is' : `${held.length} derived trips are`} not offered: some of {held.length === 1 ? 'its' : 'their'} fills are already in a confirmed journal entry
                {' '}({[...new Set(held.flatMap((h) => holdingTripKeys(h, journal)))].join(', ')}).
                {' '}If that entry was paired across accounts or contracts by the older server, delete it in the Journal to have these trips offered again — while their fills are within the last 30 days.
              </div>
            ) : null}
          </div>
          {pending.length > 0 ? (
            <div className="acct-expiry" role="note">
              ⚠ <b>Confirm promptly.</b> A pending trip here is re-derived from Tradovate on each refresh — it
              <b> leaves this queue once Tradovate stops returning its fills</b> (roughly a day). Unconfirmed, it
              never reaches the journal. Check the age on each. <span className="acct-expiry__soon">(Fill
              persistence is coming to remove this deadline.)</span>
            </div>
          ) : null}
          {pending.length === 0 ? <div className="reads-hint">{fills && fills.reset && fills.reset.withheldAll ? 'No round trips are offered while the broker position does not match (see above) — enter your trades by hand.' : 'No new completed round trips to confirm.'}</div> : (
            <div className="acct-list">
              {pending.map((t) => <RoundTripRow key={t.tripKey} trip={t} onConfirm={onConfirmRoundTrip} tagSuggestions={tagSuggestions} accountName={accountName(t.accountId)} />)}
            </div>
          )}
        </>
      )}
    </div>
  )
}

// SERVER RESET (financial review F-M4, LOW-2; doc §22 — the reviewer 2026-10-23 rulings 2/3/5; UX review of f33293e): fills the
// server did not import after an owner reset are never dropped silently. For a SEALED reset the note is permanent: it
// gives the reset times (ET), states that the reset session's fills are not imported automatically (enter them by
// hand), whether the flat boundary is verified by the broker or rests on the owner's statement, and lists the fills that
// were not imported, by status — those from BEFORE the reset (already erased: never to be re-entered) apart from those
// not proven to be after it. Counts, times and the fields a draft already shows — no ids.
const LIST_SHOWN = 20
const ET_FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const ET_FMT_Y = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const ET_YEAR = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric' })
// "Oct 23, 18:00 ET" — no seconds (UX-L3); with the year when it is not the current one (UX-N3); null when unreadable
export function fmtET(t, nowMs = Date.now()) {
  const ms = typeof t === 'number' ? t : Date.parse(t)
  if (!Number.isFinite(ms)) return null
  const sameYear = Number.isFinite(nowMs) && ET_YEAR.format(new Date(ms)) === ET_YEAR.format(new Date(nowMs))
  return `${(sameYear ? ET_FMT : ET_FMT_Y).format(new Date(ms))} ET`
}
const fillLine = (f, nowMs) => `${fmtET(f.timestamp, nowMs) || 'time unreadable'} · ${f.instrument} · ${f.side} ${f.qty} @ ${fmtFillPrice(f.instrument, f.price)}${f.tradeDate ? ` · trade date ${f.tradeDate}` : ' · trade date unreadable'}`
function UnimportedList({ title, items, total, nowMs }) {
  if (!total) return null
  const list = Array.isArray(items) ? items : []
  const first = list.slice(0, LIST_SHOWN), rest = list.slice(LIST_SHOWN)
  return (
    <div className="acct-reset-list">
      <b>{title}</b>
      <ul>{first.map((f, i) => <li key={i}>{fillLine(f, nowMs)}</li>)}</ul>
      {rest.length ? (
        <details>
          <summary>Show the other {rest.length}</summary>
          <ul>{rest.map((f, i) => <li key={i}>{fillLine(f, nowMs)}</li>)}</ul>
        </details>
      ) : null}
      {total > list.length ? <span>…and {total - list.length} more — see your Tradovate fill history for the full list.</span> : null}
    </div>
  )
}
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
export function ResetHeldNote({ reset, nowMs = Date.now() }) {
  const n = Number.isSafeInteger(reset && reset.filtered) ? reset.filtered : 0
  const today = resetBlocksTradeDate(reset, nowMs)
  const withheld = Number.isSafeInteger(reset && reset.withheld) ? reset.withheld : 0
  const mismatch = Number.isSafeInteger(reset && reset.positionMismatch) ? reset.positionMismatch : 0
  const unreadable = Boolean(reset && reset.state === 'done' && reset.positionsCheck === 'unreadable')
  const sealed = Boolean(reset && reset.state === 'done')
  const unresolvedN = Number.isSafeInteger(reset && reset.unresolvedCount) ? reset.unresolvedCount : 0
  const beforeN = Number.isSafeInteger(reset && reset.unresolvedBeforeCount) ? reset.unresolvedBeforeCount : 0
  const quarantinedN = Number.isSafeInteger(reset && reset.quarantinedCount) ? reset.quarantinedCount : 0
  const unimportedToday = resetUnimportedToday(reset, nowMs)
  // ruling 3: an owner-statement boundary is never presented as verified (unknown counts as not verified)
  const stated = sealed && reset.boundaryVerified !== true
  if (!reset) return null
  // UX-L8: a reset that is running / sealing / failed holds every broker fill
  if (!sealed) {
    return (
      <div className="acct-openpos acct-reset-held" role="note">
        <b>A reset of your trading data is not finished:</b> broker fills are held until the reset is sealed{n > 0 ? ` (${plural(n, 'fill', 'fills')} held)` : ''}. <b>Do not trade until the reset is sealed.</b> Trade and loss counts are not taken from the broker meanwhile — enter them yourself.
      </div>
    )
  }
  const started = fmtET(reset.cutoffAt, nowMs), sealedAt = fmtET(reset.heldUntil, nowMs)
  const sess = reset.sealSession || null
  const openMs = sess ? Date.parse(sess.nextOpenAt) : NaN
  const open = fmtET(openMs, nowMs)
  const all = Boolean(reset.withheldAll)
  const blocking = today || withheld > 0 || mismatch > 0 || unreadable || unimportedToday
  // fin LOW-1: during any mismatch EVERY broker draft is withheld (the pairing works across contracts and accounts)
  const withheldText = withheld > 0 ? (all ? `${plural(withheld, 'trade', 'trades')} withheld (round trips and any open position). ` : `${plural(withheld, 'trade', 'trades')} withheld (a round trip or an open position). `) : ''
  const mismatchWhat = all ? 'every broker draft is withheld until they match; enter your trades yourself.' : 'those contracts are withheld; enter these trades yourself.'
  return (
    <div className="acct-openpos acct-reset-held" role="note">
      <b>After the reset of your trading data{started || sealedAt ? ` (started ${started || 'time unknown'}, sealed ${sealedAt || 'time unknown'})` : ''}:</b>{' '}
      {stated ? <><b>The reset boundary rests on your statement (no open position) and is not verified by the broker.</b>{' '}</> : null}
      Fills from the reset’s own session{sess ? ` (trade date ${sess.tradeDate})` : ''} are <b>not imported automatically</b> — if you traded after the reset in that session, enter those trades by hand.{' '}
      {open ? (openMs <= nowMs ? `Since the session that opened ${open}, fills matched to an account are imported as usual. ` : `From the session that opens ${open} on, fills matched to an account are imported as usual. `) : ''}
      Tradovate keeps every fill.{' '}
      {withheld > 0 || mismatch > 0 ? (stated
        ? <><b>The broker’s position does not match your no-open-position statement at the reset{mismatch > 0 ? ` (${plural(mismatch, 'contract', 'contracts')})` : ''} — {mismatchWhat}</b> {withheldText}This clears only when they agree again (at the latest when the unmatched fill leaves the 30-day window). </>
        : <><b>Broker position doesn’t match the fills since the reset{mismatch > 0 ? ` (${plural(mismatch, 'contract', 'contracts')})` : ''} — {all ? 'every broker draft is withheld until they match; enter your trades yourself.' : 'enter these trades yourself.'}</b> {withheldText}The cause can be a position opened in the reset session (not imported), a fill the broker has not listed yet, or an earlier position closed since. This clears by itself as soon as they agree again (at the latest when the unmatched fill leaves the 30-day window). Meanwhile enter those trades by hand. </>) : null}
      {unreadable ? <><b>The broker’s positions could not be checked since the reset</b> — round trips are still offered for you to confirm, but the counts are not verified. </> : null}
      <UnimportedList nowMs={nowMs} title={`From before the reset started at ${started || 'its start'} (broker time) — these were part of the records you erased; do not re-enter them unless you know you made one after ${started || 'the start'} (${beforeN}):`} items={reset.unresolvedBefore} total={beforeN} />
      <UnimportedList nowMs={nowMs} title={`Not proven to be after the reset (${unresolvedN}, status: unresolved)${started && sealedAt ? `, including any made while the reset ran (${started}–${sealedAt})` : ''} — enter ${unresolvedN === 1 ? 'it' : 'them'} by hand only if you made ${unresolvedN === 1 ? 'it' : 'them'} ${started ? `at or after ${started}` : 'after the reset started'}:`} items={reset.unresolved} total={unresolvedN} />
      <UnimportedList nowMs={nowMs} title={`Not imported — the account could not be identified (${quarantinedN}, status: quarantined). ${quarantinedN === 1 ? 'It is' : 'They are'} matched again on every refresh; if a fill stays here, enter that trade by hand:`} items={reset.quarantined} total={quarantinedN} />
      {blocking ? <>Trade and loss counts are not taken from the broker {unreadable ? 'while positions cannot be checked' : withheld > 0 || mismatch > 0 ? 'while the positions do not match' : unimportedToday && !today ? 'while today’s fills are not imported' : 'for the trade date(s) of the reset'} — enter them yourself.</> : <>Today&apos;s counts are not affected.</>}
    </div>
  )
}
