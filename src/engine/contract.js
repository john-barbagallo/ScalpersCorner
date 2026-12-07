// The output object shape — signal_definitions_v0.3.md §0.
// Pure factory; no React. The engine fills this and the UI renders it.
//
// Safety rule (§0): goNoGo computes from gates ALONE. Grade/score never touch it.

export function makeContract() {
  return {
    setupScore: 0,
    grade: 'none', // 'A+' | 'A' | 'B' | 'none'
    direction: 'none', // 'long' | 'short' | 'none'
    regime: 'unclear', // 'trend' | 'balance' | 'unclear'
    strategy: null, // which detector fired (name) or null = "no setup"
    biasTally: {
      long: 0,
      short: 0,
      verdict: 'stand-down', // 'long-only' | 'short-only' | 'both' | 'stand-down'
    },
    sizeSuggestion: {
      stopPts: 0,
      riskPerContract: 0,
      contracts: 0,
    },
    gates: {
      window: { pass: true, reason: '' },
      lossLimit: { pass: true, reason: '' },
      readiness: { pass: true, reason: '' },
      volatility: { pass: true, reason: '' },
    },
    goNoGo: 'NO-GO', // 'GO' | 'NO-GO' — from gates ONLY
    reasons: [],
  }
}

export default makeContract
