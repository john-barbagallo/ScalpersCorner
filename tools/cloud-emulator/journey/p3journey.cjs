// CLOUD HISTORY P3 (integrated onto SC-R2) — the complete trading record through the app, on the LOCAL emulators (demo-ch),
// synthetic data only, isolated browser contexts, against the journey artifact. PC (1280): a synthetic trade plan, Discipline
// Guard rule version and daily note on the device; the consent plan names them with counts; sync on. PHONE (390, touch, own
// storage): uses the history two-way (it asks first) and receives them into its own stores; a note edited on the phone reaches
// the PC with no button pressed; the same note edited on both is a CHOICE (named, both shown) at 390 and 320 with no sideways
// scroll; "Keep this device's version" settles both. One fresh account and emulator: user-p3.json. Writes p3-run.json.
const { chromium } = require('playwright-core')
const path = require('path'), fs = require('fs'), crypto = require('crypto'), { pathToFileURL } = require('url')
const EXE = path.join(process.env.LOCALAPPDATA, 'ms-playwright', 'chromium-1248', 'chrome-win64', 'chrome.exe')
const REPO = process.env.REPO || path.resolve(__dirname, '..', '..', '..')
const user = JSON.parse(fs.readFileSync(path.join(__dirname, 'user-p3.json'), 'utf8'))
const URL = process.env.APP_URL, OUT = path.join(__dirname, 'p3-shots'); fs.mkdirSync(OUT, { recursive: true })
const FS = process.env.FS_HOST || '127.0.0.1:8287'
const DB = `http://${FS}/v1/projects/demo-ch/databases/(default)/documents`, ADMIN = { Authorization: 'Bearer owner' }
const results = [], BJ = 'browser-journeys', MO = 'mobile'
const check = (group, id, ok, detail = '') => { results.push({ group, id, ok: ok === true, detail: String(detail).slice(0, 200) }); console.log(ok === true ? 'PASS' : 'FAIL', group, id, String(detail).slice(0, 200)) }
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex'), served = new Set(), waits = [], errs = []
const watch = (p) => { p.on('pageerror', (e) => errs.push(e.message)); p.on('response', (x) => { if (x.request().resourceType() === 'document' && x.status() === 200) waits.push(x.body().then((b) => served.add(sha(b))).catch(() => served.add('unread'))) }) }
const shot = (p, n, el) => (el ? p.locator(el).screenshot({ path: path.join(OUT, n + '.png') }) : p.screenshot({ path: path.join(OUT, n + '.png') })).catch(() => {})
const mod = (rel) => import(pathToFileURL(path.join(REPO, rel)).href)
const waitFor = async (fn, ms = 60000, step = 1000) => { const t0 = Date.now(); for (;;) { const v = await Promise.resolve(fn()).catch(() => null); if (v) return v; if (Date.now() - t0 > ms) return v; await new Promise((r) => setTimeout(r, step)) } }
async function cloudKinds() {
  const hs = await (await fetch(`${DB}/users/${user.uid}/histories`, { headers: ADMIN })).json()
  const th = ((hs.documents || [])[0] || {}).name
  if (!th) return {}
  const rs = await (await fetch(`${DB}/${th.split('/documents/')[1]}/records?pageSize=300`, { headers: ADMIN })).json()
  const k = {}
  for (const d of rs.documents || []) { const kind = d.fields.kind.stringValue; if (kind.startsWith('x.') && !d.fields.deleted.booleanValue) k[kind] = (k[kind] || 0) + 1 }
  return k
}
async function signIn(p) {
  watch(p)
  await p.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await p.waitForSelector('input[type=email]', { timeout: 60000 }); await p.fill('input[type=email]', user.email); await p.fill('input[type=password]', user.password); await p.click('button[type=submit]')
  await p.waitForSelector('#view-tab-today', { timeout: 60000 })
  await p.waitForTimeout(1500)
  const skip = p.getByRole('button', { name: 'Skip for now' }); if (await skip.count()) await skip.first().click()
}
async function accounts(p) {
  if (await p.locator('[data-testid=ch-chip]').count()) await p.locator('[data-testid=ch-chip]').click()
  else { await p.getByRole('button', { name: /Account & tools/ }).first().click(); await p.locator('#app-menu .app__menu-item', { hasText: 'Accounts & backup' }).first().click() }
  await p.waitForSelector('[data-testid=cloud-history]', { state: 'visible', timeout: 30000 })
  await p.locator('[data-testid=cloud-history]').scrollIntoViewIfNeeded()
}
async function importCsv(p, file) {
  await p.evaluate(() => document.getElementById('view-tab-lab').click()); await p.waitForTimeout(500)
  const name = p.getByPlaceholder('e.g. TPT 50K eval'); if (await name.count() && await name.first().isVisible() && !(await name.first().inputValue())) await name.first().fill('Eval A')
  const mine = p.getByRole('checkbox', { name: /This CSV is from/ }); if (await mine.count() && await mine.first().isVisible() && !(await mine.first().isChecked())) await mine.first().check()
  await p.setInputFiles('input[aria-label="Performance CSV file"]', path.join(__dirname, file)); await p.waitForTimeout(2500)
}
// what another tab of this browser would do: write the stored record, then the 'storage' event the app listens to
const putStored = (p, key, value) => p.evaluate(([k, v]) => { localStorage.setItem(k, v); window.dispatchEvent(new StorageEvent('storage', { key: k, newValue: v, storageArea: localStorage })) }, [key, value])
const stored = (p, key) => p.evaluate((k) => localStorage.getItem(k), key)
async function syncNow(p) { await accounts(p); await p.click('[data-testid=ch-sync-now]'); await p.waitForTimeout(3000) }
const fits = (p, w) => p.evaluate((x) => document.documentElement.scrollWidth <= x + 1 && Math.round(visualViewport.width) === x, w)
const onScreen = (loc, w) => loc.evaluate((el, x) => { el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.left >= 0 && r.right <= x && r.height >= 24 && Boolean(t && (el === t || el.contains(t))) }, w)

