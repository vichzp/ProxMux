/**
 * Routing compiler: turns a policy (or proxy group) into a browser-neutral routing table.
 *
 * The table is the single source of truth for routing semantics. Two back ends consume it:
 *  - pac.js prints it as a PAC script (Chromium: chrome.proxy.settings)
 *  - evaluate.js runs it directly per request (Firefox: proxy.onRequest)
 *
 * Shapes
 *  Hop       = { type: 'DIRECT' } | { type: 'PROXY'|'HTTPS'|'SOCKS'|'SOCKS5', host, port, proxyId? }
 *  Chain     = Hop[]                       (failover order; [] = nothing usable)
 *  Action    = { kind: 'chain', chain }    (same chain for every scheme)
 *            | { kind: 'proto', http, https, ftp, other }   (per-scheme chains, protocol overrides)
 *  Condition = { k: 'suffixExcl'|'suffix', domain }
 *            | { k: 'shExp', pattern }
 *            | { k: 'regex', pattern, on: 'url'|'host' }
 *            | { k: 'inNet', ip, mask }      (IPv4 CIDR)
 *            | { k: 'inNetEx', cidr }        (IPv6 CIDR or single address /128)
 *            | { k: 'hostEq', value }
 *  Entry     = { cond, action, inline }    (inline: printed as a one-line `if (...) return`)
 *  Section   = { name, entries }
 *  Table     = { sections, defaultAction }
 */
import { parseAutoProxyRules, convertAutoProxyToInternalRules } from '../autoproxy.js'
import { normalizeIp } from '../validation.js'
import * as ipaddr from 'ipaddr.js'

export const DIRECT = Object.freeze({ type: 'DIRECT' })

const PROTOCOLS = ['http', 'https', 'ftp']

function hopFor(scheme, host, port, proxyId) {
  const s = (scheme || 'http').toLowerCase()
  let type = 'PROXY'
  if (s === 'socks' || s === 'socks4') type = 'SOCKS'
  else if (s === 'socks5') type = 'SOCKS5'
  else if (s === 'https') type = 'HTTPS'
  const hop = { type, host, port }
  if (proxyId) hop.proxyId = proxyId
  return hop
}

function rejectHop(rejectConfig) {
  if (rejectConfig && rejectConfig.host && rejectConfig.port) {
    return { type: 'HTTPS', host: rejectConfig.host, port: rejectConfig.port }
  }
  return { type: 'HTTPS', host: '127.0.0.1', port: 443 }
}

function hasOverrides(proxy) {
  return !!(
    proxy &&
    proxy.overrides &&
    Object.values(proxy.overrides).some((o) => o.scheme !== 'default')
  )
}

/** Single proxy hop, honouring a per-protocol override. Missing proxy → DIRECT. */
export function singleHop(proxies, proxyId, protocol = null) {
  const proxy = proxies[proxyId]
  if (!proxy) return DIRECT
  if (
    protocol &&
    proxy.overrides &&
    proxy.overrides[protocol] &&
    proxy.overrides[protocol].scheme !== 'default'
  ) {
    const o = proxy.overrides[protocol]
    return hopFor(o.scheme, o.host, o.port, proxyId)
  }
  return hopFor(proxy.scheme, proxy.host, proxy.port, proxyId)
}

/** Failover chain for a group: members in order (missing ones dropped), then the fallback. */
export function groupChain(group, proxies, rejectConfig, protocol = null, isDown = null) {
  const members = (skipDown) => {
    const hops = []
    for (const pid of Array.isArray(group.proxies) ? group.proxies : []) {
      if (skipDown && isDown && isDown(pid)) continue
      const hop = singleHop(proxies, pid, protocol)
      if (hop.type !== 'DIRECT') hops.push(hop)
    }
    return hops
  }
  const fallbackType =
    group.fallbackEnabled === false ? 'none' : group.fallback ? group.fallback.type : 'direct'
  let chain = members(true)
  // With no fallback ('wait' or disabled) and every member down, keep trying the members
  // rather than leaving an empty chain, which browsers treat as DIRECT.
  if (chain.length === 0 && (fallbackType === 'wait' || fallbackType === 'none')) chain = members(false)
  if (fallbackType !== 'none') {
    if (fallbackType === 'reject') chain.push(rejectHop(rejectConfig))
    else if (fallbackType !== 'wait') chain.push(DIRECT)
  }
  return chain
}

