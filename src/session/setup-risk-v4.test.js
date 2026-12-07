// Setup-based Risk & size V4 (owner / PM 2026-11-18): the trader's PLANNED stop (ticks or points) is the trade plan; the
// engine's 1.25 × ATR stop stays, unchanged, as a labelled volatility reference. SYNTHETIC figures only.
import { describe, it, expect } from 'vitest'
import { ROOTS, INSTRUMENTS } from '../instruments/registry.js'
import {
  contractSpec, riskForStop, convertStopText, readBudget, compareBudget, referenceVsPlanned, guardSizeSuggestion,
  riskRecord, readRisk, riskKey, RISK_LIMITS, STOP_UNITS,
} from './contractRisk.js'
import { suggestSize } from '../engine/sizing.js'
import config from '../engine/config.js'
import { stopBasis } from './stopBasis.js'
import { sha256Hex } from '../review/sha256.js'

// the exchange's tick value per contract, in dollars (CME Group specifications) — independent of the registry
const TICK_VALUE = { ES: 12.5, MES: 1.25, NQ: 5, MNQ: 0.5, YM: 5, MYM: 0.5, RTY: 5, M2K: 0.5, GC: 10, MGC: 1, SI: 25, SIL: 5, CL: 10, MCL: 1, NG: 10, MNG: 1 }
const TICK = { ES: 0.25, MES: 0.25, NQ: 0.25, MNQ: 0.25, YM: 1, MYM: 1, RTY: 0.1, M2K: 0.1, GC: 0.1, MGC: 0.1, SI: 0.005, SIL: 0.005, CL: 0.01, MCL: 0.01, NG: 0.001, MNG: 0.001 }
const PAIRS = [['ES', 'MES', 10], ['NQ', 'MNQ', 10], ['YM', 'MYM', 10], ['RTY', 'M2K', 10], ['GC', 'MGC', 10], ['SI', 'SIL', 5], ['CL', 'MCL', 10], ['NG', 'MNG', 10]]

