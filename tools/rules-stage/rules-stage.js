// RULES STAGE TOOL (docs/cockpit2/V2_2_MEMBERS.md, AUTH_ONBOARDING.md §12). Checks the admission logic of firestore.rules
// through src/auth/inviteRules.js: owner() a console UID, openSignup() false (closed), the reviewed admission bodies, the
// membership collections closed, no invite list. V2.2: invitees are managed in the app (Member Management), not here.
//   node tools/rules-stage/rules-stage.js check [--stage 0|1|2]   exit 0 = the rules are well-formed (and at that stage;
//                                                                 0 and 1 both mean closed)
//   node tools/rules-stage/rules-stage.js list                    the stage
//   add / remove                                                  RETIRED (exit 1, with a pointer to Member Management)
// It never deploys.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkStage, readStage, stageOf, stageLabel, RETIRED_COMMAND } from '../../src/auth/inviteRules.js'

const RULES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'firestore.rules')
const [cmd, arg, val] = process.argv.slice(2)
const text = fs.readFileSync(RULES, 'utf8')
const fail = (m) => { console.error('FAIL  ' + m); process.exit(1) }

if (cmd === 'check') {
  const expected = arg === '--stage' ? Number(val) : null
  if (expected != null && ![0, 1, 2].includes(expected)) fail('--stage must be 0, 1 or 2')
  const r = checkStage(text, expected)
  for (const p of r.problems) console.error('FAIL  ' + p)
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  firestore.rules ${r.stage == null ? '(unreadable)' : stageLabel(r.stage)}${expected != null ? ` (gate expects stage ${expected})` : ''}`)
  process.exit(r.ok ? 0 : 1)
} else if (cmd === 'list') {
  const s = readStage(text)
  if (!s.ok) fail(s.error)
  console.log(`${stageLabel(stageOf(s))} · openSignup ${s.openSignup} · members are data (Member Management), not rules text`)
} else if (cmd === 'add' || cmd === 'remove') {
  fail(`${cmd} is ${RETIRED_COMMAND}`)
} else {
  fail('usage: rules-stage.js check [--stage 0|1|2] | list')
}
