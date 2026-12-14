import { ref, computed, watch, onUnmounted, toRaw } from 'vue'

// History survives page refreshes and reopening the monitor; session storage clears when the
// browser restarts. Saved at most once a second.
const HISTORY_KEY = 'monitorHistory'
const SAVE_DELAY_MS = 1000

export function useMonitorData(historyLimit, matchFn) {
  const requests = ref([])
  const tabs = ref({})

  let saveTimer = null
  function scheduleSave() {
    if (saveTimer) return
    saveTimer = setTimeout(() => {
      saveTimer = null
      const data = JSON.parse(JSON.stringify({ requests: toRaw(requests.value), tabs: toRaw(tabs.value) }))
      chrome.storage.session?.set({ [HISTORY_KEY]: data }).catch((e) => console.warn('ProxMux: monitor history not saved', e))
    }, SAVE_DELAY_MS)
  }

  // Restore before live requests arrive; any that arrive first are kept after the saved ones
  const restored = (async () => {
    try {
      const saved = (await chrome.storage.session?.get(HISTORY_KEY))?.[HISTORY_KEY]
      if (!saved) return
      const live = requests.value
      const seen = new Set(live.map((r) => r.id))
      requests.value = [...(saved.requests || []).filter((r) => !seen.has(r.id)), ...live].slice(-historyLimit.value)
      tabs.value = { ...(saved.tabs || {}), ...tabs.value }
      // Tabs closed while the monitor was away
      await Promise.all(
        Object.keys(tabs.value).map((id) =>
          chrome.tabs.get(Number(id)).catch(() => {
            tabs.value[id] = { ...tabs.value[id], closed: true }
          })
        )
      )
    } catch (e) {
      console.warn('ProxMux: monitor history not restored', e)
    }
  })()

  function getHostname(url) {
    if (!url) return ''
    try {
      return new URL(url).hostname
    } catch {
      return url
    }
  }

  function isHttpTab(url) {
    if (!url || typeof url !== 'string') return false
    return url.startsWith('http://') || url.startsWith('https://')
  }

  async function updateTabInfo(tabId, fallbackUrl) {
    try {
      const tab = await chrome.tabs.get(tabId)
      let url = tab.url || tab.pendingUrl || ''
      
      // If the URL isn't HTTP, but we have a valid fallback (e.g., from a main_frame request)
      // we use it to initialize the tab.
      if (!isHttpTab(url) && fallbackUrl && isHttpTab(fallbackUrl)) {
        url = fallbackUrl
      }
      
      // Final validation
      if (!isHttpTab(url)) return

      tabs.value[tabId] = {
        id: tabId,
        title: tab.title,
        url,
        favIconUrl: tab.favIconUrl,
        lastActivity: Date.now()
      }
    } catch {
      // chrome.tabs.get failed — tab is likely closed.
      const existing = tabs.value[tabId]
      if (!existing) return
      tabs.value[tabId] = {
        ...existing,
        lastActivity: Date.now(),
        closed: existing.closed ?? false
      }
    }
    scheduleSave()
  }

  async function addRequest(request) {
    // Rely mostly on background filter, but handle any edge cases where
    // a non-HTTP transition isn't caught.
    let tabUrl = ''
    try {
      const tab = await chrome.tabs.get(request.tabId)
      tabUrl = tab.url || tab.pendingUrl || ''
    } catch {}

    const isHttp = isHttpTab(tabUrl)
    
    // If it's a completely new tab that isn't HTTP yet, we only track it
    // if this request is representing the navigation to a new valid page.
    if (!isHttp && request.type !== 'main_frame' && !tabs.value[request.tabId]) {
      return // Drop background noise from non-HTTP idle tabs
    }
    const { rule, proxy, ruleSource, wholeProfile } = matchFn(request.url)
    request.matchedRule = rule
    request.proxyUsed = proxy
    request.ruleSource = ruleSource
    request.wholeProfile = !!wholeProfile
    request.domain = getHostname(request.url)

    const early = earlyUpdates.get(request.id)
    if (early) {
      earlyUpdates.delete(request.id)
      Object.assign(request, early)
      if (request.startTime && request.endTime && !request.duration) {
        request.duration = Math.round(request.endTime - request.startTime)
      }
    }

    requests.value.push(request)

    const existingTab = tabs.value[request.tabId]
    if (existingTab) {
      const requestDomain = getHostname(request.url)
      const tabDomain = getHostname(existingTab.url)
      if (requestDomain && tabDomain && requestDomain !== tabDomain) {
        updateTabInfo(request.tabId, request.url)
      } else {
        existingTab.lastActivity = request.startTime
      }
    } else {
      updateTabInfo(request.tabId, request.url)
    }

    while (requests.value.length > historyLimit.value) {
      requests.value.shift()
    }
    scheduleSave()
  }

  // addRequest awaits a tab lookup before it stores the request, so a fast (often cached)
  // request can complete before it is listed. Hold such updates until it arrives.
  const earlyUpdates = new Map()

  function updateRequest(requestId, updates) {
    const index = requests.value.findIndex((r) => r.id === requestId)
    if (index === -1) {
      earlyUpdates.set(requestId, { ...(earlyUpdates.get(requestId) || {}), ...updates })
      if (earlyUpdates.size > 500) earlyUpdates.delete(earlyUpdates.keys().next().value)
      return
    }
    if (index !== -1) {
      const req = requests.value[index]
      const newRequest = { ...req, ...updates }
      if (newRequest.startTime && newRequest.endTime && !newRequest.duration) {
        newRequest.duration = Math.round(newRequest.endTime - newRequest.startTime)
      }
      requests.value[index] = newRequest
      scheduleSave()
    }
  }

  function handleMessage(message) {
    if (message.type === 'REQUEST_STARTED') addRequest(message.request)
    else if (message.type === 'REQUEST_COMPLETED')
      updateRequest(message.requestId, {
        endTime: message.endTime,
        status: message.status,
        duration: message.duration,
        ip: message.ip,
        fromCache: message.fromCache
      })
    else if (message.type === 'REQUEST_REDIRECTED')
      updateRequest(message.requestId, { redirected: true, redirectUrl: message.redirectUrl })
    else if (message.type === 'REQUEST_ERROR')
      updateRequest(message.requestId, {
        endTime: message.endTime,
        status: 0,
        error: message.error
      })
  }

  function clearRequests(tabId = null) {
    if (tabId !== null) {
      requests.value = requests.value.filter((r) => r.tabId !== tabId)
      if (requests.value.filter((r) => r.tabId === tabId).length === 0) delete tabs.value[tabId]
    } else {
      requests.value = []
      tabs.value = {}
    }
    scheduleSave()
  }

  // When a tracked tab finishes loading, refresh its title/URL.
  // This handles tabs opened via right-click ("Open in new tab") where the
  // initial updateTabInfo call races against page load and only sees "New Tab".
  function onTabUpdated(tabId, changeInfo) {
    if (changeInfo.status === 'complete' && tabs.value[tabId]) {
      updateTabInfo(tabId)
    }
  }
  chrome.tabs.onUpdated.addListener(onTabUpdated)

  // When a tracked tab is closed, mark it as closed rather than removing it.
  // The sidebar will show a 'Closed' badge for these tabs.
  function onTabRemoved(tabId) {
    if (tabs.value[tabId]) {
      tabs.value[tabId] = { ...tabs.value[tabId], closed: true }
      scheduleSave()
    }
  }
  chrome.tabs.onRemoved.addListener(onTabRemoved)

  onUnmounted(() => {
    chrome.tabs.onUpdated.removeListener(onTabUpdated)
    chrome.tabs.onRemoved.removeListener(onTabRemoved)
  })

  watch(historyLimit, (newLimit) => {
    while (requests.value.length > newLimit) requests.value.shift()
    scheduleSave()
  })

  return {
    restored,
    requests,
    tabs,
    handleMessage,
    clearRequests,
    getHostname
  }
}
