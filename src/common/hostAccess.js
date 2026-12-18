// Host access ProxMux needs to route traffic. Firefox MV3 treats host permissions as optional,
// so the UI and the background check for them. Use the manifest's own patterns: `<all_urls>`
// also covers file: and other schemes, so checking for it fails when the user has granted
// exactly what the manifest asks for.
export function allSitesPermission() {
  return { origins: chrome.runtime.getManifest().host_permissions || [] }
}

export function hasAllSitesAccess() {
  return chrome.permissions.contains(allSitesPermission())
}
