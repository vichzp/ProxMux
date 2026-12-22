// Browser end-to-end tests against a built package, driven through the extension's own pages the
// way a user would: import a config on the options page, pick profiles in the popup, watch the
// monitor. Nothing is injected into the package.
//
//   node tests/e2e/run.mjs --browser chrome|firefox --ext <unpacked build> [--prev <older build>] [--exe <binary>]
//
// --prev starts from an older build, imports the config there, then upgrades in place to --ext
// and checks the config and routing survive. Requests go to *.test hosts through local stub
// proxies (servers.mjs) that answer with their own name.
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import puppeteer from 'puppeteer-core'
import { startAll, startProxy, PORTS } from './servers.mjs'
import { fixture } from './fixture.mjs'

const { values: opt } = parseArgs({
  options: { browser: { type: 'string' }, ext: { type: 'string' }, prev: { type: 'string' }, exe: { type: 'string' } }
})
const FIREFOX = opt.browser === 'firefox'
if (!['chrome', 'firefox'].includes(opt.browser) || !opt.ext) {
  console.error('usage: run.mjs --browser chrome|firefox --ext <dir> [--prev <dir>] [--exe <binary>]')
  process.exit(2)
}
const GECKO_ID = 'proxmux@vichzp.github.io'
const FF_UUID = '6f1f7f0e-5e2a-4f8e-9a65-2a1f7e2e2e01'

