import { ref } from 'vue'

// The ProxMux mark carries its own background, so light and dark themes share it
import lightIconUrl from '../assets/icons/proxmux/proxmux-mark.svg'
const darkIconUrl = lightIconUrl

export function useMonitorTheme() {
  const isDark = ref(false)

  const applyTheme = (theme) => {
    const root = document.documentElement
    root.classList.remove('dark')

    if (theme === 'auto') {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
      isDark.value = prefersDark
      if (prefersDark) root.classList.add('dark')
    } else if (theme === 'dark') {
      root.classList.add('dark')
      isDark.value = true
    } else {
      isDark.value = false
    }
  }

  return {
    isDark,
    applyTheme,
    darkIconUrl,
    lightIconUrl
  }
}
