// Test-only: seeds a config and switches profiles via http://control.test/<profileId>. Injected by run.mjs into a temp copy of the build, never shipped.
const proxies = {
  pA: { id: 'pA', type: 'server', name: 'A', scheme: 'http', host: '127.0.0.1', port: 18081 },
  pB: { id: 'pB', type: 'server', name: 'B', scheme: 'http', host: '127.0.0.1', port: 18082 },
  pDead: { id: 'pDead', type: 'server', name: 'Dead', scheme: 'http', host: '127.0.0.1', port: 18089 }
}
const proxyGroups = { g: { id: 'g', type: 'group', name: 'G', proxies: ['pDead', 'pB'], fallback: { type: 'direct' } } }
const policies = {
  pol: {
    id: 'pol', name: 'Pol', defaultProfileId: 'pA', rejectRules: [],
    rules: [
      { ruleType: 'wildcard', pattern: 'b.test', proxyId: 'pB' },
      { ruleType: 'wildcard', pattern: '*.grp.test', proxyId: 'g' },
      { ruleType: 'regex', pattern: '^http://re\\.test/only-this', proxyId: 'pB' }
    ]
  }
}
chrome.webRequest.onBeforeRequest.addListener(
  (d) => {
    const id = new URL(d.url).pathname.slice(1)
    chrome.storage.local.set({ config: { activeProfileId: id }, proxies, proxyGroups, policies })
    return { redirectUrl: 'data:text/plain,switched-' + id }
  },
  { urls: ['http://control.test/*'] },
  ['blocking']
)

// Report each background load to the fake proxy, so the test can see the event page restart.
fetch('http://127.0.0.1:18081/background-loaded').catch(() => {})
