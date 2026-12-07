// F2 — Tradovate account-read core tests: read-only wall, token renewal, dedupe, auth gating.
import { describe, it, expect } from 'vitest'
import core from './tradovate-core.js'

const { assertReadOnly, isTokenExpired, makeTokenManager, isAuthorizedUid, dedupeFills, mapFillToDraft, READ_ENDPOINTS } = core
const { pairRoundTrips, inferStop, buildRoundTripDrafts, economicsFor } = core
const { isCompleteFill, unionFillsById, fillsReadCutoff, isAlreadyExists, FILLS_READ_WINDOW_DAYS, fillsPersistOk } = core

// fill factory: id, contractId, instrument, side, qty, price, timestamp
let _t = 0
const fill = (side, qty, price, over = {}) => ({ id: over.id || 'f' + ++_t, contractId: 42, instrument: 'MESU6', side, qty, price, timestamp: over.timestamp || '2026-07-26T14:0' + (_t % 10) + ':00Z', ...over })
const CM = 1.24 // MES per-side commission
const PV = 5 // MES point value

describe('READ-ONLY WALL — no write/order endpoint is constructible', () => {
  it('allows the known read endpoints', () => {
    for (const e of READ_ENDPOINTS) expect(assertReadOnly(e)).toBe(e.toLowerCase())
    expect(() => assertReadOnly('/fill/list?since=2026-01-01')).not.toThrow()
    expect(() => assertReadOnly('/contract/item?id=123')).not.toThrow()
  })
  it('REFUSES every order-mutation shape', () => {
    const forbidden = [
      '/order/placeOrder', '/order/cancelOrder', '/order/modifyOrder', '/order/placeOSO', '/order/placeOCO',
      '/orderStrategy/startOrderStrategy', '/position/closePosition', '/account/liquidatePosition',
      '/order/item', '/contract/create', '/admin/whatever', '/order/cancelAllOrders',
    ]
    for (const p of forbidden) expect(() => assertReadOnly(p)).toThrow(/READ-ONLY WALL/)
  })
  it('REFUSES anything not explicitly on the allowlist', () => {
    expect(() => assertReadOnly('/user/syncrequest')).toThrow(/READ-ONLY WALL/)
    expect(() => assertReadOnly('')).toThrow(/READ-ONLY WALL/)
  })
})

describe('token renewal', () => {
  it('is expired when never fetched or within the skew window; fresh otherwise', () => {
    expect(isTokenExpired(0, 1000)).toBe(true)
    expect(isTokenExpired(null, 1000)).toBe(true)
    const exp = 10_000_000
    expect(isTokenExpired(exp, exp - 130_000)).toBe(false) // > 2min before expiry -> fresh
    expect(isTokenExpired(exp, exp - 60_000)).toBe(true) // within 2min skew -> renew
    expect(isTokenExpired(exp, exp + 1)).toBe(true) // past expiry
  })
  it('caches the token and re-authenticates only after expiry', async () => {
    let calls = 0
    const authFn = async () => { calls += 1; return { accessToken: 'tok' + calls, expiresAtMs: 1_000_000 } }
    const mgr = makeTokenManager(authFn)
    const t0 = 500_000
    expect(await mgr.get(t0)).toBe('tok1') // first -> authenticates
    expect(await mgr.get(t0 + 60_000)).toBe('tok1') // still fresh -> cached, no new auth
    expect(calls).toBe(1)
    expect(await mgr.get(1_000_001)).toBe('tok2') // past expiry -> re-authenticates
    expect(calls).toBe(2)
  })
})

describe('auth gating', () => {
  it('only the exact allowed uid passes', () => {
    expect(isAuthorizedUid('john123', 'john123')).toBe(true)
    expect(isAuthorizedUid('john123', 'someoneelse')).toBe(false)
    expect(isAuthorizedUid('', 'john123')).toBe(false)
    expect(isAuthorizedUid('john123', '')).toBe(false) // unconfigured allowlist denies all
    expect(isAuthorizedUid(undefined, undefined)).toBe(false)
  })
})

