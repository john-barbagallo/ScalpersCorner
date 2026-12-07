// CLOUD HISTORY P2 — two-way sync browser journey on the LOCAL emulators (demo-ch; ports from env), synthetic CSVs only.
// PC (1280) turns sync on; PHONE (390, touch, own storage) uses it two-way; the phone imports -> the PC shows it IN PLACE;
// the phone goes offline, imports, comes back -> sent automatically; chips + layout at 390 / 320.
const { chromium } = require('playwright-core')
const path = require('path'), fs = require('fs')
const EXE = path.join(process.env.LOCALAPPDATA, 'ms-playwright', 'chromium-1248', 'chrome-win64', 'chrome.exe')
const user = JSON.parse(fs.readFileSync(path.join(__dirname, 'user-p2.json'), 'utf8'))
const OUT = path.join(__dirname, 'p2-shots'); fs.mkdirSync(OUT, { recursive: true })
const URL = process.env.APP_URL || 'http://localhost:5391/'
const FS = process.env.FS_HOST || '127.0.0.1:8488'
const DB = `http://${FS}/v1/projects/demo-ch/databases/(default)/documents`
const results = []
const log = (...a) => console.log('[p2]', ...a)
const crypto = require('crypto'), sha = (b) => crypto.createHash('sha256').update(b).digest('hex'), served = new Set(), waits = []
const watch = (p) => p.on('response', (x) => { if (x.request().resourceType() === 'document' && x.status() === 200) waits.push(x.body().then((b) => served.add(sha(b))).catch(() => served.add('unread'))) })
// the id is the slug of the name, on a checklist of tools/release/manual.mjs
const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
const check = (name, ok, detail = '') => { results.push({ group: /^PHONE (390|320):/.test(name) ? 'mobile' : 'browser-journeys', id: slug(name), ok: ok === true, detail }); log(ok === true ? 'PASS' : 'FAIL', name, detail) }
const shot = (p, n, el) => (el ? p.locator(el).screenshot({ path: path.join(OUT, n + '.png') }) : p.screenshot({ path: path.join(OUT, n + '.png') })).catch(() => {})
async function headRev() { const r = await fetch(`${DB}/users/${user.uid}/histories`, { headers: { Authorization: 'Bearer owner' } }); const j = await r.json(); const d = (j.documents || [])[0]; return d ? Number(d.fields.revision.integerValue) : null }
async function signIn(p) {
  watch(p)
  await p.goto(URL, { waitUntil: 'networkidle', timeout: 120000 })
  await p.fill('input[type=email]', user.email); await p.fill('input[type=password]', user.password); await p.click('button[type=submit]')
  await p.waitForSelector('text=Today', { timeout: 120000 })
  const skip = p.getByRole('button', { name: 'Skip for now' }); if (await skip.count()) await skip.first().click()
}
async function openAccounts(p) {
  await p.getByRole('button', { name: /Account & tools/ }).first().click()
  await p.locator('#app-menu .app__menu-item', { hasText: 'Accounts & backup' }).first().click()
  await p.waitForSelector('[data-testid=cloud-history]', { state: 'visible', timeout: 30000 })
  await p.locator('[data-testid=cloud-history]').scrollIntoViewIfNeeded()
}
async function openLab(p) { await p.getByRole('tab', { name: /Trade Review Lab/ }).first().click(); await p.waitForTimeout(800) }
async function importCsv(p, file, account) {
  await openLab(p)
  const name = p.getByPlaceholder('e.g. TPT 50K eval')
  if (await name.count() && await name.first().isVisible() && !(await name.first().inputValue())) await name.first().fill(account)
  const mine = p.getByRole('checkbox', { name: /This CSV is from/ })
  if (await mine.count() && await mine.first().isVisible() && !(await mine.first().isChecked())) await mine.first().check()
  await p.setInputFiles('input[aria-label="Performance CSV file"]', path.join(__dirname, file))
  await p.waitForTimeout(2500)
}
const csvFiles = async (p) => { await openLab(p); const m = (await p.locator('body').innerText()).match(/(\d+) CSV files?/); return m ? Number(m[1]) : 0 }
const chip = async (p) => (await p.locator('[data-testid=ch-chip]').getAttribute('aria-label').catch(() => '') || '').replace(/\s+/g, ' ')
async function waitFor(fn, ms = 60000, step = 1000) { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) return v; await new Promise((r) => setTimeout(r, step)) } }

