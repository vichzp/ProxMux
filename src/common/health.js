/**
 * Shared health-check helpers (no browser APIs): which proxies are monitored, how probe URLs
 * look, and how health state turns into an isDown() filter for the routing compiler.
 */

export const PROBE_PARAM = 'proxmux_probe'
// Plain HTTP so the full URL (and the probe marker) is visible to PAC scripts on Chromium. The
// host must not be HSTS-preloaded (cloudflare.com is), or browsers upgrade the probe to https
// and PAC only sees the origin. This captive-portal check endpoint is HTTP by design.
export const PROBE_BASE_URL = 'http://connectivitycheck.gstatic.com/generate_204'

export const DEFAULT_HEALTH_SETTINGS = Object.freeze({
  // 'timer': members marked down are re-probed with backoff until they recover.
  // 'exhausted': down members are re-probed automatically only when a group has no live member left.
  reprobeDown: 'timer',
  probeTimeoutMs: 3000,
  watchdogMs: 3000
})

export function healthSettings(config) {
  return { ...DEFAULT_HEALTH_SETTINGS, ...((config && config.health) || {}) }
}

/** Groups with health checks on (default on). */
export function checkedGroups(config) {
  return Object.values((config && config.proxyGroups) || {}).filter((g) => g && g.healthCheck !== false)
}

/** Proxy ids that belong to at least one health-checked group and still exist. */
export function monitoredProxyIds(config) {
  const proxies = (config && config.proxies) || {}
  const ids = new Set()
  for (const g of checkedGroups(config)) {
    for (const pid of g.proxies || []) if (proxies[pid]) ids.add(pid)
  }
  return ids
}

export function probeUrl(proxyId, nonce = Date.now()) {
  return `${PROBE_BASE_URL}?${PROBE_PARAM}=${encodeURIComponent(proxyId)}&n=${nonce}`
}

/** The proxy id a probe URL targets, or null for ordinary traffic. */
export function probeTarget(url) {
  const marker = `?${PROBE_PARAM}=`
  const i = url.indexOf(marker)
  // Firefox upgrades the probe to https for extension pages; accept either scheme.
  if (i < 0 || url.slice(url.indexOf('//'), i) !== PROBE_BASE_URL.slice(PROBE_BASE_URL.indexOf('//'))) return null
  const rest = url.slice(i + marker.length)
  const end = rest.indexOf('&')
  return decodeURIComponent(end < 0 ? rest : rest.slice(0, end))
}

/** isDown() for the compiler: only monitored proxies with a failed latest probe are skipped. */
export function makeIsDown(config, healthState) {
  const monitored = monitoredProxyIds(config)
  return (pid) => monitored.has(pid) && healthState[pid]?.status === 'down'
}

/** Next re-probe delay for a member that keeps failing: 30 s, 60 s, 120 s, then every 5 min. */
export function backoffSeconds(consecutiveFailures) {
  const steps = [30, 60, 120, 300]
  return steps[Math.min(Math.max(consecutiveFailures - 1, 0), steps.length - 1)]
}