describe('fill dedupe + draft mapping', () => {
  it('drops already-imported and intra-batch duplicate fills', () => {
    const fills = [{ id: 1 }, { id: 2 }, { id: 2 }, { id: 3 }, { id: null }]
    const out = dedupeFills(fills, [3])
    expect(out.map((f) => f.id)).toEqual([1, 2]) // 3 already imported, dup 2 collapsed, null dropped
  })
  it('maps a fill to a DRAFT (no grade/outcome), side inferred from action', () => {
    const d = mapFillToDraft({ id: 9, timestamp: '2026-07-24T14:00:00Z', contractId: 42, action: 'Sell', qty: 2, price: 5000.25 }, 'MESU6')
    expect(d).toMatchObject({ source: 'tradovate-fill', fillId: 9, instrument: 'MESU6', side: 'sell', qty: 2, price: 5000.25, draft: true })
    expect(mapFillToDraft({ id: 10, action: 'Buy', contractId: 42 }).side).toBe('buy')
  })
})

describe('economicsFor', () => {
  // SC-037: fail closed — no default to micro economics for an unknown contract (sc037.test.js has the cases)
  it('MES = $5/pt $1.24/side; ES = $50/pt; an unknown contract has none', () => {
    expect(economicsFor('MESU6')).toEqual({ pointValue: 5, commissionPerSide: 1.24 })
    expect(economicsFor('ESU6').pointValue).toBe(50)
    expect(economicsFor('')).toBeNull()
  })
})

describe('pairRoundTrips — FIFO flat->flat cycles + commission math', () => {
  it('simple 1-lot long round trip: +10pt = $50 gross - $2.48 comm', () => {
    const { trips, open } = pairRoundTrips([fill('buy', 1, 5000), fill('sell', 1, 5010)])
    expect(open).toBeNull()
    expect(trips).toHaveLength(1)
    const t = trips[0]
    expect(t.dir).toBe('long')
    expect(t.qty).toBe(1)
    expect(t.entryAvg).toBe(5000); expect(t.exitAvg).toBe(5010)
    expect(t.grossPnl).toBe((5010 - 5000) * PV) // +50
    expect(t.commission).toBeCloseTo(2 * CM, 10) // 2 contract-sides
    expect(t.realizedPnl).toBeCloseTo(50 - 2 * CM, 10)
  })

  it('short round trip: sell high, buy low = profit', () => {
    const { trips } = pairRoundTrips([fill('sell', 2, 5010), fill('buy', 2, 5000)])
    expect(trips[0].dir).toBe('short')
    // gross = (sellNotional - buyNotional)*PV = (2*5010 - 2*5000)*5 = +100 (sold high, bought back low)
    expect(trips[0].grossPnl).toBe(100)
    expect(trips[0].entryAvg).toBe(5010); expect(trips[0].exitAvg).toBe(5000)
    expect(trips[0].commission).toBeCloseTo(4 * CM, 10)
  })

  it('adds + scale-outs: avg entry, avg exit, one cycle', () => {
    // buy 1@5000, buy 1@5002 (add) -> pos 2; sell 1@5010 (scale out), sell 1@5012 (flat)
    const { trips, open } = pairRoundTrips([
      fill('buy', 1, 5000), fill('buy', 1, 5002), fill('sell', 1, 5010), fill('sell', 1, 5012),
    ])
    expect(open).toBeNull()
    expect(trips).toHaveLength(1)
    const t = trips[0]
    expect(t.qty).toBe(2)
    expect(t.entryAvg).toBe(5001) // (5000+5002)/2
    expect(t.exitAvg).toBe(5011) // (5010+5012)/2
    expect(t.grossPnl).toBe(((5010 + 5012) - (5000 + 5002)) * PV) // +100
    expect(t.commission).toBeCloseTo(4 * CM, 10)
  })

  it('partial fills within a leg still net one cycle', () => {
    const { trips } = pairRoundTrips([fill('buy', 3, 5000), fill('sell', 1, 5005), fill('sell', 2, 5008)])
    expect(trips).toHaveLength(1)
    expect(trips[0].qty).toBe(3)
    expect(trips[0].grossPnl).toBe(((5005 + 2 * 5008) - 3 * 5000) * PV)
  })

  it('a single fill that CROSSES flat closes one cycle and opens the opposite', () => {
    // long 2 @5000, then SELL 3 @5010: closes the long 2 (cycle A) and opens short 1 (cycle B, still open)
    const { trips, open } = pairRoundTrips([fill('buy', 2, 5000), fill('sell', 3, 5010)])
    expect(trips).toHaveLength(1)
    expect(trips[0].dir).toBe('long')
    expect(trips[0].qty).toBe(2)
    expect(trips[0].grossPnl).toBe((2 * 5010 - 2 * 5000) * PV) // only the 2 closed count
    expect(open).not.toBeNull() // the remaining short 1 is an open position, not a completed trade
    expect(open.dir).toBe('short')
  })

  it('multi-trade day: two independent round trips', () => {
    const { trips } = pairRoundTrips([
      fill('buy', 1, 5000), fill('sell', 1, 5004), // trip 1
      fill('sell', 1, 5010), fill('buy', 1, 5006), // trip 2 (short)
    ])
    expect(trips).toHaveLength(2)
    expect(trips[0].dir).toBe('long'); expect(trips[1].dir).toBe('short')
  })

  it('an unclosed position is returned as open, never a trade', () => {
    const { trips, open } = pairRoundTrips([fill('buy', 1, 5000)])
    expect(trips).toHaveLength(0)
    expect(open.dir).toBe('long')
  })
})

