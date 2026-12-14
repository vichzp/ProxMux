/**
 * Parity tests for the routing compiler:
 *  1. The PAC printer reproduces the pre-refactor generator byte for byte.
 *  2. Running the generated PAC (with PAC helper shims) and evaluating the table directly
 *     pick the same chain for a corpus of URLs. This is what keeps Firefox (direct evaluation)
 *     and Chromium (PAC) routing identically.
 */
import { describe, it, expect } from 'vitest'
import * as ipaddr from 'ipaddr.js'
import { generatePacScriptFromPolicy, generatePacScriptForGroup, formatChain } from '../../pac'
import {
  generatePacScriptFromPolicy as legacyPolicy,
  generatePacScriptForGroup as legacyGroup
} from '../../__tests__/legacy/pac_legacy.js'
import { compilePolicy, compileGroup, chainForUrl } from '../compile'
import { evaluatePolicy, pacVisibleUrl } from '../evaluate'

const stripStamp = (s) => s.replace(/\/\/ Generated on: .*\n/, '')

const proxies = {
  http1: { id: 'http1', type: 'server', scheme: 'http', host: '10.0.0.1', port: 3128 },
  socks5: { id: 'socks5', type: 'server', scheme: 'socks5', host: 'socks.example.net', port: 1080 },
  socks4: { id: 'socks4', type: 'server', scheme: 'socks4', host: '10.0.0.4', port: 1081 },
  https1: { id: 'https1', type: 'server', scheme: 'https', host: 'secure.example.net', port: 443 },
  over: {
    id: 'over',
    type: 'server',
    scheme: 'http',
    host: '10.0.0.9',
    port: 8080,
    overrides: {
      https: { scheme: 'socks5', host: '10.0.0.9', port: 1080 },
      ftp: { scheme: 'default' }
    }
  }
}

const proxyGroups = {
  g1: { id: 'g1', proxies: ['socks5', 'http1', 'missing'], fallback: { type: 'direct' } },
  gReject: { id: 'gReject', proxies: ['socks4'], fallback: { type: 'reject' } },
  gWait: { id: 'gWait', proxies: ['http1'], fallback: { type: 'wait' } },
  gNoFb: { id: 'gNoFb', proxies: ['https1'], fallbackEnabled: false },
  gOver: { id: 'gOver', proxies: ['over', 'http1'] }
}

const rejectConfig = { host: '127.0.0.1', port: 65535 }

const policy = {
  defaultProfileId: 'g1',
  rejectRules: [
    { ruleType: 'wildcard', pattern: '*.ads.example' },
    { ruleType: 'ruleset', ruleSet: { content: '||tracker.example\n@@||ok-tracker.example' } },
    { type: 'divider' }
  ],
  rules: [
    { ruleType: 'wildcard', pattern: '**.internal.corp', proxyId: 'direct' },
    { ruleType: 'wildcard', pattern: '.github.com', proxyId: 'socks5' },
    { ruleType: 'wildcard', pattern: 'git?.gitlab.*', proxyId: 'http1' },
    { ruleType: 'wildcard', pattern: 'foo.example', proxyId: 'gReject', valid: false },
    { ruleType: 'regex', pattern: '^https?://video\\.example/.*', proxyId: 'over' },
    { ruleType: 'regex', pattern: '(^|\\.)cdn\\d+\\.example$', proxyId: 'gOver' },
    { ruleType: 'regex', pattern: 'a/b', proxyId: 'gWait' },
    { ruleType: 'ip', pattern: '192.168.0.0/16', proxyId: 'direct' },
    { ruleType: 'ip', pattern: '172.16.11.31', proxyId: 'socks4' },
    { ruleType: 'ip', pattern: '2001:db8::/32', proxyId: 'gNoFb' },
    { ruleType: 'ip', pattern: '2001:db8:1::1', proxyId: 'http1' },
    {
      ruleType: 'ruleset',
      proxyId: 'g1',
      ruleSet: { content: '||blocked.example\n@@||allowed.blocked.example\n|http://plain.example' }
    },
    { ruleType: 'wildcard', pattern: '', proxyId: 'http1' }
  ]
}

const tempRules = [
  { ruleType: 'wildcard', pattern: '*.temp.example', proxyId: 'https1' },
  { ruleType: 'wildcard', pattern: '*.github.com', proxyId: 'direct' }
]

