// RISK & SIZE FOR THE CURATED FUTURES (Session Check V3.2, owner / PM direction 2026-11-17). PURE — no React, no network,
// no storage (the storage is injected), no engine change.
//
// What it does: Risk & size understands every contract of the instrument registry (src/instruments/registry.js — the one
// authoritative list: tick, point value, tick value). For ANY of them it can show the contract's economics and the DOLLAR
// RISK of a stop the trader states, for a quantity the trader states:
//     stop ticks        = stop points / tick                       (must sit on the contract's tick grid)
//     risk per contract = stop ticks × tick value                  (whole cents: registry tickValueCents)
//     total risk        = risk per contract × contracts
//
// What it never does:
//   * it never suggests a contract count for a root the engine does not size. The SIZE SUGGESTION (engine/sizing.js:
//     1.25 × ATR stop, 1% of the balance) is defined for ES and MES only (engine config.sizing — frozen). Its ATR, ATR
//     baseline and stop policy are ES / MES readings; applying them to NQ, gold or crude would manufacture a size from
//     another market's volatility. Every other root says so (unsupportedSize), and the engine's fallback (an unknown
//     instrument is sized as MES) can never reach the screen or the Journal (guardSizeSuggestion);
//   * it never reads a balance, a drawdown or margin — the dollar risk is NOT compared with any account figure, because a
//     nominal evaluation balance is not money available to risk;
//   * the trader's stop and quantity are typed, labelled as theirs, and never fed to the engine or any check.
//
// Setup-based Risk & size V4 (owner / PM direction 2026-11-18): the trader's PLANNED STOP is the trade plan — typed in
// ticks or points, never defaulted, never derived from the ATR. The engine's 1.25 × ATR stop is kept, unchanged, as a
// labelled VOLATILITY REFERENCE (it is what the optional ES / MES size suggestion assumes). An optional risk BUDGET the
// trader types (dollars for this trade) can be compared with the planned risk; it is never read from a balance.

import { INSTRUMENTS, ROOTS, isSupportedRoot, sizingSupported, pointValueText } from '../instruments/registry.js'
import { readDecimal, decimalProblem } from './decimalInput.js'
import { sha256Hex } from '../review/sha256.js'
import { isScope, isWorkspaceScope } from '../review/storageScope.js'

export const RISK_LIMITS = Object.freeze({ maxContracts: 500, maxStopTicks: 100000, maxBudgetCents: 100000000 })
export const STOP_UNITS = Object.freeze(['points', 'ticks'])
const isUnit = (u) => STOP_UNITS.includes(u)

