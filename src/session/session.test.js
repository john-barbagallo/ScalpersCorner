// S3 — session-scoped entries (18:00 ET expiry, DST-safe) and the Session Check completion layer.

import { makeEntry, currentValue, isExpired, expiredKeys, sessionKeyAt } from './entries.js'
import { sessionCheck } from './check.js'
import { evaluate } from '../engine/index.js'
import { computeCockpitReads } from '../engine/reads/index.js'

const at = (iso) => Date.parse(iso)

describe('session-scoped entries expire at the 18:00 ET trade-date roll', () => {
  it('an entry counts until 17:59 ET and expires at 18:00 ET (EDT, UTC-4)', () => {
    const e = makeEntry(2, at('2026-10-14T21:00:00Z')) // 17:00 EDT
    expect(e.sessionKey).toBe('2026-10-14')
    expect(currentValue(e, at('2026-10-14T21:59:00Z'))).toBe(2) // 17:59 EDT
    expect(currentValue(e, at('2026-10-14T22:00:00Z'))).toBeNull() // 18:00 EDT -> next trade date
    expect(isExpired(e, at('2026-10-14T22:00:00Z'))).toBe(true)
  })

  it('an entry made after 18:00 ET belongs to the NEXT trade date and covers the next morning', () => {
    const e = makeEntry(1, at('2026-10-14T22:30:00Z')) // 18:30 EDT Wed
    expect(e.sessionKey).toBe('2026-10-15')
    expect(currentValue(e, at('2026-10-15T14:00:00Z'))).toBe(1) // 10:00 EDT Thu
    expect(currentValue(e, at('2026-10-15T22:00:00Z'))).toBeNull() // 18:00 EDT Thu
  })

  it('DST end (2026-11-01): the roll is 18:00 EST = 23:00Z, not 22:00Z', () => {
    const e = makeEntry(3, at('2026-11-01T22:30:00Z')) // 17:30 EST Sunday
    expect(e.sessionKey).toBe('2026-11-01')
    expect(currentValue(e, at('2026-11-01T22:59:00Z'))).toBe(3) // 17:59 EST — a naive EDT offset would expire it
    expect(currentValue(e, at('2026-11-01T23:00:00Z'))).toBeNull() // 18:00 EST
  })

  it('DST start (2027-03-14): the roll is 18:00 EDT = 22:00Z, not 23:00Z', () => {
    const e = makeEntry(0, at('2027-03-14T21:30:00Z')) // 17:30 EDT Sunday
    expect(e.sessionKey).toBe('2027-03-14')
    expect(currentValue(e, at('2027-03-14T21:59:00Z'))).toBe(0)
    expect(currentValue(e, at('2027-03-14T22:00:00Z'))).toBeNull()
  })

  it('zero is a real entry; blank / null / NaN clears', () => {
    expect(makeEntry(0, at('2026-10-14T15:00:00Z')).value).toBe(0)
    for (const v of ['', null, undefined, NaN]) expect(makeEntry(v, at('2026-10-14T15:00:00Z'))).toBeNull()
  })

  it('expiredKeys lists only stale entries', () => {
    const now = at('2026-10-15T15:00:00Z')
    const entries = { a: makeEntry(1, at('2026-10-14T15:00:00Z')), b: makeEntry(1, now), c: null }
    expect(expiredKeys(entries, now)).toEqual(['a'])
    expect(sessionKeyAt(now)).toBe('2026-10-15')
  })
})

// --- completion layer --------------------------------------------------------------------------------------
const IN_WINDOW = 10 * 60 + 30
function run({ readiness = { focus: 7, stress: 3, sleep: 7 }, vix = 'NORMAL', atr = 4, atrBaseline = 4, trades = 0, losses = 0, countsUnavailable = false, timeET = IN_WINDOW } = {}) {
  const reads = computeCockpitReads({ atr: atr ?? '', atrBaseline: atrBaseline ?? '' })
  const result = evaluate({
    timeET, market: { status: 'open', reason: '' }, readiness, regimeSignals: { vixBucket: vix }, atr: { state: reads.atrState },
    tradeCount: trades, dayLosses: losses, countsUnavailable, balance: 0, atrPoints: 4, instrument: 'MES',
  })
  return { result, check: sessionCheck(result, { readiness, vixBucket: vix, atr, atrBaseline, countsUnavailable, sizingAvailable: false }) }
}

