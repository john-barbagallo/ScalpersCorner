// FRESH CLOUD START — one synthetic end-to-end journey on the LOCAL emulators (demo-ch, synthetic owner, synthetic CSVs),
// release code (main 444d765 app code). PC: an existing evaluation with a history, Journal entries and Guard rules ->
// Start fresh (workspace mode) -> checks -> a post-start CSV -> Cloud copy (consent) -> read back -> repeats. PHONE: open
// read-only. Old history never uploaded. Admin REST reads of the emulator verify what is stored.
const { chromium } = require('playwright-core')
const path = require('path'), fs = require('fs'), crypto = require('crypto')
const EXE = path.join(process.env.LOCALAPPDATA, 'ms-playwright', 'chromium-1248', 'chrome-win64', 'chrome.exe')
const user = JSON.parse(fs.readFileSync(path.join(__dirname, 'user.json'), 'utf8'))
const OUT = path.join(__dirname, 'fresh-shots'); fs.mkdirSync(OUT, { recursive: true })
const URL = 'http://localhost:5390/'
const DB = `http://127.0.0.1:8287/v1/projects/demo-ch/databases/(default)/documents`
const ADMIN = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r\n?/g, '\n')).digest('hex')
const results = []
const log = (...a) => console.log('[fresh]', ...a)
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail }); log(ok ? 'PASS' : 'FAIL', name, detail) }
const shot = (p, n) => p.screenshot({ path: path.join(OUT, n + '.png') }).catch(() => {})

// ---- emulator reads (admin) ----
async function getDoc(rel) { const r = await fetch(`${DB}/${rel}`, { headers: ADMIN }); return r.ok ? r.json() : null }
async function list(rel) { const r = await fetch(`${DB}/${rel}?pageSize=300`, { headers: ADMIN }); const j = await r.json(); return j.documents || [] }
async function group(c) { const r = await fetch(`${DB}:runQuery`, { method: 'POST', headers: ADMIN, body: JSON.stringify({ structuredQuery: { from: [{ collectionId: c, allDescendants: true }] } }) }); return (await r.json()).filter((x) => x.document).map((x) => x.document) }
const str = (d, f) => d && d.fields && d.fields[f] ? (d.fields[f].stringValue ?? d.fields[f].integerValue ?? null) : null
async function registry() {
  const d = await getDoc(`users/${user.uid}/workspace/evaluations`)
  if (!d) return null
  const evaluations = {}
  for (const [id, v] of Object.entries((d.fields.evaluations && d.fields.evaluations.mapValue.fields) || {})) evaluations[id] = Object.fromEntries(Object.entries(v.mapValue.fields).map(([k, x]) => [k, x.stringValue ?? null]))
  return { doc: d, json: { evaluations }, activeId: str(d, 'activeId') }
}
async function journalByEval() {
  const out = {}
  for (const d of await list(`users/${user.uid}/journal`)) { const e = str(d, 'evalId') || '(none)'; out[e] = (out[e] || 0) + 1 }
  return out
}

