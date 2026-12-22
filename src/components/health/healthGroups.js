/** Proxy groups with health checks on, each with its members that still exist. */
export function healthGroups(config) {
  return Object.values(config?.proxyGroups || {})
    .filter((g) => g.healthCheck !== false)
    .map((g) => ({
      id: g.id,
      name: g.name,
      members: (g.proxies || []).filter((pid) => config?.proxies?.[pid])
    }))
    .filter((g) => g.members.length)
}
