/**
 * Firefox proxy back end: answers proxy.onRequest per request from a compiled routing table.
 *
 * Firefox cannot take a generated PAC script (proxy.settings is desktop-only and MV3 forbids
 * eval), so routing runs here, from the same compiled table the Chromium PAC is printed from.
 * The listener is registered synchronously at load so it is in place when the event page wakes.
 */
import { compilePolicy, compileGroup, singleHop, chainForUrl, DIRECT } from '../common/routing/compile'
import { evaluatePolicy, pacVisibleUrl } from '../common/routing/evaluate'
import { probeTarget } from '../common/health'

const FAILOVER_TIMEOUT_S = 5
const DNS_TTL_MS = 60_000

// Current routing state; `ready` gates requests that arrive before the first apply.
let state = { mode: 'system' }
let markReady
const ready = new Promise((resolve) => (markReady = resolve))

const dnsCache = new Map()
async function resolveHost(host) {
  const hit = dnsCache.get(host)
  if (hit && hit.expires > Date.now()) return hit.ips
  let ips = []
  try {
    const rec = await browser.dns.resolve(host)
    ips = rec.addresses || []
  } catch {
    ips = []
  }
  dnsCache.set(host, { ips, expires: Date.now() + DNS_TTL_MS })
  return ips
}

function toProxyInfo(hop, isLast, credentials) {
  if (hop.type === 'DIRECT') return { type: 'direct' }
  const info = { host: hop.host, port: Number(hop.port) }
  switch (hop.type) {
    case 'HTTPS':
      info.type = 'https'
      break
    case 'SOCKS':
      info.type = 'socks4'
      break
    case 'SOCKS5':
      info.type = 'socks'
      info.proxyDNS = true // Chromium resolves through SOCKS5 proxies too
      break
    default:
      info.type = 'http'
  }
  // Firefox can authenticate SOCKS5 itself; HTTP(S) proxies go through onAuthRequired.
  const cred = credentials[`${hop.host}:${hop.port}`]
  if (cred && info.type === 'socks') {
    info.username = cred.username
    info.password = cred.password
  }
  if (!isLast) info.failoverTimeout = FAILOVER_TIMEOUT_S
  return info
}

function toProxyInfoList(chain, credentials) {
  // An empty chain (no usable member, no fallback) behaves like Chromium's empty PAC result.
  const hops = chain.length ? chain : [DIRECT]
  return hops.map((hop, i) => toProxyInfo(hop, i === hops.length - 1, credentials))
}

const READY_TIMEOUT_MS = 3000

async function handleRequest(details) {
  // Never hold requests forever if the background failed before its first apply.
  await Promise.race([ready, new Promise((resolve) => setTimeout(resolve, READY_TIMEOUT_MS))])
  const s = state

  // Health-check probe: exactly one proxy, no failover, whatever the active mode.
  const probeId = probeTarget(details.url)
  if (probeId) {
    const proxy = s.proxies && s.proxies[probeId]
    if (!proxy) return { type: 'http', host: '127.0.0.1', port: 9 }
    return [toProxyInfo(singleHop({ [probeId]: proxy }, probeId), true, s.credentials || {})]
  }

  switch (s.mode) {
    case 'system':
      return undefined // leave the request to Firefox's own connection settings
    case 'direct':
      return { type: 'direct' }
    case 'action':
      return toProxyInfoList(chainForUrl(s.action, pacVisibleUrl(details.url)), s.credentials)
    case 'policy': {
      const chain = await evaluatePolicy(s.table, details.url, { resolve: resolveHost })
      return toProxyInfoList(chain, s.credentials)
    }
    default:
      return undefined
  }
}

// Registered at module evaluation (this module is imported first by the background entry), so
// the listener exists even if a later module fails on a platform missing some API.
if (__FIREFOX__) {
  browser.proxy.onRequest.addListener(handleRequest, { urls: ['<all_urls>'] })
  browser.proxy.onError.addListener((err) => console.warn('ProxMux: proxy error', err))
}

/**
 * Apply a profile. Mirrors createProxyConfig's profile-type detection.
 * @param {object} profile
 * @param {object} config - full configuration
 * @param {object} credentials - "host:port" -> { username, password }
 * @param {object} [opts] - { isDown?: (proxyId) => boolean }
 * @returns {boolean} false when the profile type is not supported on Firefox
 */
export function applyFirefoxProfile(profile, config, credentials, opts = {}) {
  const proxies = config.proxies || {}
  let next
  let supported = true

  if (!profile || profile.type === 'system') {
    next = { mode: 'system' }
  } else if (profile.type === 'direct') {
    next = { mode: 'direct' }
  } else if (profile.type === 'reject') {
    const hop = { type: 'PROXY', host: profile.host || '127.0.0.1', port: profile.port || 65535 }
    next = { mode: 'action', action: { kind: 'chain', chain: [hop] } }
  } else if (profile.type === 'server') {
    next = {
      mode: 'action',
      action: { kind: 'chain', chain: [singleHop({ [profile.id]: profile }, profile.id)] }
    }
  } else if (profile.url !== undefined && !profile.rules) {
    // PAC profiles need a PAC engine; not available to Firefox extensions yet.
    console.warn('ProxMux: PAC script profiles are not supported on Firefox yet; using system settings')
    next = { mode: 'system' }
    supported = false
  } else if (profile.rules || profile.defaultProfileId) {
    next = {
      mode: 'policy',
      table: compilePolicy(
        profile,
        proxies,
        config.reject,
        profile.tempRules,
        config.rulePriority,
        config.proxyGroups || {},
        opts.isDown || null
      )
    }
  } else if (profile.type === 'group') {
    next = { mode: 'action', action: compileGroup(profile, proxies, config.reject, opts.isDown || null) }
  } else {
    next = { mode: 'system' }
  }

  next.credentials = credentials || {}
  next.proxies = proxies
  state = next
  markReady()
  return supported
}

export function resetFirefoxProxy() {
  state = { mode: 'system', credentials: {} }
  markReady()
}
