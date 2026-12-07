import { describe, it, expect } from 'vitest'
import {
  windowGate,
  lossLimitGate,
  readinessGate,
  volatilityGate,
  evaluateGates,
  etMinutesOf,
  SESSION_WINDOWS,
} from './gates.js'

const H = (h, m = 0) => h * 60 + m

const OPEN = { status: 'open', reason: '' } // a regular full trading day (session/marketCalendar.js)

describe('windowGate — policy SW-3: one window 10:00:00 (in) to 15:00:00 (out) ET', () => {
  it('every minute of the day: GO exactly for 10:00 <= t < 15:00 on a regular trading day', () => {
    for (let t = 0; t < 1440; t++) {
      const g = windowGate(t, { market: OPEN })
      expect(g.pass, `minute ${t}`).toBe(t >= H(10) && t < H(15))
      expect(g.status).toBe(t < H(10) ? 'before' : t < H(15) ? 'open' : 'after')
    }
  })
  it('boundaries: 09:59 out, 10:00 in, 14:59 in, 15:00 out (seconds are floored: 14:59:59 is minute 14:59)', () => {
    expect(windowGate(H(9, 59), { market: OPEN }).pass).toBe(false)
    expect(windowGate(H(10), { market: OPEN }).pass).toBe(true)
    expect(windowGate(H(14, 59), { market: OPEN }).pass).toBe(true)
    expect(windowGate(H(15), { market: OPEN }).pass).toBe(false)
  })
  it('no midday exclusion and no Evening window (the SW-1 dead zone and SW-2 gaps/Evening are gone)', () => {
    for (const t of [H(11, 31), H(12), H(13, 30), H(13, 59)]) expect(windowGate(t, { market: OPEN }).pass).toBe(true)
    for (const t of [H(18), H(19), H(20), H(15, 30), H(9, 30)]) expect(windowGate(t, { market: OPEN }).pass).toBe(false)
    // a leftover SW-2 option is ignored
    expect(windowGate(H(19), { market: OPEN, eveningEnabled: true }).pass).toBe(false)
  })
  it('reasons and the countdown come from the same comparison', () => {
    expect(windowGate(H(9, 15), { market: OPEN })).toMatchObject({ status: 'before', minutesToChange: 45, reason: 'window opens at 10:00 AM ET' })
    expect(windowGate(H(14, 59), { market: OPEN })).toMatchObject({ status: 'open', minutesToChange: 1, detail: 'window open · closes at 3:00 PM ET', window: 'SW-3' })
    expect(windowGate(H(15), { market: OPEN })).toMatchObject({ status: 'after', minutesToChange: null, reason: 'window closed for today (closed at 3:00 PM ET)' })
  })
  it('accepts HH:MM strings', () => {
    expect(windowGate('10:00', { market: OPEN }).pass).toBe(true)
    expect(windowGate('15:00', { market: OPEN }).pass).toBe(false)
  })
})

describe('windowGate — the market calendar decides whether there is a window at all (fail closed)', () => {
  it('a closed market is NO-GO all day, inside 10:00–15:00 too', () => {
    for (let t = 0; t < 1440; t += 7) {
      const g = windowGate(t, { market: { status: 'closed', reason: 'weekend' } })
      expect(g.pass).toBe(false)
      expect(g.status).toBe('market-closed')
    }
    expect(windowGate(H(11), { market: { status: 'closed', reason: 'weekend' } }).reason).toBe('market closed — weekend; no window today')
  })
  it('no calendar verdict, an unknown status or an uncovered date is NO-GO (never assumed open)', () => {
    expect(windowGate(H(11)).status).toBe('unavailable')
    expect(windowGate(H(11), {}).pass).toBe(false)
    expect(windowGate(H(11), { market: null }).pass).toBe(false)
    expect(windowGate(H(11), { market: { status: 'OPEN' } }).pass).toBe(false)
    expect(windowGate(H(11), { market: { status: 'unavailable', reason: 'the market calendar covers 2025-01-01 to 2026-12-31 only' } }))
      .toMatchObject({ pass: false, status: 'unavailable', reason: 'market calendar unavailable — the market calendar covers 2025-01-01 to 2026-12-31 only; no window today' })
  })
  it('an unreadable time is NO-GO', () => {
    for (const t of [NaN, 'xx', -1, 1440, Infinity]) expect(windowGate(t, { market: OPEN }).pass).toBe(false)
  })
})

