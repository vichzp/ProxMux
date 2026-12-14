<template>
  <div class="app-shell ui-bg-default ui-text-primary vh-100 overflow-hidden d-flex align-items-center justify-content-center p-4 transition-colors">
    <div
      class="app-frame w-100 h-100 ui-card rounded-4 shadow-lg d-flex overflow-hidden border transition-colors"
      style="max-width: 72rem; max-height: 900px"
    >
      <!-- Sidebar: inline on wide screens, a slide-over drawer below 768 px -->
      <div
        class="nav-backdrop"
        :class="{ open: navOpen }"
        @click="closeNav"
        aria-hidden="true"
      ></div>
      <div
        class="nav-drawer d-flex"
        :class="{ open: navOpen }"
        @touchstart.passive="onTouchStart"
        @touchend.passive="onTouchEnd"
      >
        <Sidebar />
      </div>

      <!-- Main Content -->
      <main class="flex-1 d-flex flex-column ui-bg-card transition-colors" style="min-width: 0">
        <HostAccessBanner />
        <router-view></router-view>
      </main>
    </div>
  </div>
</template>

<script setup>
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useMobileNav } from '../composables/useMobileNav'
import Sidebar from '../components/layout/AppSidebar.vue'
import HostAccessBanner from '../components/health/HostAccessBanner.vue'
import { loadConfig } from '../common/storage'

const { navOpen, closeNav } = useMobileNav()
const route = useRoute()
watch(() => route.fullPath, closeNav)

// Swipe left on the drawer closes it
let touchX = null
const onTouchStart = (e) => (touchX = e.touches[0].clientX)
const onTouchEnd = (e) => {
  if (touchX !== null && touchX - e.changedTouches[0].clientX > 60) closeNav()
  touchX = null
}

// Theme management
const mediaQuery = ref(null)

const applyTheme = (theme) => {
  const root = document.documentElement
  root.classList.remove('dark', 'light')

  if (theme === 'auto') {
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
    if (prefersDark) {
      root.classList.add('dark')
    } else {
      root.classList.add('light')
    }
  } else if (theme === 'dark') {
    root.classList.add('dark')
  } else {
    // 'light' is default, explicit class needed for overrides
    root.classList.add('light')
  }
}

const handleSystemThemeChange = () => {
  loadConfig().then((config) => {
    if (config.ui?.theme === 'auto') {
      applyTheme('auto')
    }
  })
}

onMounted(async () => {
  const config = await loadConfig()
  applyTheme(config.ui?.theme || 'light')

  // Listen for system theme changes
  mediaQuery.value = window.matchMedia('(prefers-color-scheme: dark)')
  mediaQuery.value.addEventListener('change', handleSystemThemeChange)

  // Listen for config changes from storage
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.config) {
      const newConfig = changes.config.newValue
      if (newConfig?.ui?.theme) {
        applyTheme(newConfig.ui.theme)
      }
    }
  })
})

onUnmounted(() => {
  if (mediaQuery.value) {
    mediaQuery.value.removeEventListener('change', handleSystemThemeChange)
  }
})
</script>
