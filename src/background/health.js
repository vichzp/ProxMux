/**
 * Health checks for proxy group members.
 *
 * A member is probed with a request forced through that proxy alone (see the PAC probe guard
 * and firefoxProxy.js). Members whose latest probe failed are skipped by the routing compiler
 * until a later probe succeeds.
 *
 * Healthy members are never polled. Probes run:
 *  - at browser start and when the machine wakes (idle API) or comes back online
 *  - when real traffic routed to a member errors, or gets no response within watchdogMs
 *  - for members marked down: on a backoff timer ('timer' mode) or only once their group has
 *    no live member left ('exhausted' mode)
 *  - on request from the UI (HEALTH_RECHECK)
 */
import {
  PROBE_BASE_URL,
  monitoredProxyIds,
  checkedGroups,
  probeUrl,
  probeTarget,
  makeIsDown,
  backoffSeconds,
  healthSettings
} from '../common/health'

const STORAGE_KEY = 'proxyHealth'
const ALARM = 'proxmux-health'
const MIN_PROBE_GAP_MS = 10_000

let state = {} // proxyId -> { status: 'up'|'down', checkedAt, latencyMs?, error?, failures, nextProbeAt? }
let loading = null
let ctx = { config: null, active: false, reapply: async () => {}, firstHop: async () => null }
const inflight = new Map()
const lastProbeAt = new Map()

export function loadHealth() {
  if (!loading) {
    loading = chrome.storage.session
      .get(STORAGE_KEY)
      .then((r) => {
        state = (r && r[STORAGE_KEY]) || {}
      })
      .catch(() => {})
  }
  return loading
}

function save() {
  return chrome.storage.session.set({ [STORAGE_KEY]: state }).catch(() => {})
}

export function getHealthState() {
  return state
}

export function isDownFor(config) {
  return makeIsDown(config, state)
}

/**
 * Called after every apply with what is now active.
 * @param {object} next - { config, active, reapply, firstHop }
 */
export function setHealthContext(next) {
  ctx = { ...ctx, ...next }
  if (!ctx.config) return
  const monitored = monitoredProxyIds(ctx.config)
  let pruned = false
  for (const id of Object.keys(state)) {
    if (!monitored.has(id)) {
      delete state[id]
      pruned = true
    }
  }
  if (pruned) save()
  broadcast() // monitored set or active profile may have changed
  if (ctx.active) {
    // Members we have never checked (new groups, first run) get a first probe.
    for (const id of monitored) if (!state[id]) probe(id, 'first check')
  }
  scheduleAlarm()
}

function snapshot() {
  return {
    state,
    active: ctx.active,
    monitored: ctx.config ? [...monitoredProxyIds(ctx.config)] : []
  }
}

function broadcast() {
  chrome.runtime.sendMessage({ type: 'HEALTH_CHANGED', ...snapshot() }).catch(() => {})
}

// Firefox may retry a failed proxy request directly (network.proxy.failover_direct). Record
// which probes really went through a proxy so a direct answer is not mistaken for "up".
const probeViaProxy = new Map()
if (__FIREFOX__) {
  chrome.webRequest.onHeadersReceived.addListener(
    (d) => {
      if (probeTarget(d.url)) {
        probeViaProxy.set(d.url, !!d.proxyInfo && d.proxyInfo.type !== 'direct')
      }
    },
    { urls: [`${PROBE_BASE_URL}*`, `${PROBE_BASE_URL.replace('http:', 'https:')}*`] }
  )
}

/** Probe one proxy. Resolves when the result is recorded. */
export function probe(id, reason = 'manual') {
  if (!ctx.config || !ctx.active) return Promise.resolve()
  if (inflight.has(id)) return inflight.get(id)
  const forced = reason === 'manual' || reason === 'startup' || reason === 'wake'
  if (!forced && Date.now() - (lastProbeAt.get(id) || 0) < MIN_PROBE_GAP_MS) return Promise.resolve()
  lastProbeAt.set(id, Date.now())

  const run = (async () => {
    const { probeTimeoutMs } = healthSettings(ctx.config)
    const url = probeUrl(id)
    const t0 = Date.now()
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), probeTimeoutMs)
    let ok = false
    let error = null
    try {
      // Any HTTP answer means the proxy accepted and relayed the request.
      // no-cors: an opaque answer is enough, and it needs no host permission (optional on Firefox)
      await fetch(url, { mode: 'no-cors', cache: 'no-store', credentials: 'omit', signal: abort.signal })
      ok = true
      const via = probeViaProxy.get(url) ?? probeViaProxy.get(url.replace('http:', 'https:'))
      if (__FIREFOX__ && via === false) {
        ok = false
        error = 'answered directly, not through the proxy'
      }
    } catch (e) {
      error = e.name === 'AbortError' ? `no response within ${probeTimeoutMs} ms` : e.message || 'failed'
    } finally {
      clearTimeout(timer)
      probeViaProxy.delete(url)
      probeViaProxy.delete(url.replace('http:', 'https:'))
    }
    await record(id, ok, Date.now() - t0, error, reason)
  })().finally(() => inflight.delete(id))

  inflight.set(id, run)
  return run
}