async function journey(b) {
  const { labStorageScope, PRIMARY_HISTORY_ID } = await mod('src/review/storageScope.js')
  const { buildPlan } = await mod('src/execution/tradePlan.js'); const { plansKey, plansRecord, readPlans } = await mod('src/execution/planStore.js')
  const { guardKey, guardRecord, readGuard } = await mod('src/guard/guardStore.js'); const { PRESET_RULES } = await mod('src/guard/rules.js')
  const { dayNoteKey, dayNotesRecords, readDayNotes } = await mod('src/journal/dayNoteStore.js')
  const SC = labStorageScope(user.uid), H0 = PRIMARY_HISTORY_ID, NK = 'Eval A|2026-03-03' // the history's first trade date
  const noteText = async (p) => { const n = readDayNotes(await stored(p, dayNoteKey(SC)))[NK]; return n ? n.text : null }
  const putNote = (p, text, atMs) => putStored(p, dayNoteKey(SC), dayNotesRecords({ [NK]: { plan: 'yes', text, atMs } }).main)

  // ---- PC: the history, the device's own trading record, then sync on with consent ----
  const pcCtx = await b.newContext({ viewport: { width: 1280, height: 900 } }); const pc = await pcCtx.newPage()
  await signIn(pc)
  await importCsv(pc, 'mon.csv'); await pc.waitForTimeout(2000)
  const p1 = buildPlan({ root: 'ES', direction: 'long', qty: 1, stop: { mode: 'points', value: 2 }, entry: null, setup: 'Synthetic opening drive' }, { id: 'tp-00000000000000f1', method: 'pre-trade', source: 'review', now: 1795000000000, h: H0, e: null }).plan
  await putStored(pc, plansKey(SC), plansRecord([p1]))
  await putStored(pc, guardKey(SC), guardRecord({ versions: [{ id: 'gv-f00001', at: 1794000000000, h: H0, e: null, rules: JSON.parse(JSON.stringify(PRESET_RULES)), weakened: [] }], pauses: [] }))
  await putNote(pc, 'Synthetic: patient open.', 1795300000000)
  await pc.waitForTimeout(800)
  await accounts(pc)
  await pc.click('[data-testid=ch-prepare]'); await pc.waitForSelector('[data-testid=ch-plan]', { timeout: 30000 })
  const extrasLine = (await pc.locator('[data-testid=ch-plan-extras]').innerText().catch(() => '')).replace(/\s+/g, ' ')
  check(BJ, 'p3-consent-plan-names-the-trading-record-with-counts', /1 trade plan/.test(extrasLine) && /1 Discipline Guard rule version/.test(extrasLine) && /1 daily note/.test(extrasLine), extrasLine)
  const consent = (await pc.locator('.ch-consent').first().innerText()).replace(/\s+/g, ' ')
  check(BJ, 'p3-consent-wording-covers-the-trading-record', /trade plans, Discipline Guard rules, adopted findings, daily notes and discipline records, readiness observations and limit history/.test(consent), consent.slice(0, 160))
  check(BJ, 'p3-consent-required-before-turning-sync-on', await pc.locator('[data-testid=ch-run]').isDisabled())
  await shot(pc, 'pc-1-consent', '[data-testid=ch-plan]')
  await pc.click('[data-testid=ch-consent]'); await pc.click('[data-testid=ch-run]')
  await pc.waitForSelector('[data-testid=ch-sync-status]', { timeout: 90000 })
  const sent = await waitFor(async () => { const k = await cloudKinds(); return k['x.plan'] === 1 && k['x.gv'] === 1 && k['x.note'] === 1 && k }, 60000, 2000)
  check(BJ, 'p3-plan-rule-version-and-note-are-in-the-cloud-history', Boolean(sent), JSON.stringify(await cloudKinds()))

  // ---- PHONE: uses it two-way (asked first) and receives the trading record ----
  const phCtx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36' })
  const ph = await phCtx.newPage()
  await signIn(ph); await accounts(ph)
  await ph.click('[data-testid=ch-list]'); await ph.waitForSelector('[data-testid=ch-use-here]', { timeout: 30000 })
  await ph.click('[data-testid=ch-use-here]')
  check(BJ, 'p3-use-on-this-device-asks-first', await ph.locator('[data-testid=ch-use-confirm]').isDisabled())
  await ph.click('[data-testid=ch-use-consent]'); await ph.click('[data-testid=ch-use-confirm]')
  const got = await waitFor(async () => (await noteText(ph)) === 'Synthetic: patient open.' && readPlans(await stored(ph, plansKey(SC))).plans.length === 1, 60000, 2000)
  check(BJ, 'p3-phone-receives-the-plan-and-the-note-into-its-own-stores', Boolean(got), String(await noteText(ph)))
  const phPlan = readPlans(await stored(ph, plansKey(SC))).plans[0]
  check(BJ, 'p3-phone-plan-is-the-same-plan-for-its-own-current-history', Boolean(phPlan) && phPlan.id === p1.id && phPlan.h === H0 && phPlan.baseline.riskCents === p1.baseline.riskCents, phPlan ? `${phPlan.id} h=${phPlan.h} risk=${phPlan.baseline.riskCents}` : 'none')
  check(BJ, 'p3-phone-rule-version-arrived', readGuard(await stored(ph, guardKey(SC))).versions.length === 1)

  // ---- an edit on the phone reaches the PC with no button pressed ----
  await putNote(ph, 'Synthetic: phone edit.', 1795400000000)
  const pcGot = await waitFor(async () => (await noteText(pc)) === 'Synthetic: phone edit.', 60000, 2000)
  check(BJ, 'p3-pc-receives-the-phone-s-note-edit-no-button-pressed', Boolean(pcGot), String(await noteText(pc)))

  // ---- the same note edited on both: a choice, never an overwrite ----
  await putNote(pc, 'Synthetic: PC words.', 1795500000000); await putNote(ph, 'Synthetic: phone words.', 1795500000001)
  await pc.waitForTimeout(800); await syncNow(pc); await syncNow(ph)
  const conflict = await waitFor(async () => (await ph.locator('[data-testid=ch-sync-conflicts]').count()) > 0, 30000, 2000)
  const ctext = conflict ? (await ph.locator('[data-testid=ch-sync-conflicts]').innerText()).replace(/\s+/g, ' ') : ''
  check(BJ, 'p3-conflict-is-named-and-shows-both-versions', /Daily note — Eval A, 2026-03-03/.test(ctext) && /phone words/.test(ctext) && /PC words/.test(ctext), ctext.slice(0, 200))
  check(BJ, 'p3-phone-keeps-its-own-words-until-the-owner-chooses', (await noteText(ph)) === 'Synthetic: phone words.')
  const names = await ph.locator('[data-testid=ch-sync-conflicts] button').evaluateAll((bs) => bs.map((x) => x.textContent.trim()))
  check(BJ, 'p3-choice-buttons-have-plain-names', names.includes('Keep this device’s version') && names.includes('Keep the other device’s version'), names.join(' | '))
  await shot(ph, 'phone-1-conflict-390', '[data-testid=cloud-history]')
  check(MO, '390px-p3-conflict-no-page-scroll', await fits(ph, 390))
  check(MO, '390px-p3-conflict-choices-on-screen', await onScreen(ph.locator('[data-testid=ch-keep-mine]').first(), 390) && await onScreen(ph.locator('[data-testid=ch-keep-theirs]').first(), 390))
  await ph.setViewportSize({ width: 320, height: 760 }); await ph.waitForTimeout(500)
  check(MO, '320px-p3-conflict-no-page-scroll', await fits(ph, 320))
  check(MO, '320px-p3-conflict-choices-on-screen', await onScreen(ph.locator('[data-testid=ch-keep-mine]').first(), 320) && await onScreen(ph.locator('[data-testid=ch-keep-theirs]').first(), 320))
  await shot(ph, 'phone-2-conflict-320', '[data-testid=cloud-history]')
  await ph.locator('[data-testid=ch-keep-mine]').first().tap()
  await ph.waitForTimeout(3000); await syncNow(pc)
  const settled = await waitFor(async () => (await noteText(pc)) === 'Synthetic: phone words.', 40000, 2000)
  check(BJ, 'p3-after-keep-this-device-s-the-pc-has-the-phone-s-words', Boolean(settled), String(await noteText(pc)))
  check(BJ, 'p3-phone-status-back-to-synced', Boolean(await waitFor(async () => /Synced/.test(await ph.locator('[data-testid=ch-sync-status]').innerText()), 30000)))
  await pcCtx.close(); await phCtx.close()
}

;(async () => {
  const b = await chromium.launch({ executablePath: EXE })
  // a part that stops leaves its later checks unaccounted for: the receipt fails
  try { await journey(b) } catch (e) { console.log(`journey stopped: ${e.message.split('\n')[0]}`) }
  check(BJ, 'p3-no-uncaught-page-error', errs.length === 0, errs.join(' | '))
  await b.close(); await Promise.all(waits)
  fs.writeFileSync(path.join(__dirname, 'p3-run.json'), JSON.stringify({ script: 'tools/cloud-emulator/journey/p3journey.cjs', scriptSha256: sha(fs.readFileSync(__filename)), servedIndex: [...served], checks: results }, null, 2))
  console.log(`${results.filter((r) => r.ok).length}/${results.length} PASS`)
})()
