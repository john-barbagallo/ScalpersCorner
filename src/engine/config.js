// =============================================================================
// FROZEN for the first 100 trades. Do NOT edit during a run.
// Changing these mid-sample = fitting to noise. Deliberate, gated changes only.
// =============================================================================
//
// Every tunable number in the engine lives HERE, in one place (brief §5).
// No UI control may change anything in this file — the engine is frozen by design.
//
// Source of truth: signal_definitions_v0.4.md §4/§5/§6/§8, strategy_checklists_v0.1.md.
// (v0.4 supersedes v0.3 and folds in the mappings this engine had to define.)
// Three values remain tagged `CONFIRM vs v3 manual` — one-line swaps pending the
// manual: VIX cutoffs, readiness floor numbers, sizing k.

export const config = {
  // --- §4 Score rollup -------------------------------------------------------
  scoring: {
    base: 50, // setupScore = base + confluence*weight + bonuses - penalties
    confluenceWeight: 8, // per confluence factor (§3: 6 possible factors)
    cvdConfirmBonus: 8, // +8 when CVD slope confirms direction
    cvdDivergencePenalty: 8, // -8 when CVD diverges against direction
    atrNormalBonus: 4, // +4 when ATR state is NORMAL
    gatekeeperCap: 69, // direction-vs-bias conflict caps setupScore <= this
  },

  // Grade bands (§4): 90+ A+ · 80-89 A · 70-79 B · <70 none
  gradeBands: {
    aPlus: 90,
    a: 80,
    b: 70,
  },

  // --- §5 Position sizing -----------------------------------------------------
  sizing: {
    k: 1.25, // stopPts = round(k * ATRpoints). CONFIRM k vs manual's ~1x (v0.3 §5).
    riskPct: 0.01, // fixedRiskSlice = riskPct * manualBalance (1%)
    tickSize: 0.25, // ES/MES tick; stopPts rounded to nearest tick (see note below)
    // Dollar value per 1.00 point of index move, by instrument (§5).
    pointValue: {
      MES: 5, // Micro E-mini S&P
      ES: 50, // E-mini S&P
    },
    defaultInstrument: 'MES',
    // A.5 SANITY CEILING (added deliberately — a documented one-time exception to the freeze, the owner-approved).
    // The 1% formula is inversely proportional to ATR with no ceiling: as ATR -> 0 the suggested size grows
    // without bound. This hard cap clamps that pathological edge; it is NOT a change to how normal sizes
    // compute (a suggestion below the cap is untouched). PER-INSTRUMENT: a flat cap would permit ~10x the
    // dollar risk the instant MES -> ES (ES point value is 10x MES), exactly when a new ES trader is most
    // exposed. So ES is the notional equivalent of MES 20 (20 / 10 = 2). CONFIRM the values with the owner.
    maxContracts: { MES: 20, ES: 2 },
    // NOTE: spec says stop is "snapped to nearest structure". Structure data does
    // not exist in T1 (manual), so we round to the nearest tick only. True
    // structure-snapping is a manual adjustment by the trader. See T1_OPEN_ITEMS.
  },

  // --- §1 CVD parameters [LOCKED] --------------------------------------------
  cvd: {
    lookbackBars: 15, // L = 15 bars (5m)
    swingFilterPct: 0.25, // divergence fires only if disagreement > ~25% of recent CVD swing
    // (Used by the T2 auto-detector. In T1 the trader inputs confirm/divergence directly.)
  },

  // --- §1.4 ATR state buckets [LOCKED] ---------------------------------------
  // Multiples of the 20-session rolling baseline of 5m ATR(14).
  atrBuckets: {
    lowBelow: 0.7, // LOW   < 0.7x
    normalUpTo: 1.3, // NORMAL 0.7-1.3x
    highUpTo: 2.0, // HIGH   1.3-2.0x
    // EXTREME > 2.0x  -> fails the volatility gate
  },

  // --- §6 Gates (HARD, outside the grade) ------------------------------------
  gates: {
    // window: session window policy SW-3 (owner ruling, the owner, 2026-10-21 — docs/cockpit2/SESSION_WINDOW_POLICY.md).
    // ONE continuous window in America/New_York (DST via etParts): open is INCLUSIVE (10:00:00 ET is in), close is
    // EXCLUSIVE (15:00:00 ET is out; 14:59:59 is in). GO only on a regular full trading day of the market calendar
    // (session/marketCalendar.js); weekends, holidays, early-close sessions and dates the calendar does not cover are
    // NO-GO all day. No Evening window, no midday exclusion. Owner-selected — NOT a statistically validated edge.
    // Supersedes SW-1 (signal_definitions_v0.4 §6, June) and SW-2 (A/B/C, July — kept below as timeOfDayBuckets).
    window: {
      policy: 'SW-3',
      open: 10 * 60, // 10:00 ET, inclusive
      close: 15 * 60, // 15:00 ET, exclusive
    },

    // lossLimit: dayLosses < maxLosses AND tradeCount < maxTrades.
    lossLimit: {
      maxLosses: 2, // dayLosses must be < 2
      maxTrades: 3, // tradeCount must be < 3
    },

    // readiness: WORST-OF (any factor below floor = FAIL), never an average.
    // CONFIRMED structure (v0.4 §6): Focus/Sleep are higher-is-better (floor),
    // Stress is lower-is-better (ceiling). This fixes the v0.3 wording bug where
    // the literal "any factor <= 4" failed on LOW (good) Stress.
    // The NUMBERS below are still placeholders pending the v3 manual.
    readiness: {
      factorFloor: 4, // Focus <= 4 OR Sleep <= 4 -> FAIL   // CONFIRM vs v3 manual
      stressCeiling: 7, // Stress >= 7 -> FAIL                // CONFIRM vs v3 manual
    },

    // volatility: ATR != EXTREME AND VIX != extreme bucket.
    // v0.3 defines 3 VIX buckets (LOW/NORMAL/HIGH) and no separate "extreme"
    // cutoff, so the top bucket (HIGH) is treated as the failing one. CONFIRM.
    volatility: {
      vixFailBucket: 'HIGH', // VIX in this bucket fails the gate // CONFIRM
      // ATR EXTREME always fails (hard-coded check against atrBuckets).
    },
  },

  // --- §8 VIX bucket cutoffs --------------------------------------------------
  // CONFIRM vs v3 manual — default: <15 LOW / 15-22 NORMAL / >22 HIGH.
  vixCutoffs: {
    lowBelow: 15, // LOW    < 15        // CONFIRM vs v3 manual
    normalUpTo: 22, // NORMAL 15 - 22    // CONFIRM vs v3 manual
    // HIGH > 22
  },

  // --- Strategy 4 (Failed Auction) bias policy -------------------------------
  // DECIDED (2026-06-25): policy 'A' — locked in v0.4 §4.
  // Failed Auction is counter-trend by design, so it routinely conflicts with the
  // bias verdict. Policy 'A' = exempt #4 from the bias gatekeeper, but cap it at
  // grade A (never A+): a gated reversal should never be a max-size trade.
  // (Alternative 'B' = keep the gatekeeper — implemented but NOT selected.)
  strategy4BiasPolicy: 'A',
  strategy4MaxScore: 89, // policy 'A' cap: never A+ (89 = top of band A)

  // --- Time-of-day buckets (analytics only — NOT a gate) ----------------------
  // The SW-2 session windows (A/B/C, e8ceb10 2026-07-28 until SW-3 on 2026-10-21), bounds and labels UNCHANGED.
  // Retired as a gate; kept as the Journal / Trade Review Lab / Performance Analytics time-of-day buckets so
  // historical analysis is not rewritten (inclusive of both minutes, by clock time only).
  timeOfDayBuckets: {
    policy: 'SW-2',
    windows: [
      { key: 'A', label: 'Morning', open: 10 * 60 + 0, close: 11 * 60 + 30 }, // 10:00 - 11:30
      { key: 'B', label: 'Afternoon', open: 14 * 60 + 0, close: 16 * 60 + 0 }, // 2:00 - 4:00pm
      { key: 'C', label: 'Evening', open: 18 * 60 + 0, close: 20 * 60 + 0, optIn: true }, // 6:00 - 8:00pm (was opt-in)
    ],
  },
}

export default config