describe('etMinutesOf — DST-safe ET conversion (regardless of machine tz)', () => {
  it('maps a winter (EST, UTC-5) instant to the correct ET wall-clock minute', () => {
    // 2026-01-15 15:00Z − 5h = 10:00 ET
    expect(etMinutesOf(new Date('2026-01-15T15:00:00Z'))).toBe(H(10))
  })
  it('maps a summer (EDT, UTC-4) instant to the correct ET wall-clock minute', () => {
    // 2026-07-15 14:00Z − 4h = 10:00 ET — SAME ET minute as winter despite a different UTC offset
    expect(etMinutesOf(new Date('2026-07-15T14:00:00Z'))).toBe(H(10))
  })
  it('handles the spring-forward transition (offset shifts −5 → −4)', () => {
    // 2026-03-07 (EST, −5): 12:00Z → 07:00 ET
    expect(etMinutesOf(new Date('2026-03-07T12:00:00Z'))).toBe(H(7))
    // 2026-03-08 DST begins at 02:00 local: same 12:00Z is now EDT (−4) → 08:00 ET
    expect(etMinutesOf(new Date('2026-03-08T12:00:00Z'))).toBe(H(8))
  })
  it('window verdict follows ET, not UTC, across DST', () => {
    // both instants are 10:00 ET (window open) though their UTC times differ by an hour
    expect(windowGate(etMinutesOf(new Date('2026-01-15T15:00:00Z')), { market: OPEN }).pass).toBe(true)
    expect(windowGate(etMinutesOf(new Date('2026-07-15T14:00:00Z')), { market: OPEN }).pass).toBe(true)
    // and 15:00 ET is closed in both seasons (20:00Z in winter, 19:00Z in summer)
    expect(windowGate(etMinutesOf(new Date('2026-01-15T20:00:00Z')), { market: OPEN }).pass).toBe(false)
    expect(windowGate(etMinutesOf(new Date('2026-07-15T19:00:00Z')), { market: OPEN }).pass).toBe(false)
    expect(windowGate(etMinutesOf(new Date('2026-07-15T18:59:59Z')), { market: OPEN }).pass).toBe(true)
  })
})

describe('lossLimitGate — hard 3-trade daily cap (§3) + 2-loss lockout', () => {
  it('passes under both limits', () => expect(lossLimitGate(0, 0).pass).toBe(true))
  it('passes at 1 loss / 2 trades', () => expect(lossLimitGate(1, 2).pass).toBe(true))
  it('fails at 2 losses', () => expect(lossLimitGate(2, 0).pass).toBe(false))
  it('trips NO-GO at exactly 3 trades', () => expect(lossLimitGate(0, 3).pass).toBe(false))
  it('still passes at 2 of 3 trades', () => expect(lossLimitGate(0, 2).pass).toBe(true))

  it('shows trade progress in the detail while passing', () => {
    expect(lossLimitGate(0, 2).detail).toMatch(/2 of 3 trades used/)
  })
  it('reason names the cap when it trips', () => {
    expect(lossLimitGate(0, 3).reason).toMatch(/trade cap reached \(3 of 3\)/)
  })
  it('FAILS CLOSED when the fill-derived counts are unavailable (never a silent pass)', () => {
    const g = lossLimitGate(0, 0, { countsUnavailable: true })
    expect(g.pass).toBe(false) // even at 0/0 — cap can't verify, so NO-GO
    expect(g.reason).toMatch(/trade\/loss count unavailable/)
  })
  it('surfaces ONE unavailable reason, not two stacked rows (both counts on the one gate)', () => {
    const g = lossLimitGate(0, 0, { countsUnavailable: true })
    // a single reason string — the gate is one row; presentation cannot stack two redundant NO-GOs
    expect(typeof g.reason).toBe('string')
    expect(g.reason.match(/unavailable/g)).toHaveLength(1)
  })
})

describe('readinessGate — WORST-OF (§6, never an average)', () => {
  it('passes when all factors are within floors', () => {
    expect(readinessGate({ focus: 7, stress: 3, sleep: 7 }).pass).toBe(true)
  })
  it('fails on low Focus (<= 4)', () => {
    expect(readinessGate({ focus: 4, stress: 3, sleep: 8 }).pass).toBe(false)
  })
  it('fails on low Sleep (<= 4)', () => {
    expect(readinessGate({ focus: 8, stress: 3, sleep: 2 }).pass).toBe(false)
  })
  it('fails on high Stress (>= 7)', () => {
    expect(readinessGate({ focus: 9, stress: 7, sleep: 9 }).pass).toBe(false)
  })
  it('worst-of: one bad factor fails despite great others', () => {
    expect(readinessGate({ focus: 10, stress: 10, sleep: 10 }).pass).toBe(false)
  })
})