function groupHasOverrides(group, proxies) {
  return !!(group.proxies && group.proxies.some((pid) => hasOverrides(proxies[pid])))
}

/**
 * Build the Action for a target id (direct, reject, group id or proxy id).
 * @param {object} ctx - { proxies, proxyGroups, rejectConfig, isDown? }
 */
export function actionFor(targetId, ctx) {
  const { proxies, proxyGroups, rejectConfig, isDown } = ctx
  const chainFor = (protocol) => {
    if (targetId === 'direct') return [DIRECT]
    if (targetId === 'reject') return [rejectHop(rejectConfig)]
    if (proxyGroups && proxyGroups[targetId]) {
      return groupChain(proxyGroups[targetId], proxies, rejectConfig, protocol, isDown)
    }
    return [singleHop(proxies, targetId, protocol)]
  }

  if (targetId === 'direct' || targetId === 'reject') {
    return { kind: 'chain', chain: chainFor(null) }
  }
  const useOverrides =
    proxyGroups && proxyGroups[targetId]
      ? groupHasOverrides(proxyGroups[targetId], proxies)
      : hasOverrides(proxies[targetId])
  if (!useOverrides) return { kind: 'chain', chain: chainFor(null) }

  const action = { kind: 'proto', other: chainFor(null) }
  for (const p of PROTOCOLS) action[p] = chainFor(p)
  return action
}

const cidrToNetmask = (cidr) => {
  const mask = parseInt(cidr)
  const octets = []
  for (let i = 0; i < 4; i++) {
    const bits = Math.max(0, Math.min(8, mask - i * 8))
    octets.push(256 - Math.pow(2, 8 - bits))
  }
  return octets.join('.')
}

/** Compile one rule into a Condition (null = rule produces no match). */
export function compileCondition(rule) {
  if (!rule.pattern) return null
  switch (rule.ruleType) {
    case 'wildcard': {
      const pattern = rule.pattern
      if (pattern.startsWith('**.')) return { k: 'suffixExcl', domain: pattern.substring(3) }
      if (pattern.startsWith('*.')) return { k: 'suffix', domain: pattern.substring(2) }
      if (pattern.startsWith('.')) return { k: 'suffix', domain: pattern.substring(1) }
      return { k: 'shExp', pattern }
    }
    case 'regex':
      return { k: 'regex', pattern: rule.pattern, on: rule.pattern.startsWith('^http') ? 'url' : 'host' }
    case 'ip': {
      if (rule.pattern.includes('/')) {
        try {
          const [ip] = ipaddr.parseCIDR(rule.pattern)
          if (ip.kind() === 'ipv6') return { k: 'inNetEx', cidr: rule.pattern }
          const [ipStr, cidrStr] = rule.pattern.split('/')
          return { k: 'inNet', ip: ipStr, mask: cidrToNetmask(cidrStr) }
        } catch {
          const [ip, cidr] = rule.pattern.split('/')
          return { k: 'inNet', ip, mask: cidrToNetmask(cidr) }
        }
      }
      try {
        const parsed = ipaddr.parse(rule.pattern)
        if (parsed.kind() === 'ipv6') {
          return { k: 'inNetEx', cidr: `${parsed.toNormalizedString()}/128` }
        }
      } catch {
        // not an IP literal: exact string match below
      }
      return { k: 'hostEq', value: normalizeIp(rule.pattern) }
    }
    default:
      return null
  }
}

function expandRuleset(rule) {
  const content = rule.ruleSet?.content || ''
  if (!content) return []
  try {
    return convertAutoProxyToInternalRules(parseAutoProxyRules(content))
  } catch (e) {
    console.error('Error parsing RuleSet:', e)
    return []
  }
}