describe('sessionCheck — missing data never becomes a pass', () => {
  it('everything entered and passing -> complete (and the engine agrees: GO)', () => {
    const { result, check } = run()
    expect(result.goNoGo).toBe('GO')
    expect(check.state).toBe('complete')
  })

  it('readiness not entered: the ENGINE gate still passes (unchanged), the check is incomplete', () => {
    const { result, check } = run({ readiness: { focus: null, stress: null, sleep: null } })
    expect(result.gates.readiness.pass).toBe(true) // engine untouched
    expect(check.gates.readiness.state).toBe('incomplete')
    expect(check.state).toBe('incomplete')
  })

  it('a partial readiness entry that already breaches a floor is a FAIL, not incomplete', () => {
    const { check } = run({ readiness: { focus: 3, stress: null, sleep: null } })
    expect(check.gates.readiness.state).toBe('fail')
    expect(check.state).toBe('failed')
  })

  it('VIX not set -> conditions incomplete although the engine volatility gate passes', () => {
    const { result, check } = run({ vix: null })
    expect(result.gates.volatility.pass).toBe(true)
    expect(check.gates.volatility.state).toBe('incomplete')
    expect(check.gates.volatility.text).toMatch(/VIX/)
  })

  it('ATR / baseline not entered -> incomplete (the engine reads NORMAL without a baseline)', () => {
    for (const p of [{ atr: null }, { atrBaseline: null }, { atrBaseline: 0 }]) {
      const { result, check } = run(p)
      expect(result.gates.volatility.pass).toBe(true)
      expect(check.gates.volatility.state).toBe('incomplete')
    }
  })

  it('VIX HIGH fails even while ATR is missing (an entered value that breaches wins)', () => {
    const { check } = run({ vix: 'HIGH', atr: null })
    expect(check.gates.volatility.state).toBe('fail')
  })

  it('counts unavailable: engine fails CLOSED (NO-GO, unchanged); the check shows INCOMPLETE, not a breach', () => {
    const { result, check } = run({ countsUnavailable: true })
    expect(result.goNoGo).toBe('NO-GO')
    expect(result.gates.lossLimit.pass).toBe(false)
    expect(check.gates.lossLimit.state).toBe('incomplete')
    expect(check.state).toBe('incomplete')
  })

  it('a reached cap on entered counts is a FAIL', () => {
    expect(run({ trades: 3 }).check.gates.lossLimit.state).toBe('fail')
    expect(run({ losses: 2 }).check.gates.lossLimit.state).toBe('fail')
  })

  it('outside every session window -> failed (the clock is always known)', () => {
    const { check } = run({ timeET: 8 * 60 })
    expect(check.gates.window.state).toBe('fail')
    expect(check.state).toBe('failed')
  })

  it('failed outranks incomplete; sizing never affects the overall state', () => {
    const { check } = run({ timeET: 8 * 60, readiness: { focus: null, stress: null, sleep: null } })
    expect(check.state).toBe('failed')
    expect(check.steps.size.state).toBe('info')
  })

  it('the completion layer never turns an engine NO-GO into complete', () => {
    const grid = []
    for (const readiness of [{ focus: 7, stress: 3, sleep: 7 }, { focus: 4, stress: 3, sleep: 7 }, { focus: null, stress: null, sleep: null }])
      for (const vix of ['NORMAL', 'HIGH', null])
        for (const atr of [4, 9, null])
          for (const countsUnavailable of [false, true])
            for (const timeET of [IN_WINDOW, 8 * 60]) grid.push(run({ readiness, vix, atr, countsUnavailable, timeET }))
    for (const { result, check } of grid) {
      if (result.goNoGo === 'NO-GO') expect(check.state).not.toBe('complete')
      if (check.state === 'complete') expect(result.goNoGo).toBe('GO')
    }
  })
})

describe('sessionCheck — conflicting or stale broker counts never complete the check (review H1 / M1)', () => {
  const base = (extra) => {
    const { result } = run()
    return sessionCheck(result, { readiness: { focus: 7, stress: 3, sleep: 7 }, vixBucket: 'NORMAL', atr: 4, atrBaseline: 4, countsUnavailable: false, sizingAvailable: false, ...extra })
  }
  it('a self-report that differs from the broker -> loss limit incomplete, overall incomplete', () => {
    const c = base({ countsConflict: true, countsSelfReported: true })
    expect(c.gates.lossLimit.state).toBe('incomplete')
    expect(c.gates.lossLimit.text).toMatch(/differs from the broker/)
    expect(c.state).toBe('incomplete')
  })
  it('stale broker counts -> incomplete', () => {
    const c = base({ countsStale: true })
    expect(c.gates.lossLimit.state).toBe('incomplete')
    expect(c.gates.lossLimit.text).toMatch(/stale/)
  })
  it('a self-report that already breaches the cap still FAILS even while it conflicts', () => {
    const { result } = run({ trades: 3 })
    const c = sessionCheck(result, { readiness: { focus: 7, stress: 3, sleep: 7 }, vixBucket: 'NORMAL', atr: 4, atrBaseline: 4, countsConflict: true })
    expect(c.gates.lossLimit.state).toBe('fail')
  })
  it('a passing self-report is labelled in the check line', () => {
    expect(base({ countsSelfReported: true }).gates.lossLimit.text).toMatch(/self-reported — not broker verified/)
  })
})
