// CLOUD HISTORY P1 — browser journeys on the LOCAL emulators (demo-ch, synthetic owner, synthetic CSVs).
//   PC  (1280x900, its own browser storage): sign in, import mon.csv, copy to the cloud (consent, progress, verified),
//        import tue.csv, send changes (verified revision 2).
//   PHONE (390x844 touch, separate storage = another device): sign in, find the cloud copy, open it read-only, then
//        Review Overview / Findings / Performance / Weekly Review on the opened copy; screenshots at 390 and 320.
// node journey.cjs <step-filter?>
const { chromium } = require('playwright-core')
const path = require('path'), fs = require('fs')
const EXE = path.join(process.env.LOCALAPPDATA, 'ms-playwright', 'chromium-1248', 'chrome-win64', 'chrome.exe')
const user = JSON.parse(fs.readFileSync(path.join(__dirname, 'user.json'), 'utf8'))
const OUT = path.join(__dirname, 'shots'); fs.mkdirSync(OUT, { recursive: true })
const URL = 'http://localhost:5390/'
const log = (...a) => console.log('[journey]', ...a)
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); log(ok ? 'PASS' : 'FAIL', name, detail) }

// the cloud copy's head revision, read with the emulator's admin bypass (the phone must never move it)
async function cloudRevision() {
  const r = await fetch(`http://127.0.0.1:8287/v1/projects/demo-ch/databases/(default)/documents/users/${user.uid}/histories`, { headers: { Authorization: 'Bearer owner' } })
  const j = await r.json()
  const d = (j.documents || [])[0]
  return d ? Number(d.fields.revision.integerValue) : null
}
async function signIn(p) {
  await p.goto(URL, { waitUntil: 'networkidle' })
  await p.fill('input[type=email]', user.email); await p.fill('input[type=password]', user.password); await p.click('button[type=submit]')
  await p.waitForSelector('text=Today', { timeout: 30000 })
  const skip = p.getByRole('button', { name: 'Skip for now' })
  if (await skip.count()) await skip.first().click()
}
async function openAccounts(p) {
  await p.getByRole('button', { name: /Account & tools/ }).first().click()
  await p.locator('#app-menu .app__menu-item', { hasText: 'Accounts & backup' }).first().click()
  await p.waitForSelector('[data-testid=cloud-history]', { state: 'visible', timeout: 15000 })
  await p.locator('[data-testid=cloud-history]').scrollIntoViewIfNeeded()
}
async function importCsv(p, file, account) {
  await p.getByRole('tab', { name: /Trade Review Lab/ }).first().click().catch(() => p.getByText('Trade Review Lab', { exact: false }).first().click())
  await p.waitForTimeout(500)
  const name = p.getByPlaceholder('e.g. TPT 50K eval')
  if (await name.count() && await name.first().isVisible() && !(await name.first().inputValue())) await name.first().fill(account)
  const mine = p.getByRole('checkbox', { name: /This CSV is from/ })
  if (await mine.count() && await mine.first().isVisible() && !(await mine.first().isChecked())) await mine.first().check()
  await p.setInputFiles('input[aria-label="Performance CSV file"]', path.join(__dirname, file))
  await p.waitForTimeout(2500)
  // an import review may ask to confirm; accept the import as shown
  for (const label of [/^Import$/, /Import these/, /Save to/, /Confirm/]) {
    const btn = p.getByRole('button', { name: label })
    if (await btn.count() && await btn.first().isVisible()) { await btn.first().click(); await p.waitForTimeout(1500) }
  }
}