/**
 * Compile an auto policy into a routing Table.
 * Arguments mirror generatePacScriptFromPolicy.
 */
export function compilePolicy(
  policy,
  proxies,
  rejectConfig = null,
  tempRules = [],
  rulePriority = ['reject', 'temp', 'normal'],
  proxyGroups = {},
  isDown = null
) {
  const ctx = { proxies: proxies || {}, proxyGroups: proxyGroups || {}, rejectConfig, isDown }
  const rules = policy.rules || []
  const rejectRules = policy.rejectRules || []
  const directAction = { kind: 'chain', chain: [DIRECT] }

  const push = (entries, cond, action, inline) => {
    if (cond) entries.push({ cond, action, inline })
  }

  const rejectSection = () => {
    if (rejectRules.length === 0) return null
    const entries = []
    const action = actionFor('reject', ctx)
    for (const rule of rejectRules) {
      if (rule.type === 'divider' || rule.valid === false) continue
      if (rule.ruleType === 'ruleset') {
        // Whitelist (@@) lines are ignored in reject rulesets
        for (const r of expandRuleset(rule).filter((r) => !r.isWhitelist)) {
          push(entries, compileCondition(r), action, true)
        }
        continue
      }
      push(entries, compileCondition(rule), action, true)
    }
    return { name: 'Reject Rules', entries }
  }

  const tempSection = () => {
    if (!tempRules || tempRules.length === 0) return null
    const entries = []
    for (const rule of tempRules) {
      if (rule.valid === false) continue
      const action = actionFor(rule.proxyId, ctx)
      if (rule.ruleType === 'ruleset') {
        // Whitelist (@@) lines are ignored in temporary rulesets
        for (const r of expandRuleset(rule).filter((r) => !r.isWhitelist)) {
          push(entries, compileCondition(r), action, false)
        }
        continue
      }
      push(entries, compileCondition(rule), action, false)
    }
    return { name: 'Temporary Rules', entries }
  }

  const normalSection = () => {
    if (rules.length === 0) return null
    const entries = []
    for (const rule of rules) {
      if (rule.type === 'divider' || rule.valid === false) continue
      const action = actionFor(rule.proxyId, ctx)
      if (rule.ruleType === 'ruleset') {
        const expanded = expandRuleset(rule)
        // Whitelist (@@) lines win over the ruleset's own proxy lines
        for (const r of expanded.filter((r) => r.isWhitelist)) {
          push(entries, compileCondition(r), directAction, true)
        }
        for (const r of expanded.filter((r) => !r.isWhitelist)) {
          push(entries, compileCondition(r), action, false)
        }
        continue
      }
      push(entries, compileCondition(rule), action, false)
    }
    return { name: 'Normal Rules', entries }
  }

  const builders = { reject: rejectSection, temp: tempSection, normal: normalSection }
  const sections = []
  for (const category of rulePriority) {
    const section = builders[category] && builders[category]()
    if (section) sections.push(section)
  }

  return { sections, defaultAction: actionFor(policy.defaultProfileId || 'direct', ctx) }
}

/** Compile a standalone proxy group profile into an Action. */
export function compileGroup(group, proxies, rejectConfig = null, isDown = null) {
  const p = proxies || {}
  const chainFor = (protocol) => groupChain(group, p, rejectConfig, protocol, isDown)
  if (!groupHasOverrides(group, p)) return { kind: 'chain', chain: chainFor(null) }
  const action = { kind: 'proto', other: chainFor(null) }
  for (const proto of PROTOCOLS) action[proto] = chainFor(proto)
  return action
}

/** Pick the chain an Action gives for a URL (mirrors the PAC scheme checks). */
export function chainForUrl(action, url) {
  if (action.kind === 'chain') return action.chain
  if (url.substring(0, 5) === 'http:') return action.http
  if (url.substring(0, 6) === 'https:') return action.https
  if (url.substring(0, 4) === 'ftp:') return action.ftp
  return action.other
}
