// In-memory journal store — brief §2 ("log trade" action writing to in-memory
// state). NO database. The data starts accumulating now so T4 analytics has a
// trail later, but T1 neither persists nor acts on it.
//
// Pure factory over a plain array — the React layer holds the instance in state.

import { makeTradeDoc } from './schema.js'

export function createJournal(initial = []) {
  let entries = [...initial]
  return {
    // Snapshot inputs + grade + goNoGo into a §7-shaped record.
    log({ ts, inputsSnapshot, result }) {
      const doc = makeTradeDoc({ ts, inputsSnapshot, result })
      entries = [doc, ...entries]
      return doc
    },
    all() {
      return [...entries]
    },
    count() {
      return entries.length
    },
    clear() {
      entries = []
    },
  }
}

export default createJournal
