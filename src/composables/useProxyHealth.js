import { ref, onMounted, onUnmounted } from 'vue'
import { t } from '../common/i18n'

/** Live health state from the background (see background/health.js). */
export function useProxyHealth() {
  const state = ref({})
  const active = ref(false)
  const monitored = ref([])
  const rechecking = ref(false)

  const apply = (res) => {
    if (!res) return
    state.value = res.state || {}
    if ('active' in res) active.value = !!res.active
    if (res.monitored) monitored.value = res.monitored
  }

  const refresh = async () => {
    try {
      apply(await chrome.runtime.sendMessage({ type: 'HEALTH_GET' }))
    } catch {
      // background not ready
    }
  }

  const recheck = async () => {
    rechecking.value = true
    try {
      apply(await chrome.runtime.sendMessage({ type: 'HEALTH_RECHECK' }))
    } finally {
      rechecking.value = false
    }
  }

  const listener = (msg) => {
    if (msg && msg.type === 'HEALTH_CHANGED') apply(msg)
  }

  /** 'up' | 'down' | 'unknown' | 'off' (not health-checked) */
  const statusOf = (proxyId) => {
    if (!monitored.value.includes(proxyId)) return 'off'
    return state.value[proxyId]?.status || 'unknown'
  }

  const describe = (proxyId) => {
    const s = state.value[proxyId]
    const status = statusOf(proxyId)
    if (status === 'off') return t('healthOff')
    if (!s) return t('healthUnknown')
    const when = new Date(s.checkedAt).toLocaleTimeString()
    return s.status === 'up'
      ? t('healthUpDetail', [String(s.latencyMs), when])
      : t('healthDownDetail', [s.error || '', when])
  }

  onMounted(() => {
    chrome.runtime.onMessage.addListener(listener)
    refresh()
  })
  onUnmounted(() => chrome.runtime.onMessage.removeListener(listener))

  return { state, active, monitored, rechecking, refresh, recheck, statusOf, describe }
}