describe('volatilityGate (§6)', () => {
  it('passes on NORMAL ATR + NORMAL VIX', () => {
    expect(volatilityGate('NORMAL', 'NORMAL').pass).toBe(true)
  })
  it('fails on EXTREME ATR', () => {
    expect(volatilityGate('EXTREME', 'NORMAL').pass).toBe(false)
  })
  it('fails on HIGH (extreme) VIX bucket', () => {
    expect(volatilityGate('NORMAL', 'HIGH').pass).toBe(false)
  })
})

describe('evaluateGates — goNoGo is AND of gates; the window never overrides another gate', () => {
  const baseCtx = {
    timeET: H(10, 30), // inside the window
    market: { status: 'open', reason: '' },
    dayLosses: 0,
    tradeCount: 0,
    readiness: { focus: 8, stress: 2, sleep: 8 },
    atr: { state: 'NORMAL' },
    regimeSignals: { vixBucket: 'NORMAL' },
  }
  it('GO when every gate passes', () => {
    expect(evaluateGates(baseCtx).goNoGo).toBe('GO')
  })
  it('NO-GO when any gate fails', () => {
    const r = evaluateGates({ ...baseCtx, readiness: { focus: 2, stress: 2, sleep: 8 } })
    expect(r.goNoGo).toBe('NO-GO')
    expect(r.gates.readiness.pass).toBe(false)
  })
  it('the hard 3-trade cap trips goNoGo to NO-GO even with everything else green', () => {
    const r = evaluateGates({ ...baseCtx, tradeCount: 3 })
    expect(r.goNoGo).toBe('NO-GO')
    expect(r.gates.lossLimit.pass).toBe(false)
  })
  it('evening time is NO-GO, eveningWindowEnabled or not (SW-3 has no Evening window)', () => {
    const evening = { ...baseCtx, timeET: H(19) }
    expect(evaluateGates(evening).goNoGo).toBe('NO-GO')
    expect(evaluateGates({ ...evening, eveningWindowEnabled: true }).goNoGo).toBe('NO-GO')
  })
  it('a closed or unknown market day is NO-GO with everything else green', () => {
    expect(evaluateGates({ ...baseCtx, market: { status: 'closed', reason: 'weekend' } }).goNoGo).toBe('NO-GO')
    const { market, ...noMarket } = baseCtx // eslint-disable-line no-unused-vars
    expect(evaluateGates(noMarket).goNoGo).toBe('NO-GO')
  })
  it('inside the window every other gate still decides: a failed discipline or readiness gate is NO-GO at every open minute', () => {
    for (let t = H(10); t < H(15); t++) {
      expect(evaluateGates({ ...baseCtx, timeET: t, tradeCount: 3 }).goNoGo).toBe('NO-GO')
      expect(evaluateGates({ ...baseCtx, timeET: t, dayLosses: 2 }).goNoGo).toBe('NO-GO')
      expect(evaluateGates({ ...baseCtx, timeET: t, countsUnavailable: true }).goNoGo).toBe('NO-GO')
      expect(evaluateGates({ ...baseCtx, timeET: t, readiness: { focus: 8, stress: 7, sleep: 8 } }).goNoGo).toBe('NO-GO')
      expect(evaluateGates({ ...baseCtx, timeET: t, atr: { state: 'EXTREME' } }).goNoGo).toBe('NO-GO')
    }
  })
  it('unavailable fill-derived counts force NO-GO even with everything else green', () => {
    const r = evaluateGates({ ...baseCtx, countsUnavailable: true })
    expect(r.goNoGo).toBe('NO-GO')
    expect(r.gates.lossLimit.pass).toBe(false)
  })
})

describe('SESSION_WINDOWS (historical SW-2 time-of-day buckets, analytics only) shape', () => {
  it('defines exactly A, B, C with C opt-in — bounds unchanged', () => {
    expect(SESSION_WINDOWS.map((w) => [w.key, w.label, w.open, w.close])).toEqual([['A', 'Morning', 600, 690], ['B', 'Afternoon', 840, 960], ['C', 'Evening', 1080, 1200]])
    expect(SESSION_WINDOWS.map((w) => w.key)).toEqual(['A', 'B', 'C'])
    expect(SESSION_WINDOWS.find((w) => w.key === 'C').optIn).toBe(true)
    expect(SESSION_WINDOWS.find((w) => w.key === 'A').optIn).toBeUndefined()
  })
})