const urls = [
  'http://ads.example/x',
  'https://www.ads.example/x',
  'https://tracker.example/p?q=1',
  'https://ok-tracker.example/',
  'https://a.b.internal.corp/',
  'https://internal.corp/',
  'https://github.com/vichzp',
  'https://api.github.com/x',
  'http://gitx.gitlab.com/',
  'http://git.gitlab.com/',
  'http://foo.example/',
  'http://video.example/watch?v=1',
  'https://video.example/watch?v=1',
  'ftp://video.example/file',
  'http://cdn12.example/a.js',
  'https://img.cdn3.example/a.png',
  'ftp://cdn1.example/f',
  'http://a/b',
  'http://192.168.1.20/',
  'http://172.16.11.31:8080/',
  'http://[2001:db8::5]/',
  'http://[2001:db8:1::1]/',
  'https://blocked.example/',
  'https://allowed.blocked.example/',
  'http://plain.example/page',
  'https://temp.example/',
  'https://x.temp.example/',
  'https://elsewhere.org/',
  'ws://elsewhere.org/socket'
]

// --- PAC helper shims (Chromium semantics for literal hosts; no DNS in tests) ---
function shExpMatch(str, pattern) {
  const src = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  return new RegExp(`^${src}$`).test(str)
}
function dnsDomainIs(host, domain) {
  return host.length >= domain.length && host.endsWith(domain)
}
function isInNet(host, pattern, mask) {
  try {
    const a = ipaddr.parse(host)
    if (a.kind() !== 'ipv4') return false
    const n = ipaddr.parse(pattern).toByteArray()
    const m = ipaddr.parse(mask).toByteArray()
    return a.toByteArray().every((b, i) => (b & m[i]) === (n[i] & m[i]))
  } catch {
    return false
  }
}
function isInNetEx(host, cidr) {
  try {
    const a = ipaddr.parse(host)
    const [net, bits] = ipaddr.parseCIDR(cidr)
    return a.kind() === net.kind() && a.match(net, bits)
  } catch {
    return false
  }
}

function runPac(script, rawUrl) {
  const fn = new Function(
    'shExpMatch',
    'dnsDomainIs',
    'isInNet',
    'isInNetEx',
    `${script}\nreturn FindProxyForURL;`
  )(shExpMatch, dnsDomainIs, isInNet, isInNetEx)
  const u = new URL(rawUrl)
  const host = u.hostname.replace(/^\[|\]$/g, '')
  return fn(pacVisibleUrl(rawUrl), host)
}

const priorities = [
  ['reject', 'temp', 'normal'],
  ['temp', 'normal', 'reject'],
  ['normal']
]

describe('routing parity', () => {
  for (const prio of priorities) {
    it(`PAC printer matches legacy generator (${prio.join('>')})`, () => {
      const args = [policy, proxies, rejectConfig, tempRules, prio, proxyGroups]
      expect(stripStamp(generatePacScriptFromPolicy(...args))).toBe(stripStamp(legacyPolicy(...args)))
    })

    it(`evaluator agrees with generated PAC (${prio.join('>')})`, async () => {
      const script = generatePacScriptFromPolicy(policy, proxies, rejectConfig, tempRules, prio, proxyGroups)
      const table = compilePolicy(policy, proxies, rejectConfig, tempRules, prio, proxyGroups)
      for (const url of urls) {
        const chain = await evaluatePolicy(table, url)
        expect(formatChain(chain), url).toBe(runPac(script, url))
      }
    })
  }

  it('legacy parity holds without groups, reject config or temp rules', () => {
    const args = [policy, proxies]
    expect(stripStamp(generatePacScriptFromPolicy(...args))).toBe(stripStamp(legacyPolicy(...args)))
    const empty = { defaultProfileId: 'over', rules: [], rejectRules: [] }
    expect(stripStamp(generatePacScriptFromPolicy(empty, proxies))).toBe(stripStamp(legacyPolicy(empty, proxies)))
  })

  for (const [id, group] of Object.entries(proxyGroups)) {
    it(`group PAC matches legacy and evaluator (${id})`, () => {
      expect(generatePacScriptForGroup(group, proxies, rejectConfig)).toBe(
        legacyGroup(group, proxies, rejectConfig)
      )
      const script = generatePacScriptForGroup(group, proxies, rejectConfig)
      const action = compileGroup(group, proxies, rejectConfig)
      for (const url of urls) {
        expect(formatChain(chainForUrl(action, pacVisibleUrl(url))), url).toBe(runPac(script, url))
      }
    })
  }

  it('resolves hostnames for IP rules through the resolver', async () => {
    const table = compilePolicy(policy, proxies, rejectConfig, [], ['normal'], proxyGroups)
    const chain = await evaluatePolicy(table, 'http://nas.lan/', {
      resolve: async () => ['192.168.1.5']
    })
    expect(formatChain(chain)).toBe('DIRECT')
  })

  it('skips members marked down', () => {
    const action = compileGroup(proxyGroups.g1, proxies, rejectConfig, (pid) => pid === 'socks5')
    expect(formatChain(action.chain)).toBe('PROXY 10.0.0.1:3128; DIRECT')
  })
})