describe('V4 · the planned stop, in ticks or points, for all 16 contracts', () => {
  it('tick size and tick value per contract match the exchange specification; point value = tick value ÷ tick', () => {
    expect(ROOTS).toHaveLength(16)
    expect(STOP_UNITS).toEqual(['points', 'ticks'])
    for (const r of ROOTS) {
      const s = contractSpec(r)
      expect(s.tick).toBe(TICK[r])
      expect(s.tickValueCents).toBe(Math.round(TICK_VALUE[r] * 100))
      expect(s.pointValue).toBeCloseTo(TICK_VALUE[r] / TICK[r], 9)
    }
  })
  it('the same stop typed in ticks or in points gives the same risk, in whole cents', () => {
    for (const r of ROOTS) {
      for (const n of [1, 3, 8, 16, 250]) {
        const t = riskForStop(r, String(n), '2', 'ticks')
        const p = riskForStop(r, String(+(n * TICK[r]).toFixed(6)), '2', 'points')
        expect(t).toEqual(p)
        expect(t).toMatchObject({ status: 'ok', stopTicks: n, contracts: 2 })
        expect(t.riskPerContractCents).toBe(Math.round(n * TICK_VALUE[r] * 100))
        expect(t.totalCents).toBe(Math.round(n * TICK_VALUE[r] * 200))
        expect(Number.isInteger(t.totalCents)).toBe(true)
      }
    }
  })
  it('gross stop risk, worked by hand: a 2–4-point ES/MES scalp stop is computed only when the trader types it', () => {
    expect(riskForStop('ES', '2', '1')).toMatchObject({ stopTicks: 8, riskPerContractCents: 10000, totalCents: 10000 }) // 8 × $12.50
    expect(riskForStop('ES', '16', '2', 'ticks')).toMatchObject({ stopPts: 4, riskPerContractCents: 20000, totalCents: 40000 })
    expect(riskForStop('MES', '3', '5')).toMatchObject({ stopTicks: 12, riskPerContractCents: 1500, totalCents: 7500 }) // 12 × $1.25 × 5
    expect(riskForStop('MNQ', '40', '3', 'ticks')).toMatchObject({ stopPts: 10, riskPerContractCents: 2000, totalCents: 6000 })
    expect(riskForStop('CL', '7', '1', 'ticks')).toMatchObject({ stopPts: 0.07, riskPerContractCents: 7000 }) // never 0.07000000000000001
    expect(riskForStop('SI', '3', '1', 'ticks')).toMatchObject({ stopPts: 0.015, riskPerContractCents: 7500 })
    // nothing is defaulted: no stop typed -> no figure, in either unit
    expect(riskForStop('ES', null, null)).toEqual({ status: 'empty' })
    expect(riskForStop('ES', '', '', 'ticks')).toEqual({ status: 'empty' })
    expect(riskForStop('ES', '', '2', 'ticks')).toMatchObject({ status: 'invalid', field: 'stop', error: 'Enter your planned stop distance in ticks.' })
  })
  it('standard vs micro: the same stop risks exactly the stated multiple — never another contract\'s value', () => {
    for (const [std, micro, x] of PAIRS) {
      const a = riskForStop(std, '10', '1', 'ticks'), b = riskForStop(micro, '10', '1', 'ticks')
      expect(a.riskPerContractCents).toBe(b.riskPerContractCents * x)
      expect(contractSpec(micro).pairRatio * x).toBeCloseTo(1, 12)
    }
  })
  it('invalid stop increments are refused with the reason, in both units', () => {
    for (const r of ROOTS) {
      // half a tick in points is off the grid
      const off = String(+(TICK[r] * 1.5).toFixed(6))
      expect(riskForStop(r, off, '1')).toMatchObject({ status: 'invalid', field: 'stop' })
      expect(riskForStop(r, off, '1').error).toMatch(new RegExp(`${r} moves in ticks of`))
    }
    for (const bad of ['2.5', '0', '-1', 'abc', '1e3', '1,000', ' ', '0x10']) {
      expect(riskForStop('ES', bad, '1', 'ticks').status).not.toBe('ok')
    }
    expect(riskForStop('ES', '2.5', '1', 'ticks').error).toMatch(/whole number of ticks.*one ES tick is 0\.25 points/)
    expect(riskForStop('ES', String(RISK_LIMITS.maxStopTicks + 1), '1', 'ticks')).toMatchObject({ status: 'invalid', field: 'stop' })
    expect(riskForStop('ES', String(RISK_LIMITS.maxStopTicks), '1', 'ticks')).toMatchObject({ status: 'ok' })
    expect(riskForStop('ES', '8', '0', 'ticks')).toMatchObject({ status: 'invalid', field: 'qty' })
    expect(riskForStop('ES', '8', '1', 'inches')).toMatchObject({ status: 'invalid', field: 'stop' })
  })
  it('switching the unit keeps the same stop; an unreadable stop is cleared, never re-read in the other unit (review L2)', () => {
    expect(convertStopText('ES', '2', 'points', 'ticks')).toBe('8')
    expect(convertStopText('ES', '8', 'ticks', 'points')).toBe('2')
    expect(convertStopText('ES', '2.75', 'points', 'ticks')).toBe('11')
    expect(convertStopText('CL', '7', 'ticks', 'points')).toBe('0.07')
    expect(convertStopText('NG', '25', 'ticks', 'points')).toBe('0.025')
    expect(convertStopText('ES', '1.1', 'points', 'ticks')).toBe('') // off the grid: cleared
    expect(convertStopText('ES', '2.5', 'ticks', 'points')).toBe('') // invalid in ticks never becomes 2.5 points
    expect(convertStopText('ES', '30000', 'points', 'ticks')).toBe('') // past the tick limit never becomes 30,000 ticks
    expect(convertStopText('ES', '1.', 'points', 'ticks')).toBe('') // mid-typing
    expect(convertStopText('ES', '', 'points', 'ticks')).toBe('')
    expect(convertStopText('ES', null, 'points', 'ticks')).toBe(null)
    expect(convertStopText('ES', '3', 'points', 'points')).toBe('3')
    for (const r of ROOTS) for (const n of ['1', '9', '137']) expect(convertStopText(r, convertStopText(r, n, 'ticks', 'points'), 'points', 'ticks')).toBe(n)
  })
})