describe('raw-fill persistence helpers (E.5)', () => {
  const good = { id: 9, contractId: 42, action: 'Buy', qty: 1, price: 5000, timestamp: '2026-07-29T14:00:00Z' }

  it('isCompleteFill: accepts a well-formed raw fill', () => {
    expect(isCompleteFill(good)).toBe(true)
  })
  it('isCompleteFill: rejects a fill missing ANY required field (never persist a partial — delete is denied)', () => {
    for (const k of ['id', 'contractId', 'action', 'qty', 'price', 'timestamp']) {
      const bad = { ...good }; delete bad[k]
      expect(isCompleteFill(bad)).toBe(false)
    }
    expect(isCompleteFill({ ...good, qty: NaN })).toBe(false)
    expect(isCompleteFill({ ...good, price: 'x' })).toBe(false)
    expect(isCompleteFill({ ...good, action: '' })).toBe(false)
    expect(isCompleteFill(null)).toBe(false)
  })
  it('unionFillsById: dedupes persisted + live by fill id (a fill is the same fact wherever it came from)', () => {
    const persisted = [{ id: 1, price: 5000 }, { id: 2, price: 5001 }]
    const live = [{ id: 2, price: 5001 }, { id: 3, price: 5002 }] // id 2 overlaps
    expect(unionFillsById(persisted, live).map((f) => f.id)).toEqual([1, 2, 3])
  })
  it('unionFillsById: drops null ids and tolerates empty input', () => {
    expect(unionFillsById([{ id: null }, { id: 5 }], []).map((f) => f.id)).toEqual([5])
    expect(unionFillsById()).toEqual([])
  })

  it('fillsReadCutoff: an ISO cutoff `windowDays` before now (bounds the poll read)', () => {
    expect(fillsReadCutoff(Date.parse('2026-07-29T00:00:00Z'), 30)).toBe('2026-06-29T00:00:00.000Z')
    // default window is well beyond Tradovate's live ~24h fill window (the dedupe invariant)
    expect(FILLS_READ_WINDOW_DAYS).toBeGreaterThan(1)
    const def = fillsReadCutoff(Date.parse('2026-07-29T00:00:00Z'))
    expect(Date.parse('2026-07-29T00:00:00Z') - Date.parse(def)).toBe(FILLS_READ_WINDOW_DAYS * 86400000)
  })

  it('isAlreadyExists: recognizes the benign create-collision (gRPC 6 / code / message), rejects others', () => {
    expect(isAlreadyExists({ code: 6 })).toBe(true)
    expect(isAlreadyExists({ code: 'already-exists' })).toBe(true)
    expect(isAlreadyExists({ message: 'Document already exists: users/x/fills/9' })).toBe(true)
    expect(isAlreadyExists({ code: 7 })).toBe(false) // PERMISSION_DENIED — must NOT be swallowed
    expect(isAlreadyExists(null)).toBe(false)
  })

  it('fillsPersistOk: healthy when the read succeeded and writes did not error', () => {
    expect(fillsPersistOk({ readFailed: false, writeError: false, liveCount: 3, readCount: 5 })).toBe(true)
    // fresh store: read empty, only fresh creates (no already-exists) → legitimately NEW, still ok
    expect(fillsPersistOk({ liveCount: 3, readCount: 0, sawAlreadyExists: false })).toBe(true)
    expect(fillsPersistOk({})).toBe(true) // nothing happening (no live fills) is fine
  })
  it('fillsPersistOk: FALSE on a rejected read', () => {
    expect(fillsPersistOk({ readFailed: true })).toBe(false)
  })
  it('fillsPersistOk: FALSE on a rejected (non-collision) write', () => {
    expect(fillsPersistOk({ writeError: true, readCount: 5 })).toBe(false)
  })
  it('fillsPersistOk: FALSE on read-empty-while-stored (writes "work" but the read sees nothing)', () => {
    // a fill is provably stored (already-exists) yet the windowed read returned 0 → the read is broken.
    expect(fillsPersistOk({ liveCount: 2, readCount: 0, sawAlreadyExists: true })).toBe(false)
  })
})

