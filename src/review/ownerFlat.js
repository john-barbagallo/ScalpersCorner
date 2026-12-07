// V1.4 — one owner flat-check answer for one round trip: the CHECK KEY it was given for (account label, contract, covered
// period, file fingerprints; review/journalCandidates.js) + the trip. A trip whose check key changed (another import) is
// never read as answered. A fixed-length digest: a long period (many overlapping exports) or a many-leg trip can never
// make the id too long for the shell -> Lab bridge, so the shell and the Lab always read the same answers.
// PURE; its own module so the app shell does not load the Lab engines for it.
import { sha256Hex } from './sha256.js'

export const ownerFlatId = (tripKey, checkKey) => (tripKey && checkKey ? 'of-' + sha256Hex(`${checkKey}#${tripKey}`) : null)