describe('V4 · the optional risk budget (typed by the trader, never a balance)', () => {
  it('reads a dollar figure; refuses anything that is not one', () => {
    expect(readBudget('')).toEqual({ status: 'empty' })
    expect(readBudget(null)).toEqual({ status: 'empty' })
    expect(readBudget('150')).toEqual({ status: 'ok', budgetCents: 15000 })
    expect(readBudget('$1,250.50')).toEqual({ status: 'ok', budgetCents: 125050 })
    expect(readBudget(' 99.9 ')).toEqual({ status: 'ok', budgetCents: 9990 })
    for (const bad of ['0', '-5', '1.234', 'abc', '1,25', '$', '1e3', '$1,000,000.01']) expect(readBudget(bad).status).toBe('invalid')
    expect(readBudget('1000000')).toEqual({ status: 'ok', budgetCents: 100000000 })
  })
  it('compares only a whole planned risk with a valid budget: within, exactly at, over', () => {
    const r = riskForStop('ES', '4', '2') // $400
    expect(compareBudget(r, readBudget('500'))).toEqual({ within: true, budgetCents: 50000, totalCents: 40000, diffCents: 10000 })
    expect(compareBudget(r, readBudget('400'))).toEqual({ within: true, budgetCents: 40000, totalCents: 40000, diffCents: 0 })
    expect(compareBudget(r, readBudget('100'))).toEqual({ within: false, budgetCents: 10000, totalCents: 40000, diffCents: 30000 })
    expect(compareBudget(riskForStop('ES', '4', ''), readBudget('100'))).toBeNull() // no quantity, no total
    expect(compareBudget(riskForStop('ES', '1.1', '2'), readBudget('100'))).toBeNull()
    expect(compareBudget(r, readBudget('abc'))).toBeNull()
    expect(compareBudget(r, readBudget(''))).toBeNull()
  })
})

describe('V4 · the 1.25 × ATR stop is a volatility reference; the ES / MES engine is unchanged', () => {
  it('engine parity: the size suggestion is the frozen formula, exactly, across ATRs, balances and both contracts', () => {
    expect(config.sizing.k).toBe(1.25)
    expect(config.sizing.riskPct).toBe(0.01)
    for (const instrument of ['ES', 'MES']) {
      const ppt = instrument === 'ES' ? 50 : 5
      for (const atr of [0.25, 1, 2.4, 4, 8, 12, 17.3, 30]) {
        for (const balance of [2500, 25000, 49421, 50000, 150000]) {
          const z = suggestSize({ atrPoints: atr, balance, instrument })
          const stop = Math.round((1.25 * atr) / 0.25) * 0.25
          const raw = Math.floor((0.01 * balance) / (stop * ppt))
          const cap = config.sizing.maxContracts[instrument]
          expect(z).toMatchObject({ instrument, stopPts: stop, riskPerContract: stop * ppt, fixedRiskSlice: 0.01 * balance, contracts: Math.min(raw, cap), capped: raw > cap })
          expect(guardSizeSuggestion(z, instrument)).toBe(z) // passes through untouched
        }
      }
    }
  })
  it('the reference is compared with the planned stop for display only — it never becomes the planned stop', () => {
    const z = suggestSize({ atrPoints: 12, balance: 50000, instrument: 'ES' })
    expect(stopBasis(12, z)).toMatchObject({ stopPts: 15 })
    const planned = riskForStop('ES', '3', '1')
    expect(referenceVsPlanned(z.stopPts, planned)).toEqual({ same: false, refPts: 15, plannedPts: 3 })
    expect(referenceVsPlanned(15, riskForStop('ES', '60', '1', 'ticks'))).toEqual({ same: true, refPts: 15, plannedPts: 15 })
    expect(referenceVsPlanned(null, planned)).toBeNull()
    expect(referenceVsPlanned(15, riskForStop('ES', '', ''))).toBeNull()
    // the engine result is never altered by a planned stop
    expect(suggestSize({ atrPoints: 12, balance: 50000, instrument: 'ES' })).toEqual(z)
  })
  it('contracts the size suggestion does not cover still get NO size, whatever planned stop is typed', () => {
    for (const r of ROOTS.filter((x) => x !== 'ES' && x !== 'MES')) {
      expect(riskForStop(r, '8', '2', 'ticks').status).toBe('ok')
      expect(guardSizeSuggestion(suggestSize({ atrPoints: 12, balance: 50000, instrument: r }), r)).toMatchObject({ unsupported: true, contracts: 0, stopPts: null })
    }
  })
})

