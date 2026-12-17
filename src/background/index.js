// Must stay the first import: registers Firefox's proxy.onRequest before anything else runs
import { applyFirefoxProfile, resetFirefoxProxy } from './firefoxProxy'
import { DEFAULT_CONFIG } from '../common/config'
import { hasAllSitesAccess } from '../common/hostAccess'
import { loadConfig, saveConfig, syncFromCloud } from '../common/storage'
import { loadBackendSettings } from '../common/sync/backends'
import './remoteSync'
import { createProxyConfig, collectProxyCredentials } from '../common/proxy_config'
import { loadHealth, isDownFor, setHealthContext } from './health'
import { monitoredProxyIds } from '../common/health'
import { compilePolicy, compileGroup, singleHop, chainForUrl } from '../common/routing/compile'
import { evaluatePolicy, pacVisibleUrl } from '../common/routing/evaluate'

// Domain-specific modules
import { updateMonitoringState } from './monitoring'
import './requestMonitor'
import { updateContextMenus } from './contextMenu'
import {
  checkUpdates,
  setupUpdateAlarm,
  getUpdateTargets
} from './updater'

// Store proxy authentication credentials
// Map structure: "host:port" -> { username, password }
let proxyAuthMap = {}

async function resetToSystem() {
  if (__FIREFOX__) resetFirefoxProxy()
  else await chrome.proxy.settings.set({ value: { mode: 'system' }, scope: 'regular' })
}

// Initialize on install
chrome.runtime.onInstalled.addListener(async (details) => {
  const config = await loadConfig()

  const stored = await chrome.storage.local.get('config')
  if (!stored.config) {
    await saveConfig(DEFAULT_CONFIG)
    console.log('Oasis: Initialized default configuration.')
  }

  // Apply settings immediately
  await applyProxySettings(config)
  await updateContextMenus(config)
  await updateMonitoringState()


  // Open changelog on install or update
  // ProxMux keeps one changelog (GitHub releases) for all languages
  const targetUrl = 'https://github.com/vichzp/ProxMux/releases'

  if (details.reason === 'install' || details.reason === 'update') {
    if (import.meta.env.MODE !== 'development') {
      chrome.tabs.create({ url: targetUrl })
    }
  }

  // Open options page on first install
  if (details.reason === 'install') {
    chrome.runtime.openOptionsPage()
  }
})

// Listen for startup
chrome.runtime.onStartup.addListener(async () => {
  const config = await loadConfig()
  let synced = false
  if (config.sync && config.sync.enabled) {
    console.log('Oasis: Checking cloud sync on startup...')
    synced = await syncFromCloud()
  }

  if (!synced) {
    await applyProxySettings(config)
    await updateContextMenus(config)
    await updateMonitoringState()
  }

  // Ensure update alarm is scheduled
  const finalConfig = synced ? await loadConfig() : config
  if (finalConfig.update && finalConfig.update.interval !== undefined) {
    setupUpdateAlarm(finalConfig.update.interval)
  }
})

// Listen for configuration changes
chrome.storage.onChanged.addListener(async (changes, area) => {
  const meaningfulKeys = ['config', 'proxies', 'pacs', 'policies', 'system', 'direct', 'reject']
  const hasChange = meaningfulKeys.some((key) => changes[key])

  if (area === 'local' && hasChange) {
    console.log('Oasis: Config changed, re-applying settings...')
    const config = await loadConfig()

    // 0. Update Alarms only if interval changed
    if (changes.config && changes.config.newValue && changes.config.oldValue) {
      const newInterval = changes.config.newValue.update?.interval
      const oldInterval = changes.config.oldValue.update?.interval
      if (newInterval !== oldInterval && newInterval !== undefined) {
        setupUpdateAlarm(newInterval)
      }
    } else if (changes.config && changes.config.newValue && !changes.config.oldValue) {
      // First time config load or something weird, safe to set up
      const newInterval = changes.config.newValue.update?.interval
      if (newInterval !== undefined) setupUpdateAlarm(newInterval)
    }

    // 1. Re-apply Proxy Settings
    await applyProxySettings(config)

    // 2. Clear temporary rules on profile switch
    if (changes.config && changes.config.newValue && changes.config.oldValue) {
      if (changes.config.newValue.activeProfileId !== changes.config.oldValue.activeProfileId) {
        await chrome.storage.session.remove('tempRules')
        console.log('Oasis: Active profile changed, cleared temporary rules.')
      }
    }

    // 3. Update Monitoring State
    await updateMonitoringState()

    // 4. Update Context Menus
    await updateContextMenus(config)
  }

  if (area === 'session' && changes.tempRules) {
    console.log('Oasis: Temp rules changed, re-applying settings...')
    const config = await loadConfig()
    await applyProxySettings(config)
  }

  if (area === 'sync' && changes.sync_meta) {
    if ((await loadBackendSettings()).type !== 'browser') return
    console.log('ProxMux: browser sync data changed, pulling...')
    await syncFromCloud()
  }
})