describe('inferStop — proposal, never assumption (REGRESSION: same stop, same R)', () => {
  const trip = { contractId: 42, dir: 'long', entryAvg: 5000, entryTs: '2026-07-26T14:00:00Z', exitTs: '2026-07-26T14:30:00Z' }
  it('finds the initial sell-stop protecting a long; 1R = |entry - stop|', () => {
    const orders = [{ contractId: 42, action: 'Sell', orderType: 'Stop', status: 'Working', stopPrice: 4996, timestamp: '2026-07-26T14:01:00Z' }]
    const s = inferStop(orders, trip)
    expect(s.hasStop).toBe(true); expect(s.stopPrice).toBe(4996); expect(s.oneR).toBe(4); expect(s.moved).toBe(false)
  })
  it('moved stop (cancel + replace): uses INITIAL placement and flags moved', () => {
    const orders = [
      { contractId: 42, action: 'Sell', orderType: 'Stop', status: 'Canceled', stopPrice: 4996, timestamp: '2026-07-26T14:01:00Z' }, // initial, later moved
      { contractId: 42, action: 'Sell', orderType: 'Stop', status: 'Working', stopPrice: 5002, timestamp: '2026-07-26T14:15:00Z' }, // replacement (breakeven+)
    ]
    const s = inferStop(orders, trip)
    expect(s.moved).toBe(true)
    expect(s.stopPrice).toBe(4996) // ORIGINAL risk, not the moved-to price
    expect(s.oneR).toBe(4) // risk at inception
  })
  it('no stop order -> hasStop false, oneR null (blank for manual, never guessed)', () => {
    expect(inferStop([], trip)).toMatchObject({ hasStop: false, oneR: null })
    // a BUY stop is not a long's protective stop; ignored
    expect(inferStop([{ contractId: 42, action: 'Buy', orderType: 'Stop', status: 'Working', stopPrice: 5100, timestamp: '2026-07-26T14:01:00Z' }], trip).hasStop).toBe(false)
  })
})

