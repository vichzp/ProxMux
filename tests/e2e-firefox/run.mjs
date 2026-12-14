// Headless Firefox end-to-end routing check.
// Usage: npm run build:firefox && node tests/e2e-firefox/run.mjs [firefox binary]
// Needs python3 and a local Firefox (pass its binary path off macOS). Run: npm run e2e:firefox
// Set PROXMUX_E2E_SOCKS=host:port to also check routing through a real SOCKS5 proxy.
// Copies dist-firefox to a temp dir, injects seed.js (test-only config seeding and profile switching
// via http://control.test/<profileId>), starts two fake proxies and checks where requests land,
// including after Firefox has unloaded the idle event page.
import { spawn } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'

const here = dirname(fileURLToPath(import.meta.url))
const firefox = process.argv[2] || '/Applications/Firefox.app/Contents/MacOS/firefox'
const ext = join(mkdtempSync(join(tmpdir(), 'proxmux-e2e-')), 'ext')
cpSync(join(here, '../../dist-firefox'), ext, { recursive: true })
const [socksHost, socksPort] = (process.env.PROXMUX_E2E_SOCKS || '').split(':')
writeFileSync(
  join(ext, 'e2e-seed.js'),
  readFileSync(join(here, 'seed.js'), 'utf8')
    .replace('__SOCKS_HOST__', socksHost || '127.0.0.1')
    .replace('__SOCKS_PORT__', socksPort || '1')
)
const loader = join(ext, 'service-worker-loader.js')
writeFileSync(loader, `import './e2e-seed.js';\n${readFileSync(loader, 'utf8')}`)

const proxyProc = spawn('python3', [join(here, 'proxies.py')], { stdio: ['ignore', 'ignore', 'pipe'] })
let backgroundLoads = 0
proxyProc.stderr.on('data', (d) => {
  backgroundLoads += (d.toString().match(/GET \/background-loaded/g) || []).length
})
await new Promise((r) => setTimeout(r, 800))

const IDLE_MS = 2000
const browser = await puppeteer.launch({
  browser: 'firefox',
  executablePath: firefox,
  headless: true,
  extraPrefsFirefox: { 'extensions.background.idle.timeout': IDLE_MS }
})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const body = async (url) => {
  const p = await browser.newPage()
  try {
    await p.goto(url, { timeout: 20000 })
    return (await p.evaluate(() => document.body.innerText)).trim()
  } catch (e) {
    return `ERR ${e.message.split('\n')[0].slice(0, 80)}`
  } finally {
    await p.close()
  }
}
const use = async (id) => {
  await body(`http://control.test/${id}`) // navigation error is expected; the seed hook switches profile
  await sleep(700)
}

const cases = []
const expect = async (label, url, want) => {
  const got = await body(url)
  const ok = want === null ? got.startsWith('ERR') : got.startsWith(want)
  cases.push(ok)
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(28)} ${url.padEnd(28)} ${got}`)
}

try {
  await browser.installExtension(ext)
  await sleep(1500)
  await use('pol')
  const policyChecks = async (tag) => {
    await expect(`policy rule ${tag}`, 'http://b.test/x', 'via-B')
    await expect(`group failover ${tag}`, 'http://www.grp.test/y', 'via-B')
    await expect(`url regex ${tag}`, 'http://re.test/only-this', 'via-B')
    await expect(`policy default ${tag}`, 'http://other.test/z', 'via-A')
  }
  await policyChecks('')
  const loadsBefore = backgroundLoads
  await sleep(IDLE_MS * 3) // let Firefox unload the idle event page
  await policyChecks('(after idle)')
  console.log(`background loads: ${loadsBefore} before idle, ${backgroundLoads} after`)
  if (socksHost) {
    // Real SOCKS5: the exit address through the proxy must differ from the direct one
    const direct = await body('https://icanhazip.com/')
    const viaSocks = await body('https://ifconfig.me/ip')
    const viaGroup = await body('https://api64.ipify.org/')
    const show = (label, ok, got) => {
      cases.push(ok)
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(28)} ${got}`)
    }
    show('direct exit address', !direct.startsWith('ERR'), direct)
    show('socks5 rule exit address', !viaSocks.startsWith('ERR') && viaSocks !== direct, viaSocks)
    show('group dead->socks5 exit', !viaGroup.startsWith('ERR') && viaGroup !== direct, viaGroup)
  }
  // Health-checked group [black hole, C (not running yet), B]. The first probes mark both dead
  // members down, so requests go straight to B instead of stalling on the black hole.
  // (The fake proxies answer probes themselves; CONNECT support is only for https traffic.)
  await sleep(5000)
  const timed = async (label, url, want, maxMs) => {
    const t0 = Date.now()
    const got = await body(url)
    const ms = Date.now() - t0
    const ok = got.startsWith(want) && ms <= maxMs
    cases.push(ok)
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(28)} ${url.padEnd(28)} ${got.split(' ')[0]} in ${ms} ms`)
  }
  await timed('health: skip dead members', 'http://h.test/1', 'via-B', 2000)
  // C comes up; a network change re-probes everything and puts C back ahead of B
  const proxyC = spawn('python3', [join(here, 'proxies.py'), 'C:18083'], { stdio: 'ignore' })
  await sleep(800)
  await body('http://control.test/online')
  await sleep(3000)
  await timed('health: recovered member', 'http://h.test/2', 'via-C', 2000)
  proxyC.kill()

  await use('pB')
  await expect('server profile', 'http://other.test/z', 'via-B')
  await use('direct')
  await expect('direct profile', 'http://other.test/z', null)
} finally {
  await browser.close()
  proxyProc.kill()
}
const failed = cases.filter((c) => !c).length
console.log(failed ? `${failed} failed` : `all ${cases.length} passed`)
process.exit(failed ? 1 : 0)