const usd = (cents) => (cents == null ? '—' : '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
export const fmtUsdCents = usd
const tickText = (t) => String(t)
export const pointsWord = (t) => (Number(t) === 1 ? 'point' : 'points')

// The contract's economics, as the registry states them. null for an unknown root (never guessed).
export function contractSpec(root) {
  if (!isSupportedRoot(root)) return null
  const s = INSTRUMENTS[root]
  const pair = ROOTS.find((r) => r !== root && INSTRUMENTS[r].family === s.family) || null
  return {
    root, name: s.name, size: s.size, family: s.family, familyName: s.familyName, exchange: s.exchange,
    tick: s.tick, tickText: tickText(s.tick), tickValueCents: s.tickValueCents, tickValueText: usd(s.tickValueCents),
    pointValue: s.pointValue, pointValueText: pointValueText(root),
    sizingSupported: sizingSupported(root),
    // the other size of the same market: one standard moves pointValue / pair's pointValue times the dollars of one micro
    pair, pairRatio: pair ? s.pointValue / INSTRUMENTS[pair].pointValue : null,
  }
}

// The contract list for a picker: grouped by market, standard before micro (registry order). ES / MES first.
export function contractGroups() {
  const groups = []
  for (const r of ROOTS) {
    const s = INSTRUMENTS[r]
    let g = groups.find((x) => x.family === s.family)
    if (!g) groups.push((g = { family: s.family, label: s.familyName, roots: [] }))
    g.roots.push({ value: r, label: `${r} · ${s.size === 'micro' ? 'micro' : 'standard'} · ${pointValueText(r)} per point` })
  }
  return groups
}

const NUM = /^\d{0,7}(\.\d{1,6})?$/
// one reading of typed numbers (decimalInput.js): "0,25" is 0.25, "1,000" is refused as ambiguous; a trailing "." while typing waits
// stopText: the planned stop distance as typed, in POINTS (default) or TICKS (unit); qtyText: contracts as typed.
// -> { status: 'empty' } | { status: 'invalid', field: 'stop'|'qty', error } | { status: 'ok', stopPts, stopTicks, riskPerContractCents, contracts, totalCents }
export function riskForStop(root, stopText, qtyText, unit = 'points') {
  const spec = contractSpec(root)
  if (!spec) return { status: 'invalid', field: 'root', error: 'Choose one of the supported contracts.' }
  if (!isUnit(unit)) return { status: 'invalid', field: 'stop', error: 'Choose ticks or points for the stop.' }
  let st = stopText == null ? '' : String(stopText).trim()
  const qt = qtyText == null ? '' : String(qtyText).trim()
  if (st === '' && qt === '') return { status: 'empty' }
  if (st === '') return { status: 'invalid', field: 'stop', error: `Enter your planned stop distance in ${unit}.` }
  if (unit === 'ticks') {
    if (!/^\d{1,6}$/.test(st)) return { status: 'invalid', field: 'stop', error: `Type the stop as a whole number of ticks, e.g. 8 (one ${root} tick is ${spec.tickText} ${pointsWord(spec.tick)}).` }
    const n = Number(st)
    if (n < 1 || n > RISK_LIMITS.maxStopTicks) return { status: 'invalid', field: 'stop', error: `A stop of 1 to ${RISK_LIMITS.maxStopTicks.toLocaleString('en-US')} ticks.` }
    return withQty(spec, n, qt)
  }
  if (/^\d+\.$/.test(st)) return { status: 'typing', field: 'stop' }
  const d = readDecimal(st)
  if (d.status === 'ambiguous' || d.status === 'grouped') return { status: 'invalid', field: 'stop', error: decimalProblem(st) }
  if (d.status === 'ok' && st.includes(',')) st = String(d.value)
  if (!NUM.test(st) || st === '') return { status: 'invalid', field: 'stop', error: `Type the stop as a number of points, e.g. ${spec.tickText} or ${+(spec.tick * 10).toFixed(6)}.` }
  if (!(Number(st) > 0)) return { status: 'invalid', field: 'stop', error: `A stop distance above 0, in points (one tick is ${spec.tickText}).` }
  const stopPts = Number(st)
  const ticksRaw = stopPts / spec.tick
  const stopTicks = Math.round(ticksRaw)
  if (Math.abs(ticksRaw - stopTicks) > 1e-6) return { status: 'invalid', field: 'stop', error: `${root} moves in ticks of ${spec.tickText} points — ${st} is not a whole number of ticks.` }
  if (stopTicks < 1 || stopTicks > RISK_LIMITS.maxStopTicks) return { status: 'invalid', field: 'stop', error: `A stop of 1 to ${RISK_LIMITS.maxStopTicks.toLocaleString('en-US')} ticks.` }
  return withQty(spec, stopTicks, qt, stopPts)
}

// whole ticks -> points on the contract's grid, without binary noise (0.1 × 3 = 0.30000000000000004)
const ticksToPts = (spec, n) => Number((n * spec.tick).toFixed(6))

function withQty(spec, stopTicks, qt, stopPts = ticksToPts(spec, stopTicks)) {
  const riskPerContractCents = stopTicks * spec.tickValueCents
  if (qt === '') return { status: 'ok', stopPts, stopTicks, riskPerContractCents, contracts: null, totalCents: null }
  if (!/^\d{1,3}$/.test(qt) || Number(qt) < 1 || Number(qt) > RISK_LIMITS.maxContracts) return { status: 'invalid', field: 'qty', error: `A whole number of contracts, 1 to ${RISK_LIMITS.maxContracts}.` }
  const contracts = Number(qt)
  return { status: 'ok', stopPts, stopTicks, riskPerContractCents, contracts, totalCents: riskPerContractCents * contracts }
}

// Switching the stop's unit keeps the SAME stop: a readable stop is rewritten in the other unit. A stop that does not read
// in the unit it was typed in (mid-typing, off the tick grid, past the limit) is CLEARED — never re-read in the other unit,
// where it could silently become a valid but different stop (review L2). Never invents a value.
export function convertStopText(root, stopText, from, to) {
  if (from === to || !isUnit(from) || !isUnit(to)) return stopText
  const spec = contractSpec(root)
  if (stopText == null || String(stopText).trim() === '') return stopText
  const r = riskForStop(root, stopText, '', from)
  if (!spec || r.status !== 'ok') return ''
  return to === 'ticks' ? String(r.stopTicks) : String(ticksToPts(spec, r.stopTicks))
}

// The trader's OWN risk budget for this trade, in dollars, typed. Optional. Never read from, or compared with, a balance,
// a drawdown or margin — an evaluation's nominal balance is not money available to risk.
// -> { status: 'empty' } | { status: 'invalid', error } | { status: 'ok', budgetCents }
const MONEY = /^\$?\s*(\d{1,3}(,\d{3})+|\d{1,9})(\.\d{1,2})?$/
export function readBudget(text) {
  const b = text == null ? '' : String(text).trim()
  if (b === '') return { status: 'empty' }
  if (!MONEY.test(b)) return { status: 'invalid', error: 'Type a dollar amount, e.g. 150 or $150.00.' }
  const cents = Math.round(Number(b.replace(/[$,\s]/g, '')) * 100)
  if (!(cents > 0) || cents > RISK_LIMITS.maxBudgetCents) return { status: 'invalid', error: `A budget above $0, up to ${usd(RISK_LIMITS.maxBudgetCents)}.` }
  return { status: 'ok', budgetCents: cents }
}

// Planned risk against the trader's budget: only once both are whole figures (a total needs the number of contracts).
// -> null | { within, budgetCents, totalCents, diffCents }   (diffCents: spare when within, excess when over)
export function compareBudget(risk, budget) {
  if (!risk || risk.status !== 'ok' || risk.totalCents == null || !budget || budget.status !== 'ok') return null
  const within = risk.totalCents <= budget.budgetCents
  return { within, budgetCents: budget.budgetCents, totalCents: risk.totalCents, diffCents: Math.abs(budget.budgetCents - risk.totalCents) }
}

// The volatility reference (the engine's 1.25 × ATR stop, ES / MES) against the trader's planned stop, in points. Display
// only: says when the optional size suggestion assumes a different stop from the one the trader plans.
// -> null | { same, refPts, plannedPts }
export function referenceVsPlanned(refStopPts, risk) {
  const ref = Number(refStopPts)
  if (!risk || risk.status !== 'ok' || !Number.isFinite(ref) || ref <= 0) return null
  return { same: Math.abs(ref - risk.stopPts) < 1e-9, refPts: ref, plannedPts: risk.stopPts }
}

// The engine's size, made safe for the screen and the Journal: a root the engine does not size gets NO size (never the
// engine's MES fallback). ES / MES pass through unchanged (identity — the existing calculation, exactly).
export function guardSizeSuggestion(size, root) {
  if (sizingSupported(root)) return size
  return { instrument: root, stopPts: null, riskPerContract: null, fixedRiskSlice: null, contracts: 0, capped: false, maxContracts: null, unsupported: true, label: size && size.label ? size.label : 'suggestion — confirm before entry' }
}

export const unsupportedSizeText = (root) =>
  `No size suggestion for ${root}. The size suggestion's stop (1.25 × your ATR) and its ATR reading are defined for ES and MES only — ` +
  `${root} has its own volatility, and this app has no ${root} ATR or stop policy, so it does not invent a size. Use the dollar risk below with your own stop.`

// ---- this device: the contract, stop and quantity for ONE trade date (memory survives a reload; the 18:00 ET roll ends it)
// A separate record from the Session Check entries (session/entryStore.js validates a fixed key list — adding keys there
// would make an older build discard the whole record after a rollback). Never sent anywhere, never a check input.
export const RISK_STORE_VERSION = 2
// V4: unit + budget are new keys. A record that uses neither is still written as v1 — exactly what an older build reads —
// so a rollback keeps the contract, stop and quantity; a v2 record is ignored by an older build (it starts from defaults).
const V1_KEYS = ['v', 'tradeDate', 'root', 'stop', 'qty']
const V2_KEYS = [...V1_KEYS, 'unit', 'budget']
// scope: the open evaluation's device scope (workspace/localScope.js evalScope) when there is one, else the sign-in's — so a
// contract chosen for one evaluation never appears in another's Risk & size
export const riskKey = (scope) => (isScope(scope) || isWorkspaceScope(scope) ? `tc-sc-risk-${scope}` : null)
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const okText = (v) => v === null || (typeof v === 'string' && v.length <= 16)

export function riskRecord(tradeDate, { root, stop = null, qty = null, unit = 'points', budget = null }) {
  const base = { tradeDate, root, stop: stop === '' ? null : stop, qty: qty === '' ? null : qty }
  const b = budget === '' ? null : budget
  const u = isUnit(unit) ? unit : 'points'
  const body = u === 'points' && b == null ? { v: 1, ...base } : { v: 2, ...base, unit: u, budget: b }
  return JSON.stringify({ ...body, check: sha256Hex(JSON.stringify(body)) })
}

// raw stored text -> { root, stop, qty, unit, budget } for tradeDate | null (missing, damaged, another trade date or an unknown root)
export function readRisk(raw, tradeDate) {
  if (typeof raw !== 'string' || !DAY_RE.test(String(tradeDate || ''))) return null
  let rec
  try { rec = JSON.parse(raw) } catch { return null }
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return null
  const { check, ...body } = rec
  if (typeof check !== 'string' || sha256Hex(JSON.stringify(body)) !== check) return null
  if (![1, 2].includes(body.v) || body.tradeDate !== tradeDate || !isSupportedRoot(body.root)) return null
  if (Object.keys(body).some((k) => !(body.v === 1 ? V1_KEYS : V2_KEYS).includes(k))) return null
  // an unreadable stop / quantity / budget is dropped on its own — the contract choice is kept (never a silent switch
  // back to MES); an unknown unit reads as points with the stop dropped (never a stop read in the wrong unit)
  const unitOk = body.v === 1 || isUnit(body.unit)
  return {
    root: body.root, stop: unitOk && okText(body.stop) ? body.stop : null, qty: okText(body.qty) ? body.qty : null,
    unit: unitOk && body.v === 2 ? body.unit : 'points', budget: body.v === 2 && okText(body.budget) ? body.budget : null,
  }
}