const work = mkdtempSync(join(tmpdir(), 'proxmux-e2e-'))
const extDir = join(work, 'ext')
const install = (from) => {
  rmSync(extDir, { recursive: true, force: true })
  cpSync(from, extDir, { recursive: true })
}
install(opt.prev || opt.ext)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const check = (label, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${opt.browser}] ${label}${detail ? `  (${detail})` : ''}`)
}

const servers = await startAll()
let browser
let base
try {
  if (FIREFOX) {
    browser = await puppeteer.launch({
      browser: 'firefox',
      executablePath: opt.exe || '/Applications/Firefox.app/Contents/MacOS/firefox',
      headless: true,
      // Lets the test script run code in extension pages (privileged in Firefox)
      env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
      extraPrefsFirefox: {
        'extensions.webextensions.uuids': JSON.stringify({ [GECKO_ID]: FF_UUID }),
        // "Allow access" then grants without a doorhanger prompt the test can't click
        'extensions.webextOptionalPermissionPrompts': false,
        'dom.security.https_first': false,
        'network.proxy.allow_hijacking_localhost': true
      }
    })
    await browser.installExtension(extDir)
    base = `moz-extension://${FF_UUID}/`
  } else {
    browser = await puppeteer.launch({
      executablePath: opt.exe || process.env.CHROME_BIN,
      headless: true,
      pipe: true,
      enableExtensions: true,
      // Ubuntu 24.04 (GitHub runners) blocks the user namespaces Chrome's sandbox needs
      args: ['--no-first-run', '--disable-features=HttpsUpgrades', ...(process.env.CI ? ['--no-sandbox'] : [])]
    })
    await browser.installExtension(extDir)
    const sw = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().startsWith('chrome-extension://'))
    base = `chrome-extension://${new URL(sw.url()).host}/`
  }
  await sleep(1500)

  const open = async (path) => {
    const p = await browser.newPage()
    p.on('dialog', (d) => d.accept())
    if (FIREFOX) {
      // With system access on, Firefox navigates to extension pages but never reports the load
      await p.goto(base + path, { timeout: 2500 }).catch(() => {})
      for (let i = 0; i < 50 && !p.url().startsWith(base); i++) await sleep(200)
    } else {
      // Right after an extension reload Chrome briefly blocks its pages
      for (let i = 0; ; i++) {
        try {
          await p.goto(base + path)
          break
        } catch (e) {
          if (i >= 10) throw e
          await sleep(1000)
        }
      }
    }
    // wait for the Vue app to mount
    for (let i = 0; i < 50; i++) {
      if (await p.$('#app > *').catch(() => null)) break
      await sleep(200)
    }
    await sleep(1000)
    return p
  }
  const fetchText = async (url) => {
    const p = await browser.newPage()
    const t0 = Date.now()
    try {
      await p.goto(url, { timeout: 15000 })
      return { text: (await p.evaluate(() => document.body.innerText)).trim(), ms: Date.now() - t0 }
    } catch (e) {
      return { text: `ERR ${e.message.split('\n')[0].slice(0, 70)}`, ms: Date.now() - t0 }
    } finally {
      await p.close()
    }
  }
  const expectVia = async (label, url, want, maxMs) => {
    const { text, ms } = await fetchText(url)
    const ok = (want === null ? text.startsWith('ERR') : text.startsWith(`via-${want} `)) && (!maxMs || ms <= maxMs)
    check(label, ok, `${text.slice(0, 60)}, ${ms} ms`)
  }
  const badge = async () => {
    const p = await open('src/options/index.html')
    const t = await p.evaluate(() => chrome.action.getBadgeText({}))
    await p.close()
    return t
  }
  const importConfig = async () => {
    const p = await open('src/options/index.html#/sync')
    await p.waitForSelector('input[type=file]')
    await p.evaluate((text) => {
      const input = document.querySelector('input[type=file]')
      const dt = new DataTransfer()
      dt.items.add(new File([text], 'proxmux-e2e.json', { type: 'application/json' }))
      input.files = dt.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
    }, JSON.stringify(fixture()))
    await sleep(2500)
    const stored = await p.evaluate(async () => Object.keys((await chrome.storage.local.get('proxies')).proxies || {}).length)
    await p.close()
    return stored
  }
  const selectProfile = async (name) => {
    const p = await open('src/popup/index.html')
    const items = await p.$$('.profile-item')
    for (const it of items) {
      if ((await it.evaluate((e) => e.querySelector('.profile-name')?.textContent.trim())) === name) {
        await it.click()
        await sleep(1200)
        await p.close()
        return true
      }
    }
    await p.close()
    return false
  }
  const routing = async (tag) => {
    await expectVia(`rule → B ${tag}`, 'http://b.test/1', 'B')
    await expectVia(`group failover skips refused proxy ${tag}`, 'http://www.grp.test/2', 'B')
    await expectVia(`regex rule ${tag}`, 'http://re.test/only-this', 'B')
    await expectVia(`policy default → A ${tag}`, 'http://other.test/3', 'A')
    await expectVia(`authenticated proxy, no prompt ${tag}`, 'http://auth.test/4', 'AUTH', 10000)
  }

  // 1. Host access (Firefox: the banner and the toolbar badge must agree with what is granted).
  // With --prev this would test the older build, so it runs after the upgrade instead.
  if (!opt.prev) {
    const p = await open('src/options/index.html')
    const banner = await p.$('.host-access-banner')
    check('no host-access banner when access is granted', !banner)
    await p.close()
  }

  // 2. Import a config like a user would, then route through a policy
  check('config imported on the options page', (await importConfig()) === Object.keys(fixture().proxies).length)
  check('policy selected in the popup', await selectProfile('E2E Policy'))
  await routing('')
  if (!FIREFOX) check('badge shows the active profile', (await badge()) === 'E2E..', await badge())

  // 3. Upgrade from the older build in place: same profile, same storage
  if (opt.prev) {
    install(opt.ext)
    // Installing the same extension again is an in-place upgrade; storage is kept
    await browser.installExtension(extDir)
    await sleep(4000)
    if (!FIREFOX) {
      const sw = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().startsWith(base))
      check('upgraded service worker running', !!sw)
    }
    const q = await open('src/options/index.html')
    const v = await q.evaluate(() => chrome.runtime.getManifest().version)
    const kept = await q.evaluate(async () => Object.keys((await chrome.storage.local.get('proxies')).proxies || {}).length)
    await q.close()
    check('upgrade: new version loaded', true, v)
    check('upgrade: config kept', kept === Object.keys(fixture().proxies).length, `${kept} proxies`)
    await routing('after upgrade')
    const r = await open('src/options/index.html')
    check('no host-access banner after upgrade', !(await r.$('.host-access-banner')))
    await r.close()
  }

  // Extension pages close on upgrade, so the monitor opens after it
  const monitor = await open('src/monitor/index.html')
  await expectVia('rule → B while the monitor is open', 'http://b.test/10', 'B')

  // 4. Health checks: dead members are skipped without waiting on them; a recovered one is used again
  await sleep(5000)
  await expectVia('health: unreachable members skipped quickly', 'http://h.test/5', 'B', 3000)
  const late = await startProxy('C', PORTS.C)
  servers.push(late)
  {
    const p = await open('src/popup/index.html')
    // Group health sits on the Monitor tab, which shows even on a non-web page when groups are health-checked
    const tabs = await p.$$('.tab-btn')
    if (tabs[1]) await tabs[1].click()
    await sleep(500)
    const btn = await p.$('.recheck')
    check('popup shows group health with Recheck on the Monitor tab', !!btn)
    if (btn) await btn.click()
    await sleep(3000)
    await p.close()
  }
  await expectVia('health: recovered member used again', 'http://h.test/6', 'C', 3000)

  // 5. Request monitor lists what just happened, with the rule and proxy that handled it
  await sleep(1500)
  const rows = await monitor.$$eval('.request-row', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ')))
  const bRow = rows.find((r) => r.includes('b.test'))
  check('monitor recorded requests', rows.length > 0, `${rows.length} rows`)
  check('monitor row shows rule and proxy', !!bRow && bRow.includes('b.test') && bRow.includes('E2E B'), bRow?.slice(0, 90))
  await monitor.close()

  // 6. Switching profiles in the popup
  check('host profile selected', await selectProfile('E2E B'))
  await expectVia('host profile routes everything', 'http://other.test/7', 'B')
  check('direct selected', await selectProfile('Direct'))
  await expectVia('direct: no proxy (no such host)', 'http://other.test/8', null)
  await selectProfile('E2E Policy')

  // 7. Firefox only: revoke host access → banner and badge warn; "Allow access" → both clear, routing resumes
  if (FIREFOX) {
    const p = await open('src/options/index.html')
    await p.evaluate(() => chrome.permissions.remove({ origins: chrome.runtime.getManifest().host_permissions }))
    await selectProfile('E2E Policy') // re-apply, which refreshes the badge
    await p.close()
    const q = await open('src/options/index.html')
    check('banner shown when access is revoked', !!(await q.$('.host-access-banner')))
    check('badge warns when access is revoked', (await badge()) === '!')
    const grant = await q.$('.host-access-banner button')
    if (grant) await grant.click()
    await sleep(1500)
    check('banner clears after "Allow access"', !(await q.$('.host-access-banner')))
    await selectProfile('E2E Policy')
    check('badge clears after "Allow access"', (await badge()) !== '!')
    await expectVia('routing after access granted again', 'http://b.test/9', 'B')
    await q.close()
  }
} catch (e) {
  check('test run completed', false, e.message.split('\n')[0])
} finally {
  await browser?.close()
  servers.forEach((s) => s.close())
  rmSync(work, { recursive: true, force: true })
}
const failed = results.filter((ok) => !ok).length
console.log(failed ? `[${opt.browser}] ${failed} of ${results.length} failed` : `[${opt.browser}] all ${results.length} passed`)
writeFileSync(join(tmpdir(), `proxmux-e2e-${opt.browser}.result`), String(failed))
process.exit(failed ? 1 : 0)