describe('inferStop — admissible window + status filtering (Commit D)', () => {
  const trip = { contractId: 42, dir: 'long', entryAvg: 5000, entryTs: '2026-07-26T14:00:00Z', exitTs: '2026-07-26T14:30:00Z' }
  const sellStop = (over) => ({ contractId: 42, action: 'Sell', orderType: 'Stop', status: 'Working', stopPrice: 4996, ...over })

  it('a WORKING stop placed slightly before entry is admitted (window not artificially tight)', () => {
    // Not the trader's workflow (his stops are attached after entry), but the widened lower bound + prevExit
    // guard mean a still-working stop near entry is no longer excluded by an arbitrary 1s bound.
    const stopTs = '2026-07-26T13:59:55Z'
    expect(core.tsMs(stopTs)).toBeLessThan(core.tsMs(trip.entryTs) - 1000) // would fail the OLD boundary
    const s = inferStop([sellStop({ status: 'Working', timestamp: stopTs })], trip)
    expect(s.hasStop).toBe(true)
    expect(s.stopPrice).toBe(4996)
    expect(s.oneR).toBe(4)
  })

  it('LEFTOVER: a stop from a prior position on the same contract is NOT attributed to a later trip', () => {
    const trip2 = { ...trip, entryTs: '2026-07-26T15:00:00Z', exitTs: '2026-07-26T15:30:00Z' }
    const leftover = sellStop({ stopPrice: 4990, timestamp: '2026-07-26T14:05:00Z' }) // during the PRIOR position
    const s = inferStop([leftover], trip2, { prevExitTsSameContract: '2026-07-26T14:30:00Z' })
    expect(s.hasStop).toBe(false) // bounded below by the prior exit → not seen
  })

  it('WINNER (no bracket): a stop placed AFTER entry, OCO-cancelled by the target fill, is STILL admitted', () => {
    // the real workflow: enter, then attach stop+target; target fills -> OCO cancels the resting stop ->
    // final status Canceled. This is the normal end-state of a winner and must still resolve R.
    const s = inferStop([sellStop({ status: 'Canceled', stopPrice: 4996, timestamp: '2026-07-26T14:02:00Z' })], trip)
    expect(s.hasStop).toBe(true)
    expect(s.stopPrice).toBe(4996)
    expect(s.oneR).toBe(4)
    expect(s.moved).toBe(false)
  })

  it('a stop CANCELLED BEFORE entry (pre-entry abandon) is excluded → hasStop false', () => {
    const s = inferStop([sellStop({ status: 'Canceled', stopPrice: 4990, timestamp: '2026-07-26T13:59:00Z' })], trip)
    expect(s.hasStop).toBe(false) // placed before entry — not this position's protective stop
  })

  it('a stop with MISSING or UNRECOGNIZED status is not admitted (blank beats wrong)', () => {
    expect(inferStop([sellStop({ status: undefined, timestamp: '2026-07-26T14:01:00Z' })], trip).hasStop).toBe(false)
    expect(inferStop([sellStop({ status: 'Zork', timestamp: '2026-07-26T14:01:00Z' })], trip).hasStop).toBe(false)
    expect(inferStop([sellStop({ status: 'Rejected', timestamp: '2026-07-26T14:01:00Z' })], trip).hasStop).toBe(false)
  })

  it('MULTIPLE qualifying stops → the EARLIEST admissible is chosen (sets 1R); moved flagged', () => {
    const s = inferStop([
      sellStop({ stopPrice: 4996, timestamp: '2026-07-26T14:01:00Z' }), // earliest
      sellStop({ stopPrice: 4994, timestamp: '2026-07-26T14:05:00Z' }),
    ], trip)
    expect(s.stopPrice).toBe(4996) // earliest, not the tighter/looser later one
    expect(s.oneR).toBe(4)
    expect(s.moved).toBe(true)
  })

  it('SAFE DEGRADATION: no admissible stop → R blank, NEVER inferred from the exit', () => {
    const tripLoss = { ...trip, exitAvg: 4990 } // if an exit-fallback existed, oneR would be |5000-4990| = 10
    const s = inferStop([], tripLoss)
    expect(s.hasStop).toBe(false)
    expect(s.oneR).toBeNull() // not 10 — the exit is never used
  })

  it('GUARD: inferStop never references trip.exitAvg (no future exit-fallback can be reintroduced)', () => {
    expect(core.inferStop.toString()).not.toMatch(/exitAvg/)
  })
})