/**
 * Apply proxy settings based on configuration.
 */
async function applyProxySettings(config) {
  const activeId = config.activeProfileId
  let profile = null

  // 1. Check Singletons
  if (activeId === 'system') profile = config.system
  else if (activeId === 'direct') profile = config.direct
  else if (activeId === 'reject') profile = config.reject

  // 2. Check Maps (Proxies, PACs, Policies)
  if (!profile && config.proxies) {
    profile = config.proxies[activeId]
  }
  if (!profile && config.pacs) {
    profile = config.pacs[activeId]
  }
  if (!profile && config.policies) {
    profile = config.policies[activeId]
  }

  if (!profile) {
    console.warn(`Oasis: Active profile '${activeId}' not found. Falling back to system.`)
    await resetToSystem()
    return
  }

  // Checking if it's an Auto Policy
  if (profile.rules || profile.defaultProfileId) {
    try {
      const sessionData = await chrome.storage.session.get('tempRules')
      if (sessionData && sessionData.tempRules) {
        profile.tempRules = sessionData.tempRules
        console.log(`Oasis: Injected ${profile.tempRules.length} temporary rules into policy.`)
      }
    } catch (e) {
      console.warn('Oasis: Failed to load temporary rules:', e)
    }
  }

  // Health-checked groups only matter for profiles that route through groups.
  await loadHealth()
  const routesThroughGroups = !!(profile.rules || profile.defaultProfileId || profile.type === 'group')
  const isDown = isDownFor(config)
  const probes =
    !__FIREFOX__ && routesThroughGroups
      ? [...monitoredProxyIds(config)].map((proxyId) => ({
          proxyId,
          hop: singleHop(config.proxies, proxyId)
        }))
      : null

  const proxyConfig = createProxyConfig(profile, config, { isDown, probes })
  console.log(`Oasis: Applying profile '${activeId}'`)

  try {
    if (!proxyConfig) {
      console.warn('Oasis: Generated proxy config is invalid. Falling back to system.')
      await resetToSystem()
      return
    }

    // Store authentication credentials
    proxyAuthMap = collectProxyCredentials(profile, config)

    const credCount = Object.keys(proxyAuthMap).length
    if (credCount > 0) {
      console.log(`Oasis: Configured authentication for ${credCount} proxy server(s)`)
    }

    if (__FIREFOX__) {
      applyFirefoxProfile(profile, config, proxyAuthMap, { isDown })
    } else {
      await chrome.proxy.settings.set({ value: proxyConfig, scope: 'regular' })
    }
    console.log('Oasis: Proxy settings applied successfully.', proxyConfig)

    setHealthContext({
      config,
      active: routesThroughGroups,
      reapply: async () => applyProxySettings(await loadConfig()),
      firstHop: firstHopResolver(profile, config, isDown)
    })

    // Update Extension Badge
    const name = profile.name || profile.label || profile.id
    const shortName = name.length > 3 ? name.substring(0, 3) + '..' : name
    const color = profile.color || '#4b5563'

    await chrome.action.setBadgeText({ text: shortName })
    await chrome.action.setBadgeBackgroundColor({ color: color })

    // Firefox MV3 treats host permissions as optional: without them proxy.onRequest never
    // fires and nothing is proxied. Flag it on the badge until the user grants access.
    if (__FIREFOX__) {
      if (await hasAllSitesAccess()) {
        await chrome.action.setTitle({ title: chrome.i18n.getMessage('extName') })
      } else {
        console.warn('ProxMux: host permission not granted; requests are not being routed')
        await chrome.action.setBadgeText({ text: '!' })
        await chrome.action.setBadgeBackgroundColor({ color: '#dc2626' })
        await chrome.action.setTitle({ title: 'ProxMux needs access to all sites to route traffic' })
      }
    }
  } catch (err) {
    console.error('Oasis: Failed to apply proxy settings:', err)
  }
}

// Proxy authentication handler.
//
// The MV3 service worker (Chromium) and event page (Firefox) are stopped when idle, and the
// in-memory credential map starts empty when they wake. The first proxy challenge after a
// browser start or an idle wake often arrives before any apply has run, so a synchronous
// lookup missed and the browser showed its own login prompt. Look credentials up
// asynchronously, loading them from storage when the map is empty.
const authAttempts = new Map() // requestId -> attempts, so wrong credentials can't loop

