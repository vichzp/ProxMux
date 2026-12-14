import { DEFAULT_CONFIG } from '../config'
import { fetchRuleSetContent } from '../ruleset'
import { loadConfig, saveConfig } from './core'

export { splitForSyncStorage } from '../sync/chunks'
import { backendFor, loadBackendSettings } from '../sync/backends'
import { seal, open, FORMAT } from '../sync/envelope'

/**
 * Optimize config payload by stripping cached content.
 */
export function optimizePayload(config) {
  const stripRuleSetContent = (rules) => {
    if (!Array.isArray(rules)) return
    rules.forEach((rule) => {
      if (rule.ruleType === 'ruleset' && rule.ruleSet) {
        delete rule.ruleSet.content
      }
    })
  }

  if (config.policies) {
    Object.values(config.policies).forEach((policy) => {
      stripRuleSetContent(policy.rules)
      stripRuleSetContent(policy.rejectRules)
    })
  }
  if (config.pacs) {
    Object.values(config.pacs).forEach((pac) => {
      if (pac.mode === 'remote') {
        delete pac.script
      }
    })
  }
}

/**
 * Hydrate remote resources into the config.
 */
export async function hydrateConfig(config) {
  const localConfig = await loadConfig().catch(() => null)
  const promises = []

  const findLocalRulesetCache = (url) => {
    if (!localConfig?.policies) return null
    for (const policy of Object.values(localConfig.policies)) {
      const candidates = [...(policy.rules || []), ...(policy.rejectRules || [])]
      const match = candidates.find(
        (r) => r.ruleType === 'ruleset' && r.pattern === url && r.ruleSet?.content
      )
      if (match) return match.ruleSet
    }
    return null
  }

  const hydrateRuleList = (rules) => {
    if (!Array.isArray(rules)) return
    rules.forEach((rule) => {
      if (
        rule.ruleType === 'ruleset' &&
        rule.pattern &&
        rule.pattern.trim() &&
        (!rule.ruleSet || !rule.ruleSet.content)
      ) {
        const url = rule.pattern.trim()
        if (!rule.ruleSet) rule.ruleSet = {}
        promises.push(
          fetchRuleSetContent(url).then((result) => {
            if (!result.fetchError) {
              rule.ruleSet.content = result.content
              rule.ruleSet.fetchError = null
              rule.ruleSet.lastUpdated = result.lastUpdated
            } else {
              rule.ruleSet.fetchError = result.fetchError
              const foundCache = findLocalRulesetCache(url)
              if (foundCache) {
                rule.ruleSet.content = foundCache.content
                rule.ruleSet.lastUpdated = foundCache.lastUpdated
              }
            }
            rule.ruleSet.url = url
            rule.ruleSet.lastFetched = result.lastFetched
          })
        )
      }
    })
  }

  if (config.policies) {
    Object.values(config.policies).forEach((policy) => {
      hydrateRuleList(policy.rules)
      hydrateRuleList(policy.rejectRules)
    })
  }
  if (config.pacs) {
    Object.values(config.pacs).forEach((pac) => {
      if (pac.mode === 'remote' && pac.url && !pac.script) {
        promises.push(
          fetch(pac.url)
            .then((res) => res.text())
            .then((text) => {
              pac.script = text
            })
            .catch(() => {})
        )
      }
    })
  }
  if (promises.length > 0) await Promise.allSettled(promises)
}

/**
 * Trigger Auto Sync if enabled.
 */
export async function triggerAutoSync(config) {
  if (config.sync && config.sync.enabled) {
    // Load the latest local config to get updated version and timestamp
    const latestConfig = await loadConfig()
    try {
      await syncToCloud(latestConfig)
    } catch (e) {
      if (e.message === 'SYNC_CONFLICT') {
        console.warn(
          'Auto Sync aborted due to conflict. Disabling auto-sync to prevent data overwrite.'
        )
        config.sync.enabled = false
        // Save the disabled state immediately without triggering another sync
        await saveConfig(config, true, true)

        // Notify the user via Chrome Notifications
        try {
          chrome.notifications.create('oasis-sync-conflict', {
            type: 'basic',
            iconUrl: chrome.runtime.getURL('icons/128.png'),
            title: chrome.i18n.getMessage('titleSyncConflict') || 'Sync Conflict Detected',
            message:
              chrome.i18n.getMessage('msgSyncConflictStatus') ||
              'Automatic sync was disabled to prevent overwriting cloud data. Please resolve the conflict in settings.'
          })
        } catch (notifErr) {
          console.error('Failed to show notification', notifErr)
        }
      } else {
        console.error('Auto sync failed:', e)
      }
    }
  }
}

function deviceLabel() {
  const ua = globalThis.navigator?.userAgent || ''
  const browser = /Firefox\//.test(ua) ? 'Firefox' : /Edg\//.test(ua) ? 'Edge' : /Vivaldi/.test(ua) ? 'Vivaldi' : 'Chrome'
  const os = /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? `${browser} on ${os}` : browser
}

/**
 * Read what the configured backend holds.
 * @returns {Promise<{meta, payload, etag} | null>} payload is null when it can't be decrypted
 *   (meta.locked = true); throws on network/backend errors.
 */
