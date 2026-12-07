// V2.3 MULTI-PLATFORM IMPORT — source-scoped record identity. PURE.
//
// The store keys every matched lot by its two fill ids (lotKey = "<buy>|<sell>", lotUid = "<account>::<lotKey>"), and the
// reconstruction rebuilds fills by id. Tradovate's fill ids are bare digits and stay EXACTLY as they are (no migration,
// identical archives and checksums). Any other platform's ids are the platform's OWN execution ids, NAMESPACED:
//
//   ninjatrader:<ID>     NinjaTrader's execution ID column, verbatim
//
// So a NinjaTrader execution can never collide with a Tradovate fill (or another platform's) in the store, in the
// reconstruction or in another history's look-up, and nothing implies a broker id where the source gave none: a report
// that has no execution ids (NinjaTrader Trades, TopstepX Trades) produces no fill ids at all and cannot be saved.

export const SOURCE_PLATFORMS = Object.freeze(['ninjatrader'])
// what a platform's own id may look like before it is namespaced (no separators the keys use: "|", "::", spaces)
export const NATIVE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/

export function sourceFillId(platform, nativeId) {
  if (!SOURCE_PLATFORMS.includes(platform)) throw new Error(`no fill-id namespace for platform "${platform}"`)
  const id = String(nativeId ?? '')
  if (!NATIVE_ID_RE.test(id)) throw new Error(`execution id "${id.slice(0, 40)}" cannot be used as an identity`)
  return `${platform}:${id}`
}

// the platform a stored fill id came from: bare digits = Tradovate (every history saved before V2.3)
export function platformOfFillId(id) {
  const s = String(id ?? '')
  if (/^\d+$/.test(s)) return 'tradovate'
  const i = s.indexOf(':')
  const p = i > 0 ? s.slice(0, i) : ''
  return SOURCE_PLATFORMS.includes(p) && NATIVE_ID_RE.test(s.slice(i + 1)) ? p : null
}

// a round trip's key: account | contract | first fill id | last fill id (review/reconstruct.js). The ONE rule for every reader
// of saved decisions (review/package.js, review/archive.js). Both ids come from the same platform, in the two forms above;
// an account label cannot contain '|' (the import refuses it). The longest key the import can produce is 80 + contract +
// 2 x (12 + 64) characters.
export const MAX_TRIP_KEY = 300
const ID = '[A-Za-z0-9][A-Za-z0-9_.-]{0,63}' // NATIVE_ID_RE's form
const ID_PAIRS = [String.raw`\d+\|\d+`, ...SOURCE_PLATFORMS.map((p) => String.raw`${p}:${ID}\|${p}:${ID}`)].join('|')
const TRIP_KEY_RE = new RegExp(String.raw`^[^|]+\|[A-Z0-9]+\|(?:${ID_PAIRS})$`)
export const isTripKey = (k) => typeof k === 'string' && k.length <= MAX_TRIP_KEY && TRIP_KEY_RE.test(k)

// a lot's platform (lots from before V2.3 have no `platform` field: they are Tradovate's)
export const platformOfLot = (lot) => (lot && lot.platform) || 'tradovate'

export const PLATFORM_LABEL = Object.freeze({ tradovate: 'Tradovate', ninjatrader: 'NinjaTrader' })
