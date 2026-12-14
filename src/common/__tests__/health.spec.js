import { describe, it, expect } from 'vitest'
import {
  monitoredProxyIds,
  probeUrl,
  probeTarget,
  makeIsDown,
  backoffSeconds,
  healthSettings
} from '../health'
import { generatePacScriptFromPolicy, generatePacScriptForGroup, formatProbeGuard } from '../pac'
import { compileGroup } from '../routing/compile'
import { formatChain } from '../pac'

const proxies = {
  socks: { id: 'socks', scheme: 'socks5', host: '10.0.0.1', port: 1080 },
  https: { id: 'https', scheme: 'https', host: 'proxy.example', port: 443 },
  other: { id: 'other', scheme: 'http', host: '10.0.0.9', port: 3128 }
}
const config = {
  proxies,
  proxyGroups: {
    wg: { id: 'wg', proxies: ['socks', 'https', 'gone'], fallback: { type: 'direct' } },
    off: { id: 'off', proxies: ['other'], healthCheck: false }
  }
}

describe('health helpers', () => {
  it('monitors members of health-checked groups that exist', () => {
    expect([...monitoredProxyIds(config)].sort()).toEqual(['https', 'socks'])
  })

  it('round-trips probe URLs and ignores ordinary traffic', () => {
    expect(probeTarget(probeUrl('proxy_1 x', 5))).toBe('proxy_1 x')
    expect(probeTarget('http://example.com/?proxmux_probe=socks&n=1')).toBeNull()
    expect(probeTarget('https://example.com/')).toBeNull()
  })

  it('only treats monitored members with a failed probe as down', () => {
    const isDown = makeIsDown(config, { socks: { status: 'down' }, other: { status: 'down' } })
    expect(isDown('socks')).toBe(true)
    expect(isDown('https')).toBe(false)
    expect(isDown('other')).toBe(false) // its group has health checks off
  })

  it('backs off 30 s, 60 s, 120 s, then 5 min', () => {
    expect([1, 2, 3, 4, 9].map(backoffSeconds)).toEqual([30, 60, 120, 300, 300])
  })

  it('defaults to re-probing down members on a timer', () => {
    expect(healthSettings({}).reprobeDown).toBe('timer')
    expect(healthSettings({ health: { reprobeDown: 'exhausted' } }).reprobeDown).toBe('exhausted')
  })
})

describe('routing with health state', () => {
  it('skips down members, then falls back', () => {
    const isDown = (pid) => pid === 'socks'
    expect(formatChain(compileGroup(config.proxyGroups.wg, proxies, null, isDown).chain)).toBe(
      'HTTPS proxy.example:443; DIRECT'
    )
  })

  it('keeps trying members when a no-fallback group is fully down', () => {
    const group = { proxies: ['socks', 'https'], fallback: { type: 'wait' } }
    const action = compileGroup(group, proxies, null, () => true)
    expect(formatChain(action.chain)).toBe('SOCKS5 10.0.0.1:1080; HTTPS proxy.example:443')
  })
})

describe('PAC probe guard', () => {
  const probes = [
    { proxyId: 'socks', hop: { type: 'SOCKS5', host: '10.0.0.1', port: 1080 } },
    { proxyId: 'https', hop: { type: 'HTTPS', host: 'proxy.example', port: 443 } }
  ]

  function run(script, url) {
    const fn = new Function('shExpMatch', 'dnsDomainIs', 'isInNet', 'isInNetEx', `${script}\nreturn FindProxyForURL;`)(
      () => false,
      () => false,
      () => false,
      () => false
    )
    return fn(url, new URL(url).hostname)
  }

  it('routes each probe through exactly its proxy, before any rule', () => {
    const pac = generatePacScriptFromPolicy(
      { defaultProfileId: 'wg', rules: [], rejectRules: [] },
      proxies,
      null,
      [],
      ['reject', 'temp', 'normal'],
      config.proxyGroups,
      null,
      probes
    )
    expect(run(pac, probeUrl('socks'))).toBe('SOCKS5 10.0.0.1:1080')
    expect(run(pac, probeUrl('https'))).toBe('HTTPS proxy.example:443')
    expect(run(pac, probeUrl('unknown'))).toBe('PROXY 127.0.0.1:9')
    expect(run(pac, 'http://site.example/')).toBe('SOCKS5 10.0.0.1:1080; HTTPS proxy.example:443; DIRECT')
  })

  it('works in group PAC scripts too', () => {
    const pac = generatePacScriptForGroup(config.proxyGroups.wg, proxies, null, null, probes)
    expect(run(pac, probeUrl('https'))).toBe('HTTPS proxy.example:443')
    expect(run(pac, 'http://site.example/')).toBe('SOCKS5 10.0.0.1:1080; HTTPS proxy.example:443; DIRECT')
  })

  it('prints nothing without probes', () => {
    expect(formatProbeGuard([])).toBe('')
  })
})

describe('probe URL scheme', () => {
  it('recognises the https-upgraded probe URL', () => {
    expect(probeTarget(probeUrl('socks', 1).replace('http:', 'https:'))).toBe('socks')
  })
})