;(async () => {
  const b = await chromium.launch({ executablePath: EXE })
  try {
    // ---- PC: one file, turn sync on ----
    const pcCtx = await b.newContext({ viewport: { width: 1280, height: 900 } }); const pc = await pcCtx.newPage()
    pc.on('pageerror', (e) => log('PC PAGEERROR', e.message))
    await signIn(pc)
    await importCsv(pc, 'mon.csv', 'Eval A'); await pc.waitForTimeout(3000)
    await openAccounts(pc)
    await pc.click('[data-testid=ch-prepare]'); await pc.waitForSelector('[data-testid=ch-plan]')
    check('PC: consent required before turning sync on', await pc.locator('[data-testid=ch-run]').isDisabled())
    await pc.click('[data-testid=ch-consent]'); await pc.click('[data-testid=ch-run]')
    try { await pc.waitForSelector('[data-testid=ch-sync-status]', { timeout: 90000 }) } catch (e) { log('PANEL OUT:', (await pc.locator('[data-testid=ch-out]').innerText().catch(() => '(none)')).replace(/\s+/g, ' ')); await shot(pc, 'error-enable'); throw e }
    const pcOn = await waitFor(async () => /Synced/.test(await pc.locator('[data-testid=ch-sync-status]').innerText()) && pc.locator('[data-testid=ch-sync-status]').innerText(), 30000)
    check('PC: sync on, status Synced', Boolean(pcOn), String(pcOn).replace(/\s+/g, ' '))
    check('PC: header chip shows Cloud · Synced', /Cloud sync: Synced/.test(await chip(pc)), await chip(pc))
    await shot(pc, 'pc-1-sync-on', '[data-testid=cloud-history]')
    const rev1 = await headRev()

    // ---- PHONE: use the cloud history two-way ----
    const phCtx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36' })
    const ph = await phCtx.newPage(); ph.on('pageerror', (e) => log('PHONE PAGEERROR', e.message))
    await signIn(ph)
    await openAccounts(ph)
    await ph.click('[data-testid=ch-list]'); await ph.waitForSelector('[data-testid=ch-use-here]', { timeout: 30000 })
    await ph.click('[data-testid=ch-use-here]'); await ph.click('[data-testid=ch-use-consent]'); await ph.click('[data-testid=ch-use-confirm]')
    await ph.waitForTimeout(4000)
    check('PHONE: uses the cloud history (two-way), into its own current history', await csvFiles(ph) === 1, `${await csvFiles(ph)} CSV file(s)`)
    const phChip = await waitFor(async () => /Synced/.test(await chip(ph)) && chip(ph), 30000)
    check('PHONE: header chip Cloud · Synced', Boolean(phChip), String(phChip))
    await shot(ph, 'phone-1-using')

    // ---- the phone imports; the PC shows it in place ----
    await importCsv(ph, 'tue.csv', 'Eval A')
    const sent = await waitFor(async () => (await headRev()) > rev1, 60000)
    check('PHONE import sent automatically (no button)', Boolean(sent), `cloud revision ${await headRev()}`)
    const pcGot = await waitFor(async () => (await csvFiles(pc)) === 2, 60000, 2000)
    check('PC shows the phone’s file IN PLACE (no reload, no extra history)', Boolean(pcGot))
    await shot(pc, 'pc-2-in-place')
    await openAccounts(pc)
    check('PC: still exactly one history in Accounts (no archived copy added)', !/Cloud copy ·/.test(await pc.locator('body').innerText()))

    // ---- offline on the phone ----
    await phCtx.setOffline(true)
    await importCsv(ph, 'wed.csv', 'Eval A')
    await ph.waitForTimeout(1500)
    await openAccounts(ph); await ph.click('[data-testid=ch-sync-now]').catch(() => {})
    const off = await waitFor(async () => /Offline/.test(await chip(ph)), 40000)
    check('PHONE offline: kept on the device, chip says Offline', Boolean(off), await chip(ph))
    await shot(ph, 'phone-2-offline')
    const revOff = await headRev()
    await phCtx.setOffline(false)
    const back = await waitFor(async () => (await headRev()) > revOff, 90000, 2000)
    check('PHONE back online: sent automatically', Boolean(back), `cloud revision ${await headRev()}`)
    const pc3 = await waitFor(async () => (await csvFiles(pc)) === 3, 60000, 2000)
    check('PC receives the offline file in place', Boolean(pc3))
    // ---- layout ----
    await openAccounts(ph); await shot(ph, 'phone-3-panel-390', '[data-testid=cloud-history]')
    check('PHONE 390: no horizontal page scroll', await ph.evaluate(() => document.documentElement.scrollWidth <= 391 && Math.round(visualViewport.width) === 390))
    await ph.setViewportSize({ width: 320, height: 760 }); await ph.waitForTimeout(500)
    check('PHONE 320: no horizontal page scroll', await ph.evaluate(() => document.documentElement.scrollWidth <= 321 && Math.round(visualViewport.width) === 320))
    await shot(ph, 'phone-4-panel-320', '[data-testid=cloud-history]'); await shot(ph, 'phone-5-header-320')
  } catch (e) {
    log('ERROR', e.message.split('\n')[0]); /* its later checks stay unaccounted for: the receipt fails */
  } finally {
    await b.close()
    await Promise.all(waits)
    fs.writeFileSync(path.join(__dirname, 'p2-run.json'), JSON.stringify({ script: 'tools/cloud-emulator/journey/p2journey.cjs', scriptSha256: sha(fs.readFileSync(__filename)), servedIndex: [...served], checks: results }, null, 2))
    log(`${results.filter((r) => r.ok).length}/${results.length} PASS`)
  }
})()
