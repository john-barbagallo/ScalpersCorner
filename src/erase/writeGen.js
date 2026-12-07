// SERVER RESET — the reset GENERATION this tab writes under (docs/cockpit2/SERVER_RESET_ARCHITECTURE.md §7). PURE
// module state, no React, no network, no console.
//
// firestore.rules accepts a client create of journal / shadow / fills only when the record carries the CURRENT
// generation of users/{uid}/meta/reset (or no generation at all while no reset ever happened). The erase watch
// (guard.js) reads meta/reset when the tab starts and sets the generation here; the Firestore writers stamp it on
// every create. Unknown (null: meta not read yet / unreadable) -> nothing is stamped -> the write is accepted only if
// no reset ever happened (fail safe both ways).

let current = null

export const getWriteGen = () => current
export function setWriteGen(g) { current = Number.isSafeInteger(g) && g >= 0 ? g : null }
// data + { gen, genAt } when the generation is known; data unchanged otherwise. genAt must be the caller's
// serverTimestamp() sentinel: after a reset the rules require genAt == request.time on EVERY create AND update (ruling G
// — a merged record cannot inherit it, so an older build's edit of a post-reset record is refused). Pure: the sentinel
// is injected, so this module needs no Firebase import.
export const withGen = (data, stamp) => (current == null ? data : { ...data, gen: current, ...(stamp !== undefined ? { genAt: stamp } : {}) })
