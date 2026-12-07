// V1.4 — the plain words for a CSV round trip's boundary status (review/executionSnapshot.js), shared by Insights'
// Execution panel and the Journal's CSV trade list. 'owner' = a 'check' trip whose flat check the owner answered.
// tag = the compact per-row label (V1.5); short = the label with its reason (counts, legend); long = the explanation.

import { ownerFlatId } from '../review/ownerFlat.js'

export const BOUNDARY_TEXT = Object.freeze({
  proven: { tag: 'proven', short: 'proven by your files', long: 'The imported files show the position flat before and after this trade.' },
  owner: { tag: 'flat confirmed by you', short: 'flat confirmed by you', long: 'On the first or last day of an export; you confirmed no position was open before or after it (owner-confirmed, not broker-verified).' },
  check: { tag: 'needs flat check', short: 'first/last day of file — needs flat check', long: 'On the first or last trading day of an export: a Performance CSV cannot show a position open before or still open after it. One flat check per account, contract and export proves it.' },
  edge: { tag: 'file edge', short: 'file edge — not proven', long: 'At an export edge the files cannot resolve (a position carried in or still open, or a missing export between its fills). Its gross counts; its grouping is not proven.' },
  provisional: { tag: 'order not proven', short: 'order not proven', long: 'Fills in the same second: their order is not proven. In the gross total, left out of win/loss and sequence figures.' },
  ineligible: { tag: 'ids unreadable', short: 'fill ids unreadable', long: 'Its fill ids are unreadable or shared with another trade, so it cannot be identified safely.' },
})

// t: a snapshot list item; ownerFlat: Set of ownerFlatId(tripKey, checkKey) the owner answered -> a BOUNDARY_TEXT key
export const boundaryOf = (t, ownerFlat) => (t.status === 'check' && ownerFlat && ownerFlat.has(ownerFlatId(t.tripKey, t.checkKey)) ? 'owner' : t.status)