// ---- UI helpers ----
async function signIn(p) {
  await p.goto(URL, { waitUntil: 'networkidle', timeout: 120000 })
  await p.fill('input[type=email]', user.email); await p.fill('input[type=password]', user.password); await p.click('button[type=submit]')
  await p.waitForSelector('text=Today', { timeout: 120000 })
  const skip = p.getByRole('button', { name: 'Skip for now' }); if (await skip.count()) await skip.first().click()
}
async function openAccounts(p) {
  await p.getByRole('button', { name: /Account & tools/ }).first().click()
  await p.locator('#app-menu .app__menu-item', { hasText: 'Accounts & backup' }).first().click()
  await p.waitForTimeout(800)
}
async function openLab(p) { await p.getByRole('tab', { name: /Trade Review Lab/ }).first().click(); await p.waitForTimeout(800) }
async function importCsv(p, file, account) {
  await openLab(p)
  const name = p.getByPlaceholder('e.g. TPT 50K eval')
  if (await name.count() && await name.first().isVisible()) { await name.first().fill(''); await name.first().fill(account) }
  const mine = p.getByRole('checkbox', { name: /This CSV is from/ })
  if (await mine.count() && await mine.first().isVisible() && !(await mine.first().isChecked())) await mine.first().check()
  await p.setInputFiles('input[aria-label="Performance CSV file"]', path.join(__dirname, file))
  await p.waitForTimeout(3000)
  return (await p.innerText('body')).replace(/\s+/g, ' ')
}
async function journalSync(p) {
  await p.getByRole('tab', { name: /^Journal/ }).first().click(); await p.waitForTimeout(600)
  const t = p.getByRole('tab', { name: /Journal sync/ }); if (await t.count()) await t.first().click()
  await p.waitForTimeout(1200)
}
async function cloudCopy(p) {
  await openAccounts(p)
  await p.locator('[data-testid=cloud-history]').scrollIntoViewIfNeeded()
  await p.click('[data-testid=ch-prepare]')
  await p.waitForFunction(() => document.querySelector('[data-testid=ch-plan]') || document.querySelector('[data-testid=ch-out]'), null, { timeout: 30000 })
  const plan = await p.locator('[data-testid=ch-plan]').innerText().catch(() => '')
  if (!plan) return { plan: '', out: await p.locator('[data-testid=ch-out]').innerText().catch(() => '') }
  const disabledBefore = await p.locator('[data-testid=ch-run]').isDisabled()
  await p.click('[data-testid=ch-consent]'); await p.click('[data-testid=ch-run]')
  await p.waitForFunction(() => /verified|already matches|NOT identical|stopped|could not/.test((document.querySelector('[data-testid=ch-out]') || {}).textContent || ''), null, { timeout: 60000 })
  return { plan: plan.replace(/\s+/g, ' '), disabledBefore, out: (await p.locator('[data-testid=ch-out]').innerText()).replace(/\s+/g, ' ') }
}

