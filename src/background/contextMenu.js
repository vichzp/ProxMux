import { t } from '../common/i18n'

function supportsTabContextMenu() {
  const match = globalThis.navigator?.userAgent?.match(/(?:Chrome|Chromium)\/(\d+)/)
  return match ? Number(match[1]) >= 150 : false
}

/**
 * Update Context Menus based on configuration.
 * @param {object} config
 */
export async function updateContextMenus(config) {
  // Firefox for Android has no context menus API
  if (!chrome.contextMenus) return

  // Always clear first to avoid duplicates or stale state
  await chrome.contextMenus.removeAll()

  if (config.ui && config.ui.showContextMenu) {
    const contexts = ['page', 'link']
    if (supportsTabContextMenu()) contexts.push('tab')

    chrome.contextMenus.create({
      id: 'oasis-quick-add',
      title: t('contextMenuQuickAdd'),
      contexts,
      documentUrlPatterns: ['http://*/*', 'https://*/*']
    })
    console.log('Oasis: Context menu enabled.')
  } else {
    console.log('Oasis: Context menu disabled.')
  }
}

// Handle Context Menu Clicks
chrome.contextMenus?.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'oasis-quick-add') {
    // Prefer the link target, then the clicked document, then the tab URL.
    const targetUrl = info.linkUrl || info.pageUrl || tab?.url || ''

    if (targetUrl) {
      try {
        const url = new URL(targetUrl)
        const domain = url.hostname

        // Store intent
        await chrome.storage.session.set({
          quickAddIntent: {
            domain: domain,
            source: 'context-menu',
            timestamp: Date.now()
          }
        })

        // Open Popup (MV3)
        // Note: requires Chrome 99+
        try {
          await chrome.action.openPopup()
        } catch (e) {
          console.warn(
            'Oasis: Failed to open popup programmatically (might require user gesture or newer Chrome):',
            e
          )
          // Fallback could be creating a window, but standard flow usually assumes user clicks extension icon if this fails
          // or we notify via badge? User requested "popup".
        }
      } catch (e) {
        console.warn('Oasis: Invalid URL in context menu action:', targetUrl)
      }
    }
  }
})
