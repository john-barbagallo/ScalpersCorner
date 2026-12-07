// Trade-doc shape — signal_definitions_v0.3.md §7. STUB ONLY.
// T1 captures the shape and writes to in-memory state. NO database wiring
// (Firestore is T1.5 — out of scope, brief §2). Pure, no React.

import { journalRecordFields } from './provenance.js'

// The §7 document shape. `outcome` is filled in later (post-trade).
// schemaVersion 2 = POST strategy-teardown (Batch 1). Records written before the teardown lack this field
// (or carry v1) and were snapshotted while the strategy fields still populated + sizing read 0/0/0 — Batch 2
// analytics use this to distinguish pre/post-teardown records. See CC_BRIEF_Batch1_Commit1_ADDENDUM §D.
export const JOURNAL_SCHEMA_VERSION = 2

export function makeTradeDoc({ ts, inputsSnapshot, result }) {
  const doc = {
    schemaVersion: JOURNAL_SCHEMA_VERSION,
    ts, // ISO timestamp
    inputsSnapshot: inputsSnapshot ?? {}, // the raw ctx reads at log time
    regime: result?.regime ?? '',
    biasVerdict: result?.biasTally?.verdict ?? '',
    setupScore: result?.setupScore ?? 0,
    grade: result?.grade ?? '',
    direction: result?.direction ?? '',
    strategy: result?.strategy ?? null,
    sizeSuggestion: {
      stopPts: result?.sizeSuggestion?.stopPts ?? 0,
      contracts: result?.sizeSuggestion?.contracts ?? 0,
    },
    gatesState: result?.gates ?? {},
    goNoGo: result?.goNoGo ?? '',
    // Filled in later — not available at setup time. Honest defaults.
    outcome: {
      resultR: 0,
      pnl: 0,
      ruleAdherence: true,
      notes: '',
      tags: [],
      rSource: null, // 'manual' | 'inferred' — set when the outcome is recorded (null = not yet / legacy)
    },
  }
  // provenance-aware snapshot (v2): the Session Check is the verdict; the engine's output is diagnostic only
  if (inputsSnapshot && inputsSnapshot.provenanceVersion >= 2) Object.assign(doc, journalRecordFields(inputsSnapshot, result))
  return doc
}

export default makeTradeDoc
