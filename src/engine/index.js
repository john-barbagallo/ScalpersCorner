// Engine barrel — the pure, React-free public surface. Post-teardown: the strategy layer
// (regime/bias/detectors/scoring) is deleted; the engine is gates + sizing + the reads it feeds.
export { default as config } from './config.js'
export { makeContract } from './contract.js'
export { evaluateGates, windowGate, lossLimitGate, readinessGate, volatilityGate } from './gates.js'
export { suggestSize } from './sizing.js'
export { evaluate } from './evaluate.js'
