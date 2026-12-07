// The ADMISSION LOGIC of firestore.rules (docs/cockpit2/V2_2_MEMBERS.md, AUTH_ONBOARDING.md §5): read it and check it. PURE
// (text in, result out) so the release tool (tools/rules-stage/rules-stage.js) and the tests share one implementation.
//
// V2.2: there is no invite LIST in the rules any more. An invitee is admitted by DATA — members/{uid}.status == 'active',
// written only by the members Function (Admin SDK) — plus a verified address. The rules text therefore only has to keep
// its reviewed shape: owner() a console UID, openSignup() false (closed: stage 0/1), the admission functions exactly the
// reviewed bodies, the members record readable only by its own account, and invites / adminAudit / rateLimits closed.
// Invitees are managed in the app (Member Management), never by editing the rules.

// A UID the Firebase console generates: 28 letters and digits.
export const UID_RE = /^[A-Za-z0-9]{28}$/
export const OPEN_RE = /^(\s*)function openSignup\(\) \{ return (true|false); \}$/m
export const OWNER_RE = /^\s*function owner\(\) \{ return '([^']*)'; \}$/m

// V2.1 security review MEDIUM-1, kept: the check (1) reads the rules with comments removed, so a look-alike line inside a
// comment is never the one read; (2) requires exactly ONE definition of each admission function; (3) pins the bodies of
// the functions that decide admission to the reviewed text (whitespace-insensitive); (4) V2.2: the retired invited() list
// must not come back, and the membership collections must keep their reviewed (closed) rules. Any other shape fails closed.
export const ADMISSION_FUNCTIONS = Object.freeze(['owner', 'openSignup', 'verifiedEmail', 'activeMember', 'admitted', 'isMember'])
export const RETIRED_FUNCTIONS = Object.freeze(['invited'])
export const PINNED_BODIES = Object.freeze({
  verifiedEmail: "return request.auth.token.get('email_verified', false) == true && request.auth.token.get('firebase', {}).get('sign_in_provider', '') == 'password';",
  activeMember: "return exists(/databases/$(database)/documents/members/$(request.auth.uid)) && get(/databases/$(database)/documents/members/$(request.auth.uid)).data.status == 'active';",
  admitted: 'return request.auth.uid == owner() || (verifiedEmail() && (openSignup() || activeMember()));',
  isMember: 'return request.auth != null && request.auth.uid == userId && admitted();',
})
// the membership match blocks: exactly one each, with exactly this body
export const PINNED_MATCHES = Object.freeze({
  '/members/{memberId}': 'allow read: if request.auth != null && request.auth.uid == memberId; allow write: if false;',
  '/invites/{inviteId}': 'allow read, write: if false;',
  '/adminAudit/{entryId}': 'allow read, write: if false;',
  '/rateLimits/{key}': 'allow read, write: if false;',
  '/{document=**}': 'allow read, write: if false;', // the final deny-everything-else
})
// the collections only the members Function may touch: no other match may name them
export const SERVER_COLLECTIONS = Object.freeze(['members', 'invites', 'adminAudit', 'rateLimits'])

export const RETIRED_COMMAND = 'retired in V2.2: the rules no longer hold an invite list. Invite, suspend and revoke members in the app (Member Management, owner only); see docs/ARCHITECTURE.md (Access model)'

// comments out (line and block), string literals kept intact (a '//' inside quotes is not a comment)
export function stripComments(text) {
  let out = '', i = 0, q = null
  while (i < text.length) {
    const c = text[i], n = text[i + 1]
    if (q) { out += c; if (c === '\\') { out += n || ''; i += 2; continue } if (c === q) q = null; i++; continue }
    if (c === "'" || c === '"') { q = c; out += c; i++; continue }
    if (c === '/' && n === '/') { while (i < text.length && text[i] !== '\n') i++; continue }
    if (c === '/' && n === '*') { const e = text.indexOf('*/', i + 2); const chunk = e < 0 ? text.slice(i) : text.slice(i, e + 2); out += chunk.replace(/[^\n]/g, ' '); i = e < 0 ? text.length : e + 2; continue }
    out += c; i++
  }
  return out
}
const norm = (x) => x.replace(/\s+/g, ' ').trim()
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
// the text between the balanced braces that follow index `from` (the first '{' at or after it), or null
function bracedFrom(code, from) {
  const open = code.indexOf('{', from)
  if (open < 0) return null
  let depth = 1, i = open + 1
  while (i < code.length && depth) { if (code[i] === '{') depth++; else if (code[i] === '}') depth--; i++ }
  return depth ? null : code.slice(open + 1, i - 1)
}
function bodyOf(code, name) {
  const m = new RegExp(`\\bfunction\\s+${name}\\s*\\([^)]*\\)\\s*\\{`).exec(code)
  return m ? bracedFrom(code, m.index + m[0].length - 1) : null
}

