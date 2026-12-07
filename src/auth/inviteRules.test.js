import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { readStage, checkStage, stageOf, redact, UID_RE, PINNED_BODIES, RETIRED_COMMAND } from './inviteRules.js'

const SHIPPED = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8')
const A = 'AAAAbbbbCCCCddddEEEEffffGGGG' // synthetic 28-character UID
// community edition: the shipped owner() is a placeholder; the structural checks below run on the rules as a self-hoster
// configures them (docs/INSTALL.md), i.e. with a real-shaped UID in place of the placeholder
const RULES = SHIPPED.replace("function owner() { return 'REPLACE_WITH_OWNER_UID'; }", `function owner() { return '${A}'; }`)
const swap = (from, to) => { expect(RULES.includes(from)).toBe(true); return RULES.replace(from, to) }

describe('the shipped owner placeholder (community edition)', () => {
  it('ships REPLACE_WITH_OWNER_UID, which matches no account, and the stage check refuses it until a real UID is set', () => {
    expect(readStage(SHIPPED).owner).toBe('REPLACE_WITH_OWNER_UID')
    expect(RULES).not.toBe(SHIPPED)
    expect(checkStage(SHIPPED, 1)).toMatchObject({ ok: false, problems: ['owner() is not a 28-character UID'] })
  })
})

