// The config the browser tests import through the options page, in the export format.
import { PORTS, AUTH } from './servers.mjs'

const server = (id, label, port, extra = {}) => ({
  id, type: 'server', label, scheme: 'http', host: '127.0.0.1', port,
  color: '#0969da', showInPopup: true, bypassList: [], auth: { username: '', password: '' }, overrides: {}, ...extra
})

export function fixture() {
  const proxies = {
    proxy_a: server('proxy_a', 'E2E A', PORTS.A),
    proxy_b: server('proxy_b', 'E2E B', PORTS.B),
    proxy_c: server('proxy_c', 'E2E C', PORTS.C), // started late by the test
    proxy_dead: server('proxy_dead', 'E2E Dead', PORTS.DEAD), // nothing listens: connection refused
    proxy_hole: { ...server('proxy_hole', 'E2E Hole', 3128), host: '192.0.2.1' }, // TEST-NET-1: packets vanish
    proxy_auth: server('proxy_auth', 'E2E Auth', PORTS.AUTH, { auth: { ...AUTH } })
  }
  const proxyGroups = {
    group_failover: { id: 'group_failover', type: 'group', name: 'E2E Failover', color: '#8250df', proxies: ['proxy_dead', 'proxy_b'], fallbackEnabled: true, fallback: { type: 'direct' } },
    group_health: { id: 'group_health', type: 'group', name: 'E2E Health', color: '#8250df', proxies: ['proxy_hole', 'proxy_c', 'proxy_b'], fallbackEnabled: true, fallback: { type: 'reject' } }
  }
  const rule = (id, ruleType, pattern, proxyId) => ({ id, type: 'rule', ruleType, pattern, proxyId, label: null, valid: true, ruleSet: {} })
  const policies = {
    policy_e2e: {
      id: 'policy_e2e', name: 'E2E Policy', color: '#1f883d', showInPopup: true, defaultProfileId: 'proxy_a', rejectRules: [],
      rules: [
        rule('rule_1', 'wildcard', 'b.test', 'proxy_b'),
        rule('rule_2', 'wildcard', '*.grp.test', 'group_failover'),
        rule('rule_3', 'regex', '^http://re\\.test/only-this', 'proxy_b'),
        rule('rule_4', 'wildcard', 'h.test', 'group_health'),
        rule('rule_5', 'wildcard', 'auth.test', 'proxy_auth')
      ]
    }
  }
  return {
    version: 89, updatedAt: Date.now(), rulePriority: ['reject', 'temp', 'normal'],
    ui: { theme: 'auto', language: 'en', showContextMenu: true }, update: { interval: 720 }, sync: { enabled: false },
    behavior: { refreshOnSwitch: false, connectionMonitoring: true },
    direct: { id: 'direct', label: 'Direct', type: 'direct' }, system: { id: 'system', label: 'System', type: 'system' },
    reject: { id: 'reject', label: 'Reject', type: 'reject', host: '127.0.0.1', port: 65535 },
    proxies, proxyGroups, policies, pacs: {}, ipTags: {}
  }
}
