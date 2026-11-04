import { COMPOUND_TLDS } from './tldData.js'

const PUBLIC_SUFFIX_API_MIN_CHROME_VERSION = 153

function getChromeMajorVersion() {
  const match = globalThis.navigator?.userAgent?.match(/(?:Chrome|Chromium)\/(\d+)/)
  return match ? Number(match[1]) : 0
}

export function isPublicSuffixApiAvailable() {
  console.log(getChromeMajorVersion())
  return (
    getChromeMajorVersion() >= PUBLIC_SUFFIX_API_MIN_CHROME_VERSION &&
    typeof globalThis.chrome?.publicSuffix?.getDomain === 'function'
  )
}

function getLegacyRegisteredDomain(hostname) {
  if (!hostname) return hostname

  const domain = hostname.startsWith('.') ? hostname.slice(1) : hostname
  if (/^\d+\.\d+\.\d+\.\d+$/.test(domain)) return domain

  const parts = domain.split('.')
  if (parts.length <= 1) return domain

  const tail2 = parts.slice(-2).join('.')
  const take = COMPOUND_TLDS.has(tail2) ? 3 : 2
  return parts.length <= take ? domain : parts.slice(-take).join('.')
}

/** Returns the registrable domain using Chrome's PSL API when available. */
export function getRegistrableDomain(hostname) {
  if (!hostname) return hostname

  const domain = hostname.startsWith('.') ? hostname.slice(1) : hostname
  if (isPublicSuffixApiAvailable()) {
    try {
      const registrableDomain = globalThis.chrome.publicSuffix.getDomain(domain, {
        allowIPAddress: true,
        allowUnknownSuffix: true
      })
      console.info('[Oasis] publicSuffix.getDomain', {
        hostname: domain,
        registrableDomain
      })
      return registrableDomain || domain
    } catch (error) {
      console.warn('[Oasis] publicSuffix.getDomain failed', { hostname: domain, error })
      // Fall through to the bundled list if Chrome rejects an unusual hostname.
    }
  }

  return getLegacyRegisteredDomain(domain)
}

/** Returns the root-domain wildcard used by routing rules. */
export function toDomainWildcard(hostname) {
  if (!hostname) return hostname

  const domain = hostname.startsWith('.') ? hostname.slice(1) : hostname
  if (!domain.includes('.') || /^\d+\.\d+\.\d+\.\d+$/.test(domain)) return domain
  return `.${getRegistrableDomain(domain)}`
}
