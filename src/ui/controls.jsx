// Small presentational form controls. No engine logic here.

import { useEffect, useId, useRef } from 'react'
import { InfoTip } from './InfoTip.jsx'
import { MAX_TAG_LEN } from '../shadow/schema.js'

// Free-text tag input with native autocomplete from prior tags (a <datalist> — free typing is preserved;
// prior tags surface as suggestions so reuse is the easy path). Length-capped to keep a tag a tag.
// rest: id / aria-* from the field that labels it (its accessible name)
export function TagInput({ value, onChange, suggestions = [], placeholder, className, ...rest }) {
  const listId = useId()
  return (
    <>
      <input
        {...rest}
        type="text"
        className={className}
        list={listId}
        value={value}
        maxLength={MAX_TAG_LEN}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
      <datalist id={listId}>
        {suggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
    </>
  )
}

// Labels are tied to their control (htmlFor/id), so screen readers announce them and a tap on the label
// focuses the control. The InfoTip button sits outside the <label> so it never joins the control's name.
export function Select({ label, value, onChange, options, hint }) {
  const id = useId()
  return (
    <div className="field">
      <span className="field__label"><label htmlFor={id}>{label}</label>{hint ? <InfoTip text={hint} label={label} /> : null}</span>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => {
          const val = typeof o === 'string' ? o : o.value
          const text = typeof o === 'string' ? o : o.label
          return (
            <option key={val} value={val}>
              {text}
            </option>
          )
        })}
      </select>
    </div>
  )
}

// A number input the browser cannot change on its own: Chrome steps a focused number input on ArrowUp / ArrowDown and
// on a mouse-wheel turn (from empty with min 0 the step is 0), which would read as a value the trader entered. Both are
// blocked here; typing is unchanged. The wheel listener is native and non-passive (React's onWheel is passive).
export function useNoStepping() {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return undefined
    const onWheel = (ev) => { if (document.activeElement === el) ev.preventDefault() }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])
  const onKeyDown = (ev) => { if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') ev.preventDefault() }
  return { ref, onKeyDown }
}

// error: optional field-level message (shown under the input, linked with aria-describedby / aria-invalid)
export function NumberField({ label, value, onChange, min, max, step, hint, placeholder, inputId, error = null }) {
  const autoId = useId()
  const id = inputId || autoId
  const noStep = useNoStepping()
  const errId = `${id}-err`
  return (
    <div className="field">
      <span className="field__label"><label htmlFor={id}>{label}</label>{hint ? <InfoTip text={hint} label={label} /> : null}</span>
      <input
        id={id}
        placeholder={placeholder}
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        ref={noStep.ref}
        onKeyDown={noStep.onKeyDown}
        onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errId : undefined}
      />
      {error ? <div className="srf__err" id={errId}>{error}</div> : null}
    </div>
  )
}

export function Toggle({ label, checked, onChange, hint }) {
  return (
    <span className="toggle-wrap">
      <label className="toggle">
        <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />
        {label}
      </label>
      {hint ? <InfoTip text={hint} label={label} /> : null}
    </span>
  )
}