describe('V4 · this device: unit and budget kept per evaluation and trade date, rollback-safe', () => {
  const D = '2026-11-18'
  const forge = (body) => JSON.stringify({ ...body, check: sha256Hex(JSON.stringify(body)) })
  it('a record that uses neither new field is written byte-for-byte as V3.2 wrote it (an older build keeps reading it)', () => {
    const v32 = (() => { const b = { v: 1, tradeDate: D, root: 'MES', stop: '3', qty: '2' }; return JSON.stringify({ ...b, check: sha256Hex(JSON.stringify(b)) }) })()
    expect(riskRecord(D, { root: 'MES', stop: '3', qty: '2' })).toBe(v32)
    expect(riskRecord(D, { root: 'MES', stop: '3', qty: '2', unit: 'points', budget: '' })).toBe(v32)
  })
  it('ticks and a budget round-trip as v2; damaged or unknown values are dropped alone, never re-read in the wrong unit', () => {
    const raw = riskRecord(D, { root: 'MNQ', stop: '40', qty: '3', unit: 'ticks', budget: '150' })
    expect(JSON.parse(raw).v).toBe(2)
    expect(readRisk(raw, D)).toEqual({ root: 'MNQ', stop: '40', qty: '3', unit: 'ticks', budget: '150' })
    expect(readRisk(raw, '2026-11-19')).toBeNull() // the 18:00 ET roll
    expect(readRisk(raw.replace('"150"', '"999"'), D)).toBeNull() // tampered
    expect(readRisk(forge({ v: 2, tradeDate: D, root: 'ES', stop: '8', qty: '1', unit: 'inches', budget: null }), D)).toEqual({ root: 'ES', stop: null, qty: '1', unit: 'points', budget: null })
    expect(readRisk(forge({ v: 2, tradeDate: D, root: 'ES', stop: '8', qty: '1', unit: 'ticks', budget: 'x'.repeat(17) }), D)).toEqual({ root: 'ES', stop: '8', qty: '1', unit: 'ticks', budget: null })
    expect(readRisk(forge({ v: 2, tradeDate: D, root: 'ES', stop: '8', qty: '1', unit: 'ticks', budget: null, balance: '50000' }), D)).toBeNull() // extra key
    expect(readRisk(forge({ v: 1, tradeDate: D, root: 'ES', stop: '8', qty: '1', unit: 'ticks' }), D)).toBeNull() // v1 never carries v2 keys
    expect(readRisk(forge({ v: 3, tradeDate: D, root: 'ES', stop: '8', qty: '1' }), D)).toBeNull()
  })
  it('each evaluation has its own record key (switching never carries a budget or stop across)', () => {
    const u = 'u-' + 'a'.repeat(32), e1 = `${u}~e-${'b'.repeat(16)}`, e2 = `${u}~e-${'c'.repeat(16)}`
    expect(new Set([riskKey(u), riskKey(e1), riskKey(e2)]).size).toBe(3)
  })
})
