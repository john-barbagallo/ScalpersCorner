// One self-reported number for the Session Check (trades taken, losing trades, account balance), shown beside the
// broker's value. Provenance is always visible:
//   - broker live / stale / not connected (never shown as current when it is not),
//   - "Self-reported — not broker verified", with the trade date it covers and its 18:00 ET expiry,
//   - a conflict marker when both exist and differ (the self-report is used, but never presented as broker data),
//   - an expiry notice when the last entry belonged to an earlier trade date.
// The value is held by App as a session-scoped entry (src/session/entries.js) — in memory only.
//
// A TEXT input with a numeric keypad (inputMode), never type="number": a browser steps a number input on ArrowUp /
// ArrowDown and on a mouse-wheel turn while it has focus, and from empty with min 0 that step is 0 — which then read
// as a value the trader "entered", with an entry time (owner report 2026-10-21: "Manual entry · $0" with the broker
// off). Only characters the trader types (or pastes) can make an entry here.

import { useEffect, useId, useRef, useState } from 'react'
import { InfoTip } from '../InfoTip.jsx'
import { fmtAge } from '../SizeSuggestion.jsx'

// raw text -> a number of 0 or more, or null when it is not one. integer: whole numbers only. money: also accepts a
// leading $ and commas as THOUSANDS separators only ("$50,000", "1,250,000.50") — "500,00" (a decimal comma) or
// "5,0000" is refused, never read as 50,000 (S8 sizing UX review M1). Never clamps, rounds or guesses.
export function parseEntry(raw, { integer = false, money = false } = {}) {
  let s = String(raw).trim()
  if (money) {
    s = s.replace(/^\$\s*/, '')
    if (s.includes(',')) {
      if (!/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(s)) return null
      s = s.replace(/,/g, '')
    }
  }
  if (!(integer ? /^\d+$/ : /^(\d+(\.\d*)?|\.\d+)$/).test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 ? n : null
}

// A balance being typed with thousands separators ("50," / "50,0" on the way to "50,000"): not a value yet, and not an
// error yet either — it becomes one only if the field is left that way.
export const partialGrouping = (raw) => /^\$?\s*\d{1,3}(,\d{3})*,\d{0,2}$/.test(String(raw).trim())

// integer: a count — only whole numbers >= 0 are accepted (anything else is refused, never stored or clamped).
// Optional texts (the balance passes them; the counts keep the general wording):
//   emptyNote    — shown while nothing is entered and nothing expired
//   activeText   — (value, enteredAt) -> the line for an entered value (replaces "Self-reported — …")
//   zeroText     — (enteredAt) -> the line for an entered 0
//   expiredText  — (tradeDate) -> the line after the 18:00 ET roll
//   badText      — what to type instead, for a refused entry
export default function SelfReportField({
  label, hint, value, onChange, format = String, broker, tradeDate, expiredFrom, placeholder, integer = false, money = false,
  notUsed = null, enteredAt = null, manualNote = null, emptyNote = null, activeText = null, zeroText = null, expiredText = null, badText = null, onRefused = null,
}) {
  const id = useId()
  const inputRef = useRef(null)
  // text: what the trader typed, kept while it stands for the stored value ("$50,000", "5."), is being typed ("50,0"), or
  // was refused; null = show the stored value. bad: the typed text is refused (shown with the reason).
  const [text, setText] = useState(null)
  const [bad, setBad] = useState(false)
  useEffect(() => { if (onRefused) onRefused(bad) }, [bad]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setBad(false); setText(null) }, [tradeDate]) // a rejected entry's text never outlives the trade date
  // the value changed from outside (Clear, the 18:00 roll, a one-tap count): the typed text no longer stands for it
  useEffect(() => {
    if (text == null) return
    if (bad) { if (value != null) { setBad(false); setText(null) } return } // a value set from outside replaces refused text
    if (value == null && partialGrouping(text)) return
    if (parseEntry(text, { integer, money }) !== value) setText(null)
  }, [value]) // eslint-disable-line react-hooks/exhaustive-deps
  const accept = (raw) => {
    setText(raw)
    if (raw.trim() === '') { setBad(false); setText(null); onChange(null); return }
    const n = parseEntry(raw, { integer, money })
    if (n != null) { setBad(false); onChange(n); return }
    // an invalid entry clears the value — nothing stale stays in use; a half-typed "50,0" waits for the next keystroke
    setBad(!(money && partialGrouping(raw)))
    onChange(null)
  }
  const onBlur = () => { if (text != null && text.trim() !== '' && parseEntry(text, { integer, money }) == null) setBad(true) }
  const clear = () => { setBad(false); setText(null); onChange(null); inputRef.current?.focus() } // focus stays in the field (review M2)
  const active = value != null
  const shown = text != null ? text : active ? String(value) : ''
  // notUsed: the entry is kept but not applied (e.g. a balance typed for a different account) — say so, never imply it counts
  const conflict = active && !notUsed && broker && broker.value != null && Number(broker.value) !== Number(value)
  const at = enteredAt ? ` · entered ${enteredAt}` : ''
  const selfLine = active && !notUsed
    ? (Number(value) === 0 && zeroText ? zeroText(enteredAt) : activeText ? activeText(value, enteredAt) : `${manualNote || 'Self-reported — not broker verified'}${at} · trade date ${tradeDate} · expires 18:00 ET`)
    : null
  return (
    <div className={`srf ${active ? 'srf--active' : ''} ${conflict ? 'srf--conflict' : ''}`}>
      <div className="srf__row">
        <span className="field__label srf__label">
          <label htmlFor={id}>{label}</label>{hint ? <InfoTip text={hint} label={label} /> : null}
        </span>
        <span className="srf__input">
          <input
            id={id}
            ref={inputRef}
            type="text"
            inputMode={integer ? 'numeric' : 'decimal'}
            autoComplete="off"
            spellCheck={false}
            value={shown}
            placeholder={placeholder || 'not entered'}
            aria-invalid={bad || undefined}
            aria-describedby={bad ? `${id}-err` : undefined}
            onChange={(e) => accept(e.target.value)}
            onBlur={onBlur}
          />
          {active || bad || (text != null && text !== '') ? <button type="button" className="srf__clear" onClick={clear} aria-label={`Clear ${label}`}>Clear</button> : null}
        </span>
      </div>
      {bad ? <div className="srf__err" id={`${id}-err`} role="alert">Not used: {badText || `enter ${integer ? 'a whole number' : 'a number'} of 0 or more.`}</div> : null}
      <div className="srf__meta">
        {broker ? (
          broker.status === 'unavailable' ? (
            <span className="srf__broker srf__broker--off">{broker.importOff ? 'Broker import off — your entry is used' : 'Broker: not available'}</span>
          ) : broker.status === 'no-account' ? (
            <span className="srf__broker srf__broker--off">Broker: no active account — a balance you enter is manual-only</span>
          ) : broker.status === 'needs-account' ? (
            <span className="srf__broker srf__broker--off">Broker: choose an account above</span>
          ) : (
            <span className={`srf__broker srf__broker--${broker.status}`}>
              Broker: <b>{broker.status === 'invalid' && broker.value == null ? 'unreadable' : format(broker.value)}</b>
              {broker.account ? ` · ${broker.account.name}` : ''}
              {broker.ageMs != null ? ` · ${fmtAge(broker.ageMs)} old` : ''}
              {broker.status === 'stale' ? ' · STALE — not current' : ''}
              {broker.status === 'invalid' ? ' · not usable for sizing' : ''}
            </span>
          )
        ) : null}
        {active && notUsed ? <span className="srf__expired srf__notused" role="note">{notUsed}</span> : null}
        {selfLine ? <span className={`srf__self${Number(value) === 0 && zeroText ? ' srf__self--zero' : ''}`}>{selfLine}</span> : null}
        {conflict ? <span className="srf__conflict" role="note">⚠ Differs from the broker ({format(broker.value)}). Your entry is used; check which is right.</span> : null}
        {!active && expiredFrom ? <span className="srf__expired">{expiredText ? expiredText(expiredFrom) : `Your entry for trade date ${expiredFrom} expired at the 18:00 ET roll.`}</span> : null}
        {!active && !expiredFrom && !bad && emptyNote ? <span className="srf__empty">{emptyNote}</span> : null}
      </div>
    </div>
  )
}
