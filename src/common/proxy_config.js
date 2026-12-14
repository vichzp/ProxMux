import { generatePacScriptFromPolicy, generatePacScriptForGroup } from './pac'

/**
 * Generate Chrome Proxy Config object for a given profile.
 * @param {object} profile - The profile object (proxy, pac, or policy).
 * @param {object} config - The full configuration object (needed for resolving references).
 * @param {object} [opts] - { isDown?: (proxyId) => boolean, probes?: [{proxyId, hop}] } for health-checked groups
 * @returns {object|null} - The proxy config object compatible with chrome.proxy.settings, or null if invalid.
 */
export function createProxyConfig(profile, config, opts = {}) {
  if (!profile) return null

  const proxyConfig = {}

  // Improve type detection
  let profileType = profile.type || 'unknown'
  if (profileType === 'unknown') {
    if (profile.url !== undefined && !profile.rules) {
      profileType = 'pac'
    } else if (profile.rules || profile.defaultProfileId) {
      profileType = 'policy'
    }
  }

  if (profile.type === 'system' || profile.type === 'direct') {
    proxyConfig.mode = profile.type
  } else if (profile.type === 'reject') {
    // Reject Mode -> Point to localhost:65535 or similar
    proxyConfig.mode = 'fixed_servers'
    proxyConfig.rules = {
      singleProxy: {
        host: profile.host || '127.0.0.1',
        port: profile.port || 65535,
        scheme: 'http'
      }
    }
  } else if (profile.type === 'server') {
    // Fixed Proxy
    proxyConfig.mode = 'fixed_servers'
    proxyConfig.rules = {
      singleProxy: {
        host: profile.host,
        port: profile.port,
        scheme: profile.scheme || 'http'
      }
    }
  } else if (profile.url !== undefined && !profile.rules) {
    // PAC Script
    proxyConfig.mode = 'pac_script'

    // Use cached script content for both manual and remote modes
    // If remote PAC hasn't been fetched yet, script might be empty -> Fallback to DIRECT
    const scriptContent =
      profile.script || 'function FindProxyForURL(url, host) { return "DIRECT"; }'

    proxyConfig.pacScript = {
      data: scriptContent
    }
  } else if (profile.rules || profile.defaultProfileId) {
    // Auto Policy
    // Generate PAC script from rules
    const pacScriptData = generatePacScriptFromPolicy(
      profile,
      config.proxies || {},
      config.reject,
      profile.tempRules,
      config.rulePriority,
      config.proxyGroups || {},
      opts.isDown || null,
      opts.probes || null
    )
    proxyConfig.mode = 'pac_script'
    proxyConfig.pacScript = {
      data: pacScriptData
    }
  } else if (profile.type === 'group') {
    // Proxy Group (Failover)
    const pacScriptData = generatePacScriptForGroup(
      profile,
      config.proxies || {},
      config.reject,
      opts.isDown || null,
      opts.probes || null
    )
    proxyConfig.mode = 'pac_script'
    proxyConfig.pacScript = {
      data: pacScriptData
    }
  } else {
    // Fallback
    proxyConfig.mode = 'system'
  }

  return proxyConfig
}

/**
 * Collect authentication credentials for a profile and everything it can route through.
 *
 * Every configured proxy with credentials is included, not just those a policy names directly:
 * group members (including members reached through a policy rule), temporary rules and
 * health-check probes all need them, and the browser only uses an entry when that exact
 * proxy challenges.
 * @param {object} profile - The active profile object.
 * @param {object} config - The full configuration object.
 * @returns {object} - Map of "host:port" -> { username, password }
 */
export function collectProxyCredentials(profile, config) {
  const proxyAuthMap = {}
  const add = (proxy) => {
    if (proxy && proxy.auth && proxy.auth.username && proxy.host && proxy.port) {
      proxyAuthMap[`${proxy.host}:${proxy.port}`] = {
        username: proxy.auth.username,
        password: proxy.auth.password || ''
      }
    }
  }
  if (profile && profile.type === 'server') add(profile)
  Object.values((config && config.proxies) || {}).forEach(add)
  return proxyAuthMap
}