// -> [problem strings] about the structure of the admission logic and the membership collections
export function structureProblems(rulesText) {
  const code = stripComments(rulesText)
  const problems = []
  for (const f of ADMISSION_FUNCTIONS) {
    const n = (code.match(new RegExp(`\\bfunction\\s+${f}\\s*\\(`, 'g')) || []).length
    if (n !== 1) problems.push(`${f}() is defined ${n} times (exactly one expected)`)
  }
  for (const f of RETIRED_FUNCTIONS) {
    if (new RegExp(`\\b${f}\\s*\\(`).test(code)) problems.push(`${f}() is retired (V2.2): membership is data written by the members Function, never a list in the rules`)
  }
  for (const [f, want] of Object.entries(PINNED_BODIES)) {
    const b = bodyOf(code, f)
    if (b == null || norm(b) !== norm(want)) problems.push(`${f}() is not the reviewed admission logic: re-review the rules before any deploy`)
  }
  for (const [p, want] of Object.entries(PINNED_MATCHES)) {
    const re = new RegExp(`\\bmatch\\s+${esc(p)}\\s*\\{`, 'g')
    const hits = [...code.matchAll(re)]
    if (hits.length !== 1) { problems.push(`match ${p} is present ${hits.length} times (exactly one expected)`); continue }
    const b = bracedFrom(code, hits[0].index + hits[0][0].length - 1)
    if (b == null || norm(b) !== norm(want)) problems.push(`match ${p} is not the reviewed membership rule: re-review the rules before any deploy`)
  }
  // no other match may open a server-only collection (a wildcard sibling or a nested path)
  for (const c of SERVER_COLLECTIONS) {
    const all = (code.match(new RegExp(`\\bmatch\\s+/${c}\\b`, 'g')) || []).length
    if (all !== 1) problems.push(`more than one match names /${c} (only the reviewed one may)`)
  }
  // a top-level wildcard collection match (other than the final deny) could open the server-only collections
  const wild = (code.match(/\bmatch\s+\/\{/g) || []).length
  if (wild !== 1) problems.push('a match with a wildcard first segment other than the final /{document=**} deny is present')
  return problems
}

// -> { ok: true, owner, openSignup, problems: [] } | { ok: false, error }
export function readStage(rulesText) {
  if (typeof rulesText !== 'string') return { ok: false, error: 'no rules text' }
  const code = stripComments(rulesText) // what the rules engine reads: a commented look-alike line is never the one read
  const ow = OWNER_RE.exec(code); const op = OPEN_RE.exec(code)
  if (!ow) return { ok: false, error: 'owner() line not found in its expected form' }
  if (!op) return { ok: false, error: 'openSignup() line not found in its expected form' }
  if ((code.match(new RegExp(OPEN_RE.source, 'gm')) || []).length !== 1 || (code.match(new RegExp(OWNER_RE.source, 'gm')) || []).length !== 1) return { ok: false, error: 'owner() or openSignup() is defined more than once' }
  return { ok: true, owner: ow[1], openSignup: op[2] === 'true', problems: [] }
}

// the stage these rules are at: 1 = closed (owner + active members; the V2.1 stages 0 and 1 are the same rules now), 2 = open
export const stageOf = (s) => (s.openSignup ? 2 : 1)
export const stageLabel = (stage) => (stage === 2 ? 'open sign-up (stage 2)' : 'closed: owner + active members (stage 0/1)')

// Check rules against the stage the release gate expects (0 and 1 both mean closed). -> { ok, stage, problems }
export function checkStage(rulesText, expected) {
  const s = readStage(rulesText)
  if (!s.ok) return { ok: false, stage: null, problems: [s.error] }
  const problems = [...structureProblems(rulesText)]
  const stage = stageOf(s)
  if (!UID_RE.test(s.owner)) problems.push('owner() is not a 28-character UID')
  const want = expected == null ? null : expected === 2 ? 2 : 1
  if (want != null && stage !== want) problems.push(`the rules are ${stageLabel(stage)}, the gate expects ${stageLabel(want)}`)
  if (s.openSignup && expected !== 2) problems.push('openSignup() is true: anyone with a verified address would be admitted')
  return { ok: problems.length === 0, stage, problems }
}

// Never print a whole UID or address in a log: first 4 characters and the length.
export const redact = (v) => (typeof v === 'string' ? `${v.slice(0, 4)}…(${v.length})` : '?')