describe('buildRoundTripDrafts — pnl + proposed R, confirm-gated shape', () => {
  // SC-037: the proposed R is the app's R — signed points / 1R points (gross); it was realized $ / (1R x pointValue x qty)
  it('proposes R as signed points / 1R points; draft carries no tag/outcome', () => {
    const fills = [fill('buy', 1, 5000, { id: 'a', timestamp: '2026-07-26T14:00:00Z' }), fill('sell', 1, 5010, { id: 'b', timestamp: '2026-07-26T14:20:00Z' })]
    const orders = [{ contractId: 42, action: 'Sell', orderType: 'Stop', status: 'Filled', stopPrice: 4995, timestamp: '2026-07-26T14:01:00Z' }] // 1R = 5pt = $25
    const { drafts } = buildRoundTripDrafts(fills, orders)
    expect(drafts).toHaveLength(1)
    const d = drafts[0]
    expect(d.realizedPnl).toBeCloseTo(50 - 2 * CM, 10)
    expect(d.proposedR).toBeCloseTo(10 / 5, 6) // +10 points over a 5-point stop = +2R (net $ stays in realizedPnl)
    expect(d.draft).toBe(true)
    expect(d.setupTag).toBeUndefined() // empty tag — the owner picks it
    expect(d.outcome).toBeUndefined() // not a journal entry until confirmed
    expect(d.tripKey).toBe('42:a:b')
  })
  it('no stop -> proposedR null (blank for manual entry)', () => {
    const { drafts } = buildRoundTripDrafts([fill('buy', 1, 5000, { id: 'a' }), fill('sell', 1, 5010, { id: 'b' })], [])
    expect(drafts[0].proposedR).toBeNull()
    expect(drafts[0].stop.hasStop).toBe(false)
  })
  it('WINNER round-trip: a target-cancelled stop still yields a proposed R (not blank)', () => {
    // enter buy@5000 (14:00), target fills sell@5010 (14:20); the attached stop @4995 (14:02) is OCO-cancelled.
    const fills = [fill('buy', 1, 5000, { id: 'a', timestamp: '2026-07-26T14:00:00Z' }), fill('sell', 1, 5010, { id: 'b', timestamp: '2026-07-26T14:20:00Z' })]
    const orders = [{ contractId: 42, action: 'Sell', orderType: 'Stop', status: 'Canceled', stopPrice: 4995, timestamp: '2026-07-26T14:02:00Z' }]
    const { drafts } = buildRoundTripDrafts(fills, orders)
    expect(drafts[0].stop.hasStop).toBe(true)
    expect(drafts[0].stop.stopPrice).toBe(4995)
    expect(drafts[0].proposedR).not.toBeNull() // was blanked by the live-leg regression; now resolves
  })

  it('LEFTOVER across two trips: trip 1 resolves its stop; trip 2 does NOT inherit it', () => {
    // two long round-trips on the same contract; the only stop belongs to trip 1's window.
    const fills = [
      fill('buy', 1, 5000, { id: 'a', timestamp: '2026-07-26T14:00:00Z' }),
      fill('sell', 1, 5010, { id: 'b', timestamp: '2026-07-26T14:20:00Z' }), // trip 1 exit
      fill('buy', 1, 5020, { id: 'c', timestamp: '2026-07-26T15:00:00Z' }),
      fill('sell', 1, 5030, { id: 'd', timestamp: '2026-07-26T15:20:00Z' }), // trip 2 exit
    ]
    const orders = [{ contractId: 42, action: 'Sell', orderType: 'Stop', status: 'Filled', stopPrice: 4995, timestamp: '2026-07-26T14:01:00Z' }]
    const { drafts } = buildRoundTripDrafts(fills, orders)
    expect(drafts).toHaveLength(2)
    expect(drafts[0].stop.hasStop).toBe(true) // trip 1 owns the stop
    expect(drafts[0].stop.stopPrice).toBe(4995)
    expect(drafts[1].stop.hasStop).toBe(false) // trip 2 is bounded below by trip 1's exit → blank, not inherited
    expect(drafts[1].proposedR).toBeNull()
  })
})
