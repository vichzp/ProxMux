/**
 * Periodic pull for remote sync backends (WebDAV, S3). Browser account sync needs no polling:
 * chrome.storage.sync changes arrive through storage.onChanged (see index.js).
 */
import { loadConfig, syncFromCloud } from '../common/storage'
import { loadBackendSettings } from '../common/sync/backends'

const ALARM = 'proxmuxSyncPull'
const PERIOD_MIN = 15

async function ensureAlarm() {
  if (!(await chrome.alarms.get(ALARM))) {
    chrome.alarms.create(ALARM, { delayInMinutes: PERIOD_MIN, periodInMinutes: PERIOD_MIN })
  }
}

export async function pullIfRemote() {
  const [config, backend] = await Promise.all([loadConfig(), loadBackendSettings()])
  if (!config.sync?.enabled || backend.type === 'browser') return false
  return syncFromCloud()
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) pullIfRemote().catch((e) => console.warn('ProxMux: sync pull failed', e))
})

ensureAlarm().catch(() => {})
