// Test-only: seeds a config and switches profiles via http://control.test/<profileId>. Injected by run.mjs into a temp copy of the build, never shipped.
const proxies = {
  pA: { id: 'pA', type: 'server', name: 'A', scheme: 'http', host: '127.0.0.1', port: 18081 },
  pB: { id: 'pB', type: 'server', name: 'B', scheme: 'http', host: '127.0.0.1', port: 18082 },
  pDead: { id: 'pDead', type: 'server', name: 'Dead', scheme: 'http', host: '127.0.0.1', port: 18089 },
  // Health-check scenario: a black-holed address (SYNs dropped, times out) and a proxy the test
  // starts later (port 18083)
  pHole: { id: 'pHole', type: 'server', name: 'Hole', scheme: 'http', host: '192.0.2.1', port: 3128 },
  pC: { id: 'pC', type: 'server', name: 'C', scheme: 'http', host: '127.0.0.1', port: 18083 },
  // Real SOCKS5 proxy, filled in by run.mjs from PROXMUX_E2E_SOCKS (host:port); unused otherwise
  pSocks: { id: 'pSocks', type: 'server', name: 'Socks', scheme: 'socks5', host: '__SOCKS_HOST__', port: Number('__SOCKS_PORT__') || 1 }
}
const proxyGroups = {
  g: { id: 'g', type: 'group', name: 'G', proxies: ['pDead', 'pB'], fallback: { type: 'direct' } },
  gHealth: { id: 'gHealth', type: 'group', name: 'GH', proxies: ['pHole', 'pC', 'pB'], fallback: { type: 'reject' } },
  gSocks: { id: 'gSocks', type: 'group', name: 'GS', proxies: ['pDead', 'pSocks'], fallback: { type: 'direct' } }
}
const policies = {
  pol: {
    id: 'pol', name: 'Pol', defaultProfileId: 'pA', rejectRules: [],
    rules: [
      { ruleType: 'wildcard', pattern: 'b.test', proxyId: 'pB' },
      { ruleType: 'wildcard', pattern: '*.grp.test', proxyId: 'g' },
      { ruleType: 'regex', pattern: '^http://re\\.test/only-this', proxyId: 'pB' },
      { ruleType: 'wildcard', pattern: 'h.test', proxyId: 'gHealth' },
      { ruleType: 'wildcard', pattern: 'ifconfig.me', proxyId: 'pSocks' },
      { ruleType: 'wildcard', pattern: 'api64.ipify.org', proxyId: 'gSocks' },
      { ruleType: 'wildcard', pattern: 'icanhazip.com', proxyId: 'direct' }
    ]
  }
}
chrome.webRequest.onBeforeRequest.addListener(
  (d) => {
    const id = new URL(d.url).pathname.slice(1)
    if (id === 'online') {
      // Stand-in for a network change: the health module re-probes everything on 'online'
      globalThis.dispatchEvent(new Event('online'))
      return { redirectUrl: 'data:text/plain,online' }
    }
    chrome.storage.local.set({ config: { activeProfileId: id }, proxies, proxyGroups, policies })
    return { redirectUrl: 'data:text/plain,switched-' + id }
  },
  { urls: ['http://control.test/*'] },
  ['blocking']
)

// Report each background load to the fake proxy, so the test can see the event page restart.
fetch('http://127.0.0.1:18081/background-loaded').catch(() => {})
