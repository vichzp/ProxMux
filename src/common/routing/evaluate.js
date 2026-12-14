/**
 * Direct evaluator for routing Tables (see compile.js): the Firefox back end, and the reference
 * semantics that the PAC printer must agree with (checked by routing parity tests).
 *
 * PAC helpers are reproduced here: dnsDomainIs, shExpMatch, isInNet, isInNetEx.
 */
import * as ipaddr from 'ipaddr.js'
import { chainForUrl } from './compile.js'

const globCache = new Map()
function globToRegExp(pattern) {
  let re = globCache.get(pattern)
  if (!re) {
    const src = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
    re = new RegExp(`^${src}$`)
    globCache.set(pattern, re)
  }
  return re
}

const regexCache = new Map()
function cachedRegExp(pattern) {
  let re = regexCache.get(pattern)
  if (re === undefined) {
    try {
      re = new RegExp(pattern)
    } catch {
      re = null // invalid pattern never matches (a PAC script would throw instead)
    }
    regexCache.set(pattern, re)
  }
  return re
}

/** host without IPv6 brackets */
export function stripBrackets(host) {
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
}

function parseIp(s) {
  try {
    return ipaddr.parse(s)
  } catch {
    return null
  }
}

function needsDns(cond, host) {
  return (cond.k === 'inNet' || cond.k === 'inNetEx') && !parseIp(host)
}

function matchIp(cond, ips) {
  for (const addr of ips) {
    const ip = parseIp(addr)
    if (!ip) continue
    try {
      if (cond.k === 'inNet') {
        if (ip.kind() !== 'ipv4') continue
        const net = ipaddr.parse(cond.ip)
        const mask = ipaddr.parse(cond.mask)
        const a = ip.toByteArray()
        const n = net.toByteArray()
        const m = mask.toByteArray()
        if (a.every((b, i) => (b & m[i]) === (n[i] & m[i]))) return true
      } else {
        const [net, bits] = ipaddr.parseCIDR(cond.cidr)
        if (ip.kind() === net.kind() && ip.match(net, bits)) return true
      }
    } catch {
      // malformed rule: no match
    }
  }
  return false
}

/**
 * Test one Condition. `ips` is the resolved address list for host (only needed for IP rules).
 */
export function testCondition(cond, url, host, ips = []) {
  switch (cond.k) {
    case 'suffixExcl':
      return host.endsWith(`.${cond.domain}`) && host !== cond.domain
    case 'suffix':
      return host.endsWith(`.${cond.domain}`) || host === cond.domain
    case 'shExp':
      return globToRegExp(cond.pattern).test(host)
    case 'regex': {
      const re = cachedRegExp(cond.pattern)
      return !!re && re.test(cond.on === 'url' ? url : host)
    }
    case 'inNet':
    case 'inNetEx':
      return matchIp(cond, parseIp(host) ? [host] : ips)
    case 'hostEq':
      return host === cond.value
    default:
      return false
  }
}

/**
 * Chromium hands PAC scripts only scheme://host:port/ for secure schemes; do the same so URL
 * regex rules behave identically on Firefox.
 */
export function pacVisibleUrl(rawUrl) {
  try {
    const u = new URL(rawUrl)
    if (u.protocol === 'https:' || u.protocol === 'wss:') return `${u.protocol}//${u.host}/`
    return rawUrl
  } catch {
    return rawUrl
  }
}

/**
 * Resolve the failover chain for a request against a policy Table.
 * @param {object} table - from compilePolicy
 * @param {string} rawUrl
 * @param {object} [opts] - { resolve: async (host) => string[] } for IP rules on hostnames
 * @returns {Promise<Hop[]>}
 */
export async function evaluatePolicy(table, rawUrl, opts = {}) {
  const url = pacVisibleUrl(rawUrl)
  let host
  try {
    host = stripBrackets(new URL(rawUrl).hostname).toLowerCase()
  } catch {
    return chainForUrl(table.defaultAction, url)
  }

  let ips = null
  for (const section of table.sections) {
    for (const { cond, action } of section.entries) {
      if (needsDns(cond, host) && ips === null) {
        ips = opts.resolve ? await opts.resolve(host).catch(() => []) : []
      }
      if (testCondition(cond, url, host, ips || [])) return chainForUrl(action, url)
    }
  }
  return chainForUrl(table.defaultAction, url)
}