;(async () => {
  const only = process.argv[2] || ''
  const b = await chromium.launch({ executablePath: EXE })
  try {
    // ---------------- PC ----------------
    const pcCtx = await b.newContext({ viewport: { width: 1280, height: 900 } })
    const pc = await pcCtx.newPage()
    pc.on('pageerror', (e) => log('PC PAGEERROR', e.message))
    await signIn(pc)
    await importCsv(pc, 'mon.csv', 'Eval A')
    await pc.screenshot({ path: path.join(OUT, 'pc-1-imported.png') })
    const body1 = await pc.innerText('body')
    check('PC: synthetic CSV imported', /round trip|trades?/i.test(body1) && !/Select Performance CSV\s*Enter an account name first/.test(body1))
    await pc.waitForTimeout(3000) // autosave of the history file
    await openAccounts(pc)
    await pc.click('[data-testid=ch-prepare]')
    await pc.waitForSelector('[data-testid=ch-plan]')
    check('PC: plan shown before any write', await pc.locator('[data-testid=ch-run]').isDisabled(), (await pc.innerText('[data-testid=ch-plan]')).replace(/\s+/g, ' ').slice(0, 220))
    await pc.locator('[data-testid=cloud-history]').screenshot({ path: path.join(OUT, 'pc-2-plan.png') })
    await pc.click('[data-testid=ch-consent]')
    await pc.click('[data-testid=ch-run]')
    await pc.waitForSelector('[data-testid=ch-out]', { timeout: 60000 })
    const out1 = await pc.innerText('[data-testid=ch-out]')
    check('PC: copy verified (read back, identical)', /Cloud copy verified/.test(out1), out1.replace(/\s+/g, ' '))
    await pc.locator('[data-testid=cloud-history]').screenshot({ path: path.join(OUT, 'pc-3-verified.png') })
    // a later import, then "Send changes"
    await importCsv(pc, 'tue.csv', 'Eval A')
    await pc.waitForTimeout(3000)
    await openAccounts(pc)
    await pc.click('[data-testid=ch-prepare]')
    await pc.waitForSelector('[data-testid=ch-plan]')
    check('PC: second time offers "Send changes"', (await pc.innerText('[data-testid=ch-run]')) === 'Send changes')
    await pc.click('[data-testid=ch-consent]'); await pc.click('[data-testid=ch-run]')
    await pc.waitForFunction(() => /verified|already matches/.test((document.querySelector('[data-testid=ch-out]') || {}).textContent || ''), null, { timeout: 60000 })
    const out2 = await pc.innerText('[data-testid=ch-out]')
    check('PC: changes sent and verified (revision 2)', /verified/.test(out2) && /revision 2/.test(out2), out2.replace(/\s+/g, ' '))
    await pc.locator('[data-testid=cloud-history]').screenshot({ path: path.join(OUT, 'pc-4-update-verified.png') })

    // ---------------- PHONE (another device: separate storage) ----------------
    for (const width of [390, 320]) {
      const phCtx = await b.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36' })
      const ph = await phCtx.newPage()
      ph.on('pageerror', (e) => log('PHONE PAGEERROR', e.message))
      await signIn(ph)
      await openAccounts(ph)
      await ph.click('[data-testid=ch-list]')
      await ph.waitForSelector('[data-testid=ch-copies]', { timeout: 30000 })
      await ph.locator('[data-testid=cloud-history]').screenshot({ path: path.join(OUT, `phone${width}-1-list.png`) })
      await ph.click('[data-testid=ch-open]')
      await ph.waitForTimeout(4000)
      const msg = await ph.locator('[data-testid=ch-open-msg]').innerText().catch(() => '')
      const page = await ph.innerText('body')
      check(`PHONE ${width}: cloud copy opened read-only`, /Opened read-only|already holds/.test(msg), msg.replace(/\s+/g, ' ').slice(0, 200))
      await ph.screenshot({ path: path.join(OUT, `phone${width}-2-opened.png`), fullPage: false })
      check(`PHONE ${width}: archived (read-only) history shown`, /archived/i.test(page) && /read-only/i.test(page))
      check(`PHONE ${width}: same trades as the PC (13, incl. the later file)`, /13 trades from 2 imported files/.test(msg) || /already holds/.test(msg), "")
      for (const [tab, file] of [[/Overview/, 'overview'], [/Findings/, 'findings'], [/Performance/, 'performance'], [/Week/, 'week']]) {
        const t = ph.getByRole('tab', { name: tab })
        if (await t.count()) { await t.first().click(); await ph.waitForTimeout(800); await ph.screenshot({ path: path.join(OUT, `phone${width}-3-${file}.png`) }) }
        check(`PHONE ${width}: ${file} reachable`, (await t.count()) > 0)
      }
      // P1 first-migration gate: the read-only phone offers no Journal sync for the copy and never changes the cloud copy
      const journalBtn = ph.locator('nav button, [role=tab]', { hasText: /^Journal/ }).first()
      const jText = (await journalBtn.innerText().catch(() => '')).replace(/\s+/g, ' ')
      check(`PHONE ${width}: no Journal sync offered for the cloud copy (no badge)`, !/\d/.test(jText), jText)
      await journalBtn.click().catch(() => {})
      const sync = ph.getByRole('tab', { name: /Journal sync/ })
      if (await sync.count()) { await sync.first().click(); await ph.waitForTimeout(800) }
      check(`PHONE ${width}: no "Write N trades" button anywhere`, (await ph.getByRole('button', { name: /^Write \d+ trade/ }).count()) === 0)
      await ph.screenshot({ path: path.join(OUT, `phone${width}-4-journal-sync.png`) })
      await openAccounts(ph)
      await ph.click('[data-testid=ch-prepare]'); await ph.waitForTimeout(1500)
      const prepOut = await ph.locator('[data-testid=ch-out]').innerText().catch(() => '')
      check(`PHONE ${width}: nothing to send from the phone`, /Nothing to copy|review-only/.test(prepOut) && (await ph.locator('[data-testid=ch-run]').count()) === 0, prepOut.replace(/\s+/g, ' ').slice(0, 120))
      check(`PHONE ${width}: cloud copy unchanged by the phone (revision 2)`, (await cloudRevision()) === 2)
      const sw = await ph.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
      check(`PHONE ${width}: no horizontal page scroll`, sw)
      await phCtx.close()
      if (only === 'one') break
    }
    await pcCtx.close()
  } catch (e) {
    log('ERROR', e.message)
    results.push({ name: 'journey completed', ok: false, detail: e.message })
  } finally {
    await b.close()
    fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2))
    log(`${results.filter((r) => r.ok).length}/${results.length} PASS`)
  }
})()