;(async () => {
  const b = await chromium.launch({ executablePath: EXE })
  try {
    const pc = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage()
    pc.on('pageerror', (e) => log('PC PAGEERROR', e.message))
    await signIn(pc)

    // ---- 1 an existing evaluation with history, Journal entries and Guard rules ----
    const t1 = await importCsv(pc, 'mon.csv', 'Eval A')
    check('setup: old history imported (mon.csv)', !/Nothing was imported/.test(t1))
    await pc.waitForTimeout(3000)
    await openAccounts(pc)
    const setupBtn = pc.getByRole('button', { name: /Set up evaluation workspaces/ })
    await setupBtn.waitFor({ timeout: 20000 })
    for (let i = 0; i < 20 && await setupBtn.isDisabled(); i++) await pc.waitForTimeout(500)
    await setupBtn.click()
    await pc.waitForSelector('[data-testid=ws-setup]')
    const nameIn = pc.locator('[data-testid=ws-setup] input'); if (await nameIn.count()) await nameIn.first().fill('Old Eval')
    const typeSel = pc.locator('[data-testid=ws-setup] select'); if (await typeSel.count()) { const v = await typeSel.first().locator('option').nth(1).getAttribute('value'); await typeSel.first().selectOption(v) }
    await pc.waitForSelector('[data-testid=ws-preview]', { timeout: 20000 })
    await pc.getByRole('button', { name: /Set up — nothing is deleted/ }).click()
    await pc.waitForTimeout(4000)
    const reg0 = await registry()
    const oldEval = reg0 && reg0.activeId
    check('setup: workspace mode, one current evaluation', Boolean(oldEval), String(oldEval))
    // Journal entries in the old evaluation, through the app's own Journal sync
    await journalSync(pc)
    const addBtn = pc.getByRole('button', { name: /^Add \d+ trades? to Journal/ })
    if (await addBtn.count() && await addBtn.first().isEnabled()) { await addBtn.first().click(); await pc.getByRole('button', { name: /^Write \d+ trades?/ }).first().click(); await pc.waitForTimeout(4000) }
    const j0 = await journalByEval()
    check('setup: Journal entries exist in the old evaluation', (j0[oldEval] || 0) > 0, JSON.stringify(j0))
    await shot(pc, '1-old-journal')
    // Discipline Guard rules for the old history (Session Check › Discipline › Optional · discipline guard rules)
    await pc.getByRole('tab', { name: /Session Check/ }).first().click(); await pc.waitForTimeout(600)
    const step4 = pc.locator('button', { hasText: 'Step 4' }); if (await step4.count()) await step4.first().click()
    await pc.waitForTimeout(600)
    await pc.locator('#gd-summary').click(); await pc.waitForSelector('[data-testid=gd-preset]')
    await pc.click('[data-testid=gd-preset]'); await pc.click('[data-testid=gd-save]'); await pc.waitForTimeout(800)
    const gd0 = await pc.locator('[data-testid=gd-current]').innerText()
    check('setup: Guard rules in force for the old history', /In force since/.test(gd0), gd0)
    const guardVersions = async () => pc.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.startsWith('tc-guard-')); return k ? JSON.parse(localStorage.getItem(k)).versions.length : 0 })
    const gv0 = await guardVersions()

    // ---- 2 Start fresh in workspace mode ----
    await openAccounts(pc)
    await pc.getByRole('button', { name: /^Start fresh account$/ }).first().click()
    const form = pc.locator('form.ah-fresh')
    await form.getByPlaceholder('e.g. TPT 50K Eval #3').fill('Cloud start')
    await form.locator('button[type=submit]').click()
    await pc.waitForTimeout(5000)
    await shot(pc, '2-after-start-fresh')

    // ---- 3 previous evaluation + local history archived and preserved ----
    const reg1 = await registry()
    const newEval = reg1 && reg1.activeId
    const evs = reg1 && reg1.json ? reg1.json.evaluations : null
    check('3: a NEW current evaluation', newEval && newEval !== oldEval, `${oldEval} -> ${newEval}`)
    check('3: the old evaluation is archived, still listed', evs[oldEval] && evs[oldEval].status === 'archived' && evs[newEval] && evs[newEval].status === 'active', JSON.stringify({ old: evs[oldEval] && evs[oldEval].status, new: evs[newEval] && evs[newEval].status }))
    const accText = (await pc.locator('body').innerText()).replace(/\s+/g, ' ')
    check('3: the old local history is listed as archived', /Archived/.test(accText) && /Old Eval/.test(accText))
    const j1 = await journalByEval()
    check('3: old Journal entries preserved (unchanged count)', (j1[oldEval] || 0) === (j0[oldEval] || 0), JSON.stringify(j1))

    // ---- 4 the new evaluation: zero trades, no inherited Journal entries ----
    await openLab(pc)
    const lab = (await pc.locator('body').innerText()).replace(/\s+/g, ' ')
    check('4: new history is empty (nothing saved / start with an import)', /Nothing to save yet|Start: import a Performance CSV/.test(lab))
    check('4: no Journal entries in the new evaluation', !(j1[newEval] > 0), JSON.stringify(j1))
    await journalSync(pc)
    const sync0 = (await pc.locator('body').innerText()).replace(/\s+/g, ' ')
    check('4: Journal sync offers no old trades', !/Add \d+ trades? to Journal/.test(sync0))
    await shot(pc, '4-new-journal-sync')

    // ---- 5 Guard: kept for the old history, not applied to the new one ----
    await pc.getByRole('tab', { name: /Session Check/ }).first().click(); await pc.waitForTimeout(600)
    if (await step4.count()) await step4.first().click()
    await pc.waitForTimeout(600)
    const det = pc.locator('[data-testid=sc-guard]'); if (!(await det.evaluate((e) => e.open))) await pc.locator('#gd-summary').click()
    const gd1 = await pc.locator('[data-testid=gd-current]').innerText()
    check('5: Guard rules do not carry into the new history (per-history by design)', /No rules in force for this account history/.test(gd1), gd1)
    check('5: the old history\'s Guard rules are kept on the device', (await guardVersions()) === gv0 && gv0 > 0, `versions ${gv0}`)

    // ---- 6 a post-start CSV only (new account label) + an old file is not taken silently ----
    const t6 = await importCsv(pc, 'tue.csv', 'Eval B')
    check('6: post-start CSV imported into the new history', !/Nothing was imported/.test(t6))
    await pc.waitForTimeout(3000)
    const t6b = await importCsv(pc, 'mon.csv', 'Eval B')
    const held = t6b.match(/mon\.csv was not imported yet\. \d+ trades? of \d+ (?:is|are) already in archived history Old Eval/)
    check('6/9: an OLD file is refused (its trades are in the archived history; importing needs an explicit choice)', Boolean(held), held ? held[0] : t6b.slice(0, 160))
    await shot(pc, '6-old-file-held')
    // cancel anything the import is asking
    for (const lbl of [/^Cancel — do not import$/]) { const c = pc.getByRole('button', { name: lbl }); if (await c.count() && await c.first().isVisible()) { await c.first().click(); await pc.waitForTimeout(800) } }

    // ---- 7 copy the new history with explicit consent ----
    const c1 = await cloudCopy(pc)
    check('7: plan before any write; button disabled until consent', c1.disabledBefore === true, c1.plan.slice(0, 160))
    check('6/9: after cancelling, the new history holds only the post-start file (1 file, 1 trade)', /1 imported file · 1 trade/.test(c1.plan), c1.plan.slice(0, 120))
    check('7/8: copy verified (read back, identical)', /Cloud copy verified/.test(c1.out), c1.out)
    await shot(pc, '7-copy-verified')

    // ---- 9 the cloud holds ONLY the new history ----
    const heads = await group('histories'), ev = await group('imports')
    const evIds = ev.map((d) => str(d, 'importId'))
    check('9: exactly one cloud history', heads.length === 1, String(heads.length))
    check('9: its evidence = the post-start file only (never mon.csv)', evIds.length === 1 && evIds[0] === sha('tue.csv') && !evIds.includes(sha('mon.csv')), JSON.stringify(evIds.map((x) => x.slice(0, 12))))
    check('9: the cloud copy belongs to the new evaluation', str(heads[0], 'evalId') === newEval, str(heads[0], 'evalId'))
    const docCount = async () => (await group('histories')).length + (await group('imports')).length + (await group('chunks')).length + (await group('records')).length
    const n1 = await docCount(); const rev1 = Number(str(heads[0], 'revision'))

    // ---- 10 repeated import + repeated copy: no duplicates ----
    const t10 = await importCsv(pc, 'tue.csv', 'Eval B')
    check('10: repeated import changes nothing', /already imported|nothing changed/i.test(t10))
    const c2 = await cloudCopy(pc)
    check('10: repeated copy writes nothing', /already matches/.test(c2.out), c2.out)
    check('10: cloud documents and revision unchanged', (await docCount()) === n1 && Number(str((await group('histories'))[0], 'revision')) === rev1, `${n1} docs, rev ${rev1}`)
    // Journal: the new trade once, never twice
    await journalSync(pc)
    const add2 = pc.getByRole('button', { name: /^Add \d+ trades? to Journal/ })
    const offered = await add2.count() ? (await add2.first().innerText()) : '(none)'
    const syncText = (await pc.locator('body').innerText()).replace(/\s+/g, ' ')
    check('7/10: Journal sync offers no old trade (only the new one, waiting for its boundary answer)', (/^Add 1 trade to Journal/.test(offered) || offered === '(none)') && !/Add (?:[2-9]|\d\d+) trades to Journal/.test(syncText), offered)
    if (await add2.count() && await add2.first().isEnabled()) { await add2.first().click(); await pc.getByRole('button', { name: /^Write \d+ trades?/ }).first().click(); await pc.waitForTimeout(4000) }
    await journalSync(pc)
    const again = (await pc.locator('body').innerText()).replace(/\s+/g, ' ')
    const j2 = await journalByEval()
    check('10: a second Journal pass adds nothing (no duplicate)', !/Add \d+ trades? to Journal/.test(again), JSON.stringify(j2))
    check('10: old evaluation Journal count still unchanged', (j2[oldEval] || 0) === (j0[oldEval] || 0))

    // ---- 8 simulated Samsung: open read-only ----
    const ph = await (await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36' })).newPage()
    ph.on('pageerror', (e) => log('PHONE PAGEERROR', e.message))
    await signIn(ph)
    await openAccounts(ph)
    await ph.locator('[data-testid=cloud-history]').scrollIntoViewIfNeeded()
    await ph.click('[data-testid=ch-list]'); await ph.waitForSelector('[data-testid=ch-copies]', { timeout: 30000 })
    const copies = await ph.locator('[data-testid=ch-copies] li').count()
    check('8: the phone sees exactly one cloud copy', copies === 1, String(copies))
    await ph.click('[data-testid=ch-open]'); await ph.waitForTimeout(4000)
    const msg = await ph.locator('[data-testid=ch-open-msg]').innerText().catch(() => '')
    check('8: opened read-only with the new trade only (1 trade, 1 file)', /Opened read-only: 1 trade from 1 imported file/.test(msg), msg)
    await shot(ph, '8-phone-opened')
    check('8: the phone did not change the cloud copy', Number(str((await group('histories'))[0], 'revision')) === rev1 && (await docCount()) === n1)
  } catch (e) {
    log('ERROR', e.message.split('\n')[0]); results.push({ name: 'journey completed', ok: false, detail: e.message.split('\n')[0] })
  } finally {
    await b.close()
    fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2))
    log(`${results.filter((r) => r.ok).length}/${results.length} PASS`)
  }
})()