async function credentialsFor(details) {
  if (!details.isProxy || !details.challenger) return null
  const attempts = (authAttempts.get(details.requestId) || 0) + 1
  authAttempts.set(details.requestId, attempts)
  if (attempts > 2) return null // rejected twice: let the browser ask the user
  if (authAttempts.size > 500) authAttempts.clear()

  const key = `${details.challenger.host}:${details.challenger.port}`
  if (!proxyAuthMap[key]) {
    const config = await loadConfig()
    proxyAuthMap = { ...collectProxyCredentials(null, config), ...proxyAuthMap }
  }
  return proxyAuthMap[key] || null
}

if (__FIREFOX__) {
  // Firefox: a blocking listener may return a Promise.
  chrome.webRequest.onAuthRequired.addListener(
    async (details) => {
      const credentials = await credentialsFor(details).catch(() => null)
      return credentials ? { authCredentials: credentials } : {}
    },
    { urls: ['<all_urls>'] },
    ['blocking']
  )
} else {
  // Chromium: asyncBlocking (webRequestAuthProvider) hands us a callback instead.
  chrome.webRequest.onAuthRequired.addListener(
    (details, callback) => {
      credentialsFor(details)
        .catch(() => null)
        .then((credentials) => callback(credentials ? { authCredentials: credentials } : {}))
    },
    { urls: ['<all_urls>'] },
    ['asyncBlocking']
  )
}

// Listen for messages
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'FETCH_URL') {
    fetch(request.url)
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return response.text()
      })
      .then((text) => sendResponse({ success: true, text }))
      .catch((error) => sendResponse({ success: false, error: error.message }))
    return true
  }
  if (request.type === 'FETCH_RULESET') {
    fetch(request.url)
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return response.text()
      })
      .then((content) => sendResponse({ success: true, content }))
      .catch((error) => sendResponse({ success: false, error: error.message }))
    return true
  }
  if (request.type === 'TRIGGER_UPDATE') {
    loadConfig().then(config => {
      const targets = getUpdateTargets(config)
      sendResponse({ success: true, targets })

      // Detach the actual update sweep so the response can return immediately
      checkUpdates(true, (item) => {
        chrome.runtime.sendMessage({ type: 'UPDATE_ITEM_STATUS', item }).catch(() => {})
      })
        .then(({ changed, errors }) => {
          chrome.runtime.sendMessage({ type: 'UPDATE_ALL_DONE', success: true, changed, errors }).catch(() => {})
        })
        .catch((error) => {
          chrome.runtime.sendMessage({ type: 'UPDATE_ALL_DONE', success: false, error: error.message }).catch(() => {})
        })
    }).catch(error => {
      sendResponse({ success: false, error: `Config load failed: ${error.message}` })
    })
    return true
  }
  if (request.type === 'APPLY_TEMP_RULES') {
    // Write the new tempRules and immediately apply proxy settings,
    // then ACK — caller can await this message to guarantee the PAC
    // script is in effect before the next tab navigation.
    ;(async () => {
      try {
        await chrome.storage.session.set({ tempRules: request.rules })
        const config = await loadConfig()
        await applyProxySettings(config)
        sendResponse({ success: true })
      } catch (e) {
        sendResponse({ success: false, error: e.message })
      }
    })()
    return true // keep message channel open for async response
  }
})

// The Request Monitor initializes on import

// Firefox event pages can be unloaded and woken without onStartup/onInstalled, and the
// onRequest listener waits for routing state, so rebuild it every time this script loads.
if (__FIREFOX__) {
  loadConfig()
    .then((config) => applyProxySettings(config))
    .catch((e) => {
      console.error('ProxMux: initial proxy apply failed; using system settings', e)
      resetFirefoxProxy()
    })
}

// Re-check the Firefox host-permission badge when the user grants or revokes access.
if (__FIREFOX__) {
  const reapply = () => loadConfig().then((config) => applyProxySettings(config))
  chrome.permissions.onAdded.addListener(reapply)
  chrome.permissions.onRemoved.addListener(reapply)
}

/**
 * Which proxy a request will try first under the active profile (health watchdog uses this).
 * IP rules on hostnames are not resolved here, so those requests may be attributed to the default.
 */
function firstHopResolver(profile, config, isDown) {
  if (profile.rules || profile.defaultProfileId) {
    const table = compilePolicy(
      profile,
      config.proxies || {},
      config.reject,
      profile.tempRules,
      config.rulePriority,
      config.proxyGroups || {},
      isDown
    )
    return async (url) => (await evaluatePolicy(table, url))[0]?.proxyId || null
  }
  if (profile.type === 'group') {
    const action = compileGroup(profile, config.proxies || {}, config.reject, isDown)
    return async (url) => chainForUrl(action, pacVisibleUrl(url))[0]?.proxyId || null
  }
  return async () => null
}