describe('the admission logic of the shipped firestore.rules (V2.2 membership model)', () => {
  it('is closed: open sign-up off, owner a console UID, no invite list; stage 0 and 1 both pass, 2 does not', () => {
    const s = readStage(RULES)
    expect(s.ok).toBe(true)
    expect(s.openSignup).toBe(false)
    expect(UID_RE.test(s.owner)).toBe(true)
    expect(stageOf(s)).toBe(1)
    expect(checkStage(RULES, 0)).toEqual({ ok: true, stage: 1, problems: [] })
    expect(checkStage(RULES, 1)).toEqual({ ok: true, stage: 1, problems: [] })
    expect(checkStage(RULES, null)).toEqual({ ok: true, stage: 1, problems: [] })
    expect(checkStage(RULES, 2).ok).toBe(false)
  })
  it('pins admitted() to owner OR (verified AND (openSignup OR an ACTIVE member record))', () => {
    expect(PINNED_BODIES.admitted).toMatch(/activeMember\(\)/)
    expect(PINNED_BODIES.activeMember).toMatch(/status == 'active'/)
    expect(RULES).not.toMatch(/function invited\(/)
  })
  it('the add / remove commands are retired with a pointer to Member Management', () => {
    expect(RETIRED_COMMAND).toMatch(/Member Management/)
  })
})

describe('checking hand-edited rules', () => {
  it('open sign-up fails unless the gate expects stage 2', () => {
    const open = swap('function openSignup() { return false; }', 'function openSignup() { return true; }')
    expect(stageOf(readStage(open))).toBe(2)
    expect(checkStage(open, 1).ok).toBe(false)
    expect(checkStage(open, 0).ok).toBe(false)
    expect(checkStage(open, 2).ok).toBe(true)
  })
  it('a second openSignup() definition or a missing line is refused, not guessed', () => {
    expect(checkStage(RULES + '\n    function openSignup() { return false; }\n', 0).ok).toBe(false)
    expect(checkStage(RULES.replace('function openSignup() { return false; }', ''), 0).ok).toBe(false)
  })
  it('logs never carry a whole UID or address', () => {
    expect(redact(A)).toBe('AAAA…(28)')
    expect(redact('someone@example.com')).not.toMatch(/example/)
  })
})

describe('security review MEDIUM-1 (kept) + V2.2: shapes that must never PASS', () => {
  it('a loosened admitted() fails', () => {
    expect(checkStage(swap('|| (verifiedEmail() && (openSignup() || activeMember()));', '|| (verifiedEmail() && (openSignup() || activeMember())) || true;'), 0).ok).toBe(false)
    // any verified account (the membership record no longer consulted)
    expect(checkStage(swap('|| (verifiedEmail() && (openSignup() || activeMember()));', '|| verifiedEmail();'), 0).ok).toBe(false)
    // an active member without a verified address
    expect(checkStage(swap('|| (verifiedEmail() && (openSignup() || activeMember()));', '|| activeMember();'), 0).ok).toBe(false)
  })
  it('a loosened activeMember() fails: any record, any status, or another account\'s record', () => {
    expect(checkStage(swap(".data.status == 'active';", ".data.status != 'revoked';"), 0).ok).toBe(false)
    expect(checkStage(swap(".data.status == 'active';", ".data.status in ['active', 'invited'];"), 0).ok).toBe(false)
    expect(checkStage(swap(`      return exists(/databases/$(database)/documents/members/$(request.auth.uid))
        && get(`, `      return exists(/databases/$(database)/documents/members/$(request.auth.uid))
        || get(`), 0).ok).toBe(false)
  })
  it('the retired invited() list cannot come back, even unused or as a second admission path', () => {
    expect(checkStage(swap('    function admitted() {', `    function invited() { return ['${A}']; }\n    function admitted() {`), 0).ok).toBe(false)
    expect(checkStage(swap('    function admitted() {', `    function invited(){return [];}\n    function admitted() {`), 0).ok).toBe(false)
  })
  it('a commented look-alike never stands in for the real definition', () => {
    const r = swap('    function openSignup() { return false; }', '    // function openSignup() { return false; }\n    function openSignup() { return true; }')
    expect(checkStage(r, 0).ok).toBe(false)
    const r2 = swap(".data.status == 'active';", ".data.status != 'x'; /* == 'active'; */")
    expect(checkStage(r2, 0).ok).toBe(false)
  })
  it('a compact second definition of an admission function fails', () => {
    expect(checkStage(swap('    function admitted() {', '    function activeMember(){return true;}\n    function admitted() {'), 0).ok).toBe(false)
  })
  it('a changed verifiedEmail() or isMember() fails', () => {
    expect(checkStage(swap("== 'password';", "!= 'anonymous';"), 0).ok).toBe(false)
    expect(checkStage(swap('request.auth.uid == userId && admitted();', 'request.auth.uid == userId;'), 0).ok).toBe(false)
  })
  it('a members record readable by anyone signed in, or writable by its owner, fails', () => {
    expect(checkStage(swap('allow read: if request.auth != null && request.auth.uid == memberId;', 'allow read: if request.auth != null;'), 0).ok).toBe(false)
    expect(checkStage(swap('allow read: if request.auth != null && request.auth.uid == memberId;\n      allow write: if false;', 'allow read: if request.auth != null && request.auth.uid == memberId;\n      allow write: if request.auth.uid == memberId;'), 0).ok).toBe(false)
  })
  it('invites, adminAudit and rateLimits opened in any way fail; so does a second match naming them', () => {
    for (const p of ['invites/{inviteId}', 'adminAudit/{entryId}', 'rateLimits/{key}']) {
      const re = new RegExp(`(match /${p.replace(/[{}]/g, '\\$&')} \\{\\s*)allow read, write: if false;`)
      expect(re.test(RULES)).toBe(true)
      expect(checkStage(RULES.replace(re, '$1allow read: if request.auth != null; allow write: if false;'), 0).ok).toBe(false)
    }
    expect(checkStage(swap('    // Deny everything else.', '    match /invites/{a}/{b=**} { allow read: if true; }\n    // Deny everything else.'), 0).ok).toBe(false)
    expect(checkStage(swap('    // Deny everything else.', '    match /members/{m}/private/{p} { allow read: if true; }\n    // Deny everything else.'), 0).ok).toBe(false)
  })
  it('a wildcard collection match, or a loosened final deny, fails', () => {
    expect(checkStage(swap('    // Deny everything else.', '    match /{coll}/{id} { allow read: if request.auth != null; }\n    // Deny everything else.'), 0).ok).toBe(false)
    expect(checkStage(RULES.replace(/(match \/\{document=\*\*\} \{\s*)allow read, write: if false;/, '$1allow read: if request.auth != null;'), 0).ok).toBe(false)
  })
  it('the members match must be present (removed -> fail)', () => {
    const r = RULES.replace(/ {4}match \/members\/\{memberId\} \{[\s\S]*?\n {4}\}\n/, '')
    expect(r).not.toBe(RULES)
    expect(checkStage(r, 0).ok).toBe(false)
  })
})
