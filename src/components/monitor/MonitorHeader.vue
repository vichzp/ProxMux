<template>
  <header
    class="monitor-header d-flex align-items-center justify-content-between px-4 py-3 border-bottom"
    style="background: var(--ui-bg-card)"
  >
    <div class="d-flex align-items-center gap-3">
      <img
        :src="isDark ? darkIconUrl : lightIconUrl"
        alt="ProxMux"
        style="width: 32px; height: 32px"
      />
      <span class="fw-bold fs-4 ui-text-primary">ProxMux</span>
    </div>

    <!-- In the side panel: open the full monitor page -->
    <button
      v-if="inPanel"
      type="button"
      class="monitor-expand ui-button-icon ms-auto"
      :title="$t('tipOpenFullMonitor')"
      :aria-label="$t('tipOpenFullMonitor')"
      @click="openFull"
    >
      <i class="bi bi-arrows-angle-expand"></i>
    </button>

    <div class="monitor-header-tools d-flex align-items-center gap-3">
      <!-- History Limit -->
      <div class="d-flex align-items-center gap-2">
        <span class="text-xs font-medium ui-text-tertiary">{{ $t('lblHistory') }}</span>
        <select
          :value="historyLimit"
          @change="$emit('update:historyLimit', parseInt($event.target.value))"
          class="form-select form-select-sm ui-input"
          style="width: 80px"
        >
          <option :value="1000">1000</option>
          <option :value="2000">2000</option>
          <option :value="5000">5000</option>
        </select>
      </div>

      <!-- Filter Input -->
      <div class="monitor-search position-relative flex-1" style="max-width: 320px; width: 320px">
        <i
          class="bi bi-search position-absolute ui-text-tertiary"
          style="left: 12px; top: 50%; transform: translateY(-50%)"
        ></i>
        <input
          :value="searchQuery"
          @input="$emit('update:searchQuery', $event.target.value)"
          type="text"
          class="form-control form-control-sm ps-5 ui-input w-100"
          style="max-width: none"
          :placeholder="$t('phSearchRequests')"
        />
      </div>
    </div>
  </header>
</template>

<script setup>
defineProps({
  isDark: Boolean,
  darkIconUrl: String,
  lightIconUrl: String,
  historyLimit: Number,
  searchQuery: String
})

defineEmits(['update:historyLimit', 'update:searchQuery'])

const inPanel = new URLSearchParams(location.search).has('panel')
// Open the full page, then close the panel. Firefox's close() must run straight from the click.
const openFull = async () => {
  const url = chrome.runtime.getURL('src/monitor/index.html')
  const sidebar = globalThis.browser?.sidebarAction
  if (sidebar?.close && !chrome.sidePanel) {
    chrome.tabs.create({ url }) // dispatched before the sidebar unloads
    sidebar.close()
    return
  }
  const tab = await chrome.tabs.create({ url })
  if (chrome.sidePanel?.close) {
    chrome.sidePanel.close({ windowId: tab.windowId }).catch(() => window.close())
  } else if (chrome.sidePanel) {
    window.close() // Chrome before 141: a side panel page closing itself closes the panel
  }
}
</script>
