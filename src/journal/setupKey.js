// SC-035 (SC-R3): ONE fold for a setup name wherever figures are grouped by it — trimmed, inner whitespace collapsed to one
// space, letter case ignored. ORB, orb and " Orb " are one setup; callers show the first spelling seen. Blank -> ''. PURE.
export const setupFoldKey = (v) => (v == null ? '' : String(v)).trim().replace(/\s+/g, ' ').toLowerCase()