export async function readCloud(settings = null) {
  const s = settings || (await loadBackendSettings())
  const stored = await backendFor(s).read()
  if (!stored) return null
  let parsed
  try {
    parsed = JSON.parse(stored.text)
  } catch {
    throw new Error('Sync data is corrupt')
  }
  if (!parsed || parsed.format !== FORMAT) {
    // Oasis-era browser sync: the raw config JSON
    return {
      meta: { version: parsed.version || 0, timestamp: parsed.updatedAt },
      payload: parsed,
      etag: stored.etag
    }
  }
  try {
    const { meta, payload } = await open(stored.text, s.passphrase || '')
    return { meta, payload, etag: stored.etag }
  } catch (e) {
    if (e.message !== 'SYNC_PASSPHRASE') throw e
    return { meta: { ...(parsed.meta || {}), locked: true }, payload: null, etag: stored.etag }
  }
}

/**
 * Sync Local Config to Cloud (the configured backend).
 */
export async function syncToCloud(config, force = false) {
  const payload = JSON.parse(JSON.stringify(config))
  const currentVersion = payload.version || 1

  if (payload.sync) delete payload.sync
  if (payload.activeProfileId) delete payload.activeProfileId
  optimizePayload(payload)

  try {
    const settings = await loadBackendSettings()
    const backend = backendFor(settings)
    const current = await readCloud(settings)

    if (!force && current) {
      const cloudVersion = current.meta.version || 0
      const localState = await chrome.storage.local.get('sync_state')
      let lastSyncedVersion = localState.sync_state?.lastSyncedVersion ?? -1

      // Migration edge case: local device has data, cloud has data, but local never recorded
      // lastSyncedVersion. If local is at least the cloud version, treat local as the master.
      if (lastSyncedVersion === -1) {
        lastSyncedVersion = currentVersion >= cloudVersion || cloudVersion === 0 ? cloudVersion : 0
      }
      // Cloud moved on since this device last synced: conflict
      if (cloudVersion > lastSyncedVersion) throw new Error('SYNC_CONFLICT')
    }

    const meta = {
      version: currentVersion,
      timestamp: payload.updatedAt || Date.now(),
      device: deviceLabel()
    }
    const text = await seal(payload, meta, settings.passphrase || '')
    // ifMatch guards against a write from another device between our read and this write
    // (null = expect nothing stored; undefined = the backend gave no tag, so skip the check)
    await backend.write(text, force ? {} : { ifMatch: current ? (current.etag ?? undefined) : null })

    await chrome.storage.local.set({ sync_state: { lastSyncedVersion: currentVersion } })
  } catch (e) {
    if (e.message !== 'SYNC_CONFLICT') console.error('Failed to sync to cloud:', e)
    throw e
  }
}

/**
 * Sync Cloud Config to Local.
 */
export async function syncFromCloud(force = false) {
  try {
    const local = await loadConfig()
    if (!force && (!local.sync || !local.sync.enabled)) return false

    const cloud = await readCloud()
    if (!cloud || !cloud.payload) {
      if (cloud?.meta?.locked) console.warn('ProxMux: cloud data is encrypted; set the sync passphrase to pull it')
      return false
    }
    const cloudConfig = cloud.payload
    const uniqueVersion = cloud.meta.version || cloudConfig.version || 0

    if (!cloudConfig) return false

    const localVer = local.version || 1
    if (force || uniqueVersion > localVer) {
      const syncEnabled = local.sync.enabled
      const localActiveProfileId = local.activeProfileId

      const newConfig = JSON.parse(JSON.stringify(DEFAULT_CONFIG))
      Object.assign(newConfig, cloudConfig)
      
      if (!newConfig.sync) newConfig.sync = {}
      newConfig.sync.enabled = syncEnabled

      const profileExists = (profileId) => {
        if (!profileId) return false
        if (profileId === 'direct' || profileId === 'system' || profileId === 'reject') return true
        if (newConfig.proxies && newConfig.proxies[profileId]) return true
        if (newConfig.proxyGroups && newConfig.proxyGroups[profileId]) return true
        if (newConfig.pacs && newConfig.pacs[profileId]) return true
        if (newConfig.policies && newConfig.policies[profileId]) return true
        return false
      }

      if (profileExists(localActiveProfileId)) {
        newConfig.activeProfileId = localActiveProfileId
      } else {
        newConfig.activeProfileId = 'direct'
      }

      await hydrateConfig(newConfig)
      await saveConfig(newConfig, true)

      // Update local last synced version to match the newly pulled cloud version
      await chrome.storage.local.set({ sync_state: { lastSyncedVersion: uniqueVersion } })

      return true
    }
    return false
  } catch (e) {
    console.error('Failed to sync from cloud:', e)
    return false
  }
}

/**
 * Clear Cloud Configuration.
 */
export async function clearCloudConfig() {
  try {
    await backendFor(await loadBackendSettings()).remove()
  } catch (e) {
    console.error('Failed to clear cloud config:', e)
    throw e
  }
}
