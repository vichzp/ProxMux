/**
 * PAC back end: prints a routing Table (see routing/compile.js) as a PAC script for Chromium.
 * Routing semantics live in the compiler; this file only formats.
 */
import { compilePolicy, compileGroup } from './routing/compile.js'

/** "PROXY h:p; SOCKS5 h:p; DIRECT" */
export function formatChain(chain) {
  return chain.map((hop) => (hop.type === 'DIRECT' ? 'DIRECT' : `${hop.type} ${hop.host}:${hop.port}`)).join('; ')
}

/** Print a Condition as a PAC boolean expression. */
export function formatCondition(cond) {
  switch (cond.k) {
    case 'suffixExcl':
      return `dnsDomainIs(host, ".${cond.domain}") && host !== "${cond.domain}"`
    case 'suffix':
      return `(dnsDomainIs(host, ".${cond.domain}") || host === "${cond.domain}")`
    case 'shExp':
      return `shExpMatch(host, "${cond.pattern}")`
    case 'regex': {
      const escaped = cond.pattern.replace(/(\\)?\//g, ($0, $1) => ($1 ? $0 : '\\/'))
      return `/${escaped}/.test(${cond.on})`
    }
    case 'inNet':
      return `isInNet(host, "${cond.ip}", "${cond.mask}")`
    case 'inNetEx':
      return `isInNetEx(host, "${cond.cidr}")`
    case 'hostEq':
      return `host === "${cond.value}"`
    default:
      throw new Error(`Unknown condition kind: ${cond.k}`)
  }
}

function formatReturn(action, indent) {
  if (action.kind === 'chain') return `${indent}return "${formatChain(action.chain)}";\n`
  let block = ''
  block += `${indent}if (url.substring(0, 5) === 'http:') return "${formatChain(action.http)}";\n`
  block += `${indent}if (url.substring(0, 6) === 'https:') return "${formatChain(action.https)}";\n`
  block += `${indent}if (url.substring(0, 4) === 'ftp:') return "${formatChain(action.ftp)}";\n`
  block += `${indent}return "${formatChain(action.other)}";\n`
  return block
}

/** Print a compiled policy Table as a PAC script. */
export function printPolicyPac(table) {
  let pac = `// PAC Script generated from ProxMux Policy\n`
  pac += `// Generated on: ${new Date().toISOString()}\n\n`
  pac += `function FindProxyForURL(url, host) {\n`
  for (const section of table.sections) {
    pac += `  // ${section.name}\n`
    for (const { cond, action, inline } of section.entries) {
      const expr = formatCondition(cond)
      if (inline) {
        // inline entries always carry a single chain (reject / ruleset whitelist)
        pac += `  if (${expr}) return "${formatChain(action.chain)}";\n`
      } else {
        pac += `  if (${expr}) {\n`
        pac += formatReturn(action, '    ')
        pac += `  }\n`
      }
    }
    pac += `\n`
  }
  pac += `  // Default Strategy\n`
  pac += formatReturn(table.defaultAction, '  ')
  pac += `}\n`
  return pac
}

/**
 * Generates PAC script from a single policy object.
 * @returns {string} The generated PAC script
 */
export function generatePacScriptFromPolicy(
  policy,
  proxies,
  rejectConfig = null,
  tempRules = [],
  rulePriority = ['reject', 'temp', 'normal'],
  proxyGroups = {},
  isDown = null
) {
  return printPolicyPac(
    compilePolicy(policy, proxies, rejectConfig, tempRules, rulePriority, proxyGroups, isDown)
  )
}

/**
 * Generates PAC script for a Proxy Group (failover chain).
 * @returns {string} The generated PAC script
 */
export function generatePacScriptForGroup(group, proxies, rejectConfig = null, isDown = null) {
  const action = compileGroup(group, proxies, rejectConfig, isDown)
  let body = ''
  if (action.kind === 'proto') {
    body += ` if (url.substring(0, 5) === 'http:') return "${formatChain(action.http)}";\n`
    body += ` if (url.substring(0, 6) === 'https:') return "${formatChain(action.https)}";\n`
    body += ` if (url.substring(0, 4) === 'ftp:') return "${formatChain(action.ftp)}";\n`
  }
  const chain = action.kind === 'proto' ? action.other : action.chain
  body += ` return "${formatChain(chain)}";`
  return `function FindProxyForURL(url, host) { ${body} }`
}