async function record(id, ok, latencyMs, error, reason) {
  const prev = state[id] || {}
  const now = Date.now()
  const next = ok
    ? { status: 'up', checkedAt: now, latencyMs, failures: 0 }
    : { status: 'down', checkedAt: now, error, failures: (prev.failures || 0) + 1 }
  if (!ok) next.nextProbeAt = now + backoffSeconds(next.failures) * 1000
  state[id] = next
  await save()
  if (prev.status !== next.status) {
    console.log(`ProxMux: proxy ${id} is ${next.status} (${reason}${error ? `: ${error}` : ''})`)
    await ctx.reapply()
  }
  broadcast()
  scheduleAlarm()
}

export function probeAll(reason) {
  if (!ctx.config || !ctx.active) return Promise.resolve()
  return Promise.all([...monitoredProxyIds(ctx.config)].map((id) => probe(id, reason)))
}

/** Down members due for a re-probe under the current mode. */
function dueCandidates() {
  if (!ctx.config) return []
  const { reprobeDown } = healthSettings(ctx.config)
  const down = (id) => state[id]?.status === 'down'
  if (reprobeDown === 'exhausted') {
    const ids = new Set()
    for (const g of checkedGroups(ctx.config)) {
      const members = (g.proxies || []).filter((pid) => ctx.config.proxies?.[pid])
      if (members.length && members.every(down)) members.forEach((pid) => ids.add(pid))
    }
    return [...ids]
  }
  return [...monitoredProxyIds(ctx.config)].filter(down)
}

function scheduleAlarm() {
  const candidates = ctx.active ? dueCandidates() : []
  if (candidates.length === 0) {
    chrome.alarms.clear(ALARM).catch(() => {})
    return
  }
  const soonest = Math.min(...candidates.map((id) => state[id]?.nextProbeAt || Date.now()))
  // MV3 alarms fire no sooner than 30 s
  chrome.alarms.create(ALARM, { when: Math.max(soonest, Date.now() + 30_000) })
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM) return
  await loadHealth()
  const now = Date.now() + 1000
  const due = dueCandidates().filter((id) => (state[id]?.nextProbeAt || 0) <= now)
  await Promise.all(due.map((id) => probe(id, 'retry')))
  scheduleAlarm()
})

// Network-level events: re-check everything.
chrome.runtime.onStartup.addListener(async () => {
  await chrome.storage.session.remove(STORAGE_KEY).catch(() => {})
  state = {}
})
chrome.idle?.onStateChanged.addListener((s) => {
  if (s === 'active') loadHealth().then(() => probeAll('wake'))
})
globalThis.addEventListener?.('online', () => loadHealth().then(() => probeAll('online')))

// Traffic signals: an error, or no response within watchdogMs, on a request whose first hop is a
// monitored member triggers a probe of that member.
const watched = new Map() // requestId -> { timer, done, proxyId }

function settle(d) {
  const w = watched.get(d.requestId)
  if (w) {
    clearTimeout(w.timer)
    w.done = true
    watched.delete(d.requestId)
  }
  return w
}

chrome.webRequest.onBeforeRequest.addListener(
  (d) => {
    if (!ctx.active || !ctx.config || probeTarget(d.url)) return
    const entry = { timer: null, done: false, proxyId: null }
    watched.set(d.requestId, entry)
    Promise.resolve(ctx.firstHop(d.url))
      .then((proxyId) => {
        if (entry.done || !proxyId || !monitoredProxyIds(ctx.config).has(proxyId)) {
          if (!entry.done) watched.delete(d.requestId)
          return
        }
        entry.proxyId = proxyId
        const { watchdogMs } = healthSettings(ctx.config)
        entry.timer = setTimeout(() => {
          if (!entry.done) probe(proxyId, 'slow response')
        }, watchdogMs)
      })
      .catch(() => watched.delete(d.requestId))
  },
  { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }
)
chrome.webRequest.onResponseStarted.addListener(settle, { urls: ['<all_urls>'] })
chrome.webRequest.onBeforeRedirect.addListener(settle, { urls: ['<all_urls>'] })
chrome.webRequest.onCompleted.addListener(settle, { urls: ['<all_urls>'] })
chrome.webRequest.onErrorOccurred.addListener(
  (d) => {
    const w = settle(d)
    if (w && w.proxyId && !/ABORT/i.test(d.error || '')) probe(w.proxyId, `request error ${d.error}`)
  },
  { urls: ['<all_urls>'] }
)

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'HEALTH_GET') {
    loadHealth().then(() => sendResponse(snapshot()))
    return true
  }
  if (request.type === 'HEALTH_RECHECK') {
    loadHealth()
      .then(() => probeAll('manual'))
      .then(() => sendResponse(snapshot()))
    return true
  }
})
