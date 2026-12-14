import { ref, reactive, computed } from 'vue'
import {
  loadConfig,
  saveGeneralSettings,
  syncToCloud,
  syncFromCloud,
  exportConfig,
  importConfig,
  clearLocalConfig,
  clearCloudConfig,
  readCloud
} from '../common/storage'
import { DEFAULT_CONFIG } from '../common/config'
import { t } from '../common/i18n'
import { toast } from '../options/utils/toast'

export function useDataSync() {
  const config = reactive(JSON.parse(JSON.stringify(DEFAULT_CONFIG)))
  const cloudConfig = ref(null)
  const showConflictModal = ref(false)
  const softwareVersion = ref('Unknown')
  const cloudNewer = ref(false)

  const loadLocalData = async () => {
    try {
      const manifest = chrome.runtime.getManifest()
      softwareVersion.value = manifest.version || 'Unknown'
    } catch (e) {
      softwareVersion.value = 'Dev Build'
    }
    const loaded = await loadConfig()
    Object.assign(config, loaded)
    compareVersions()
  }

  const cloudLocked = ref(false)
  const cloudError = ref('')

  const loadCloudData = async () => {
    cloudLocked.value = false
    cloudError.value = ''
    try {
      const cloud = await readCloud()
      if (!cloud) {
        cloudConfig.value = null
      } else if (!cloud.payload) {
        // Encrypted with a passphrase this device doesn't have: show the meta only
        cloudLocked.value = true
        cloudConfig.value = { version: cloud.meta.version, timestamp: cloud.meta.timestamp }
      } else {
        cloudConfig.value = {
          ...cloud.payload,
          version: cloud.meta.version || cloud.payload.version,
          timestamp: cloud.payload.timestamp || cloud.meta.timestamp,
          device: cloud.meta.device
        }
      }
      compareVersions()
    } catch (e) {
      console.error('Failed to load cloud data', e)
      cloudConfig.value = null
      cloudError.value = e.message || String(e)
    }
  }

  const compareVersions = () => {
    const localVer = config.version || 1
    const cloudVer = cloudConfig.value?.version || 0
    cloudNewer.value = cloudVer > localVer
  }

  const handleSyncToCloud = async (force = false) => {
    try {
      await syncToCloud(config, force)
      toast.success(t('msgSyncedToCloud'))
      showConflictModal.value = false
      await loadLocalData()
      await loadCloudData()
      return true
    } catch (e) {
      if (e.message === 'SYNC_CONFLICT') {
        // Fetch latest cloud data so the modal shows accurate compare info
        await loadCloudData()
        showConflictModal.value = true
        toast.error(t('msgSyncConflictStatus') || 'Sync conflict detected.')
      } else {
        toast.error('Failed to sync to cloud')
      }
      return false
    }
  }

  const handleSyncFromCloud = async () => {
    const success = await syncFromCloud(true)
    if (success) {
      toast.success(t('msgSyncedFromCloud'))
      showConflictModal.value = false
      await loadLocalData()
      await loadCloudData()
    } else {
      toast.error(t('msgSyncFromCloudFailed'))
    }
  }

  const toggleAutoSync = async (enabled) => {
    config.sync.enabled = enabled
    if (enabled) {
      await loadCloudData()
      if (cloudNewer.value) {
        showConflictModal.value = true
      } else {
        await saveGeneralSettings(config, false, true)
        // Trigger immediate sync to ensure data is pushed and user gets feedback
        const success = await handleSyncToCloud()
        if (success) {
          toast.success(t('msgAutoSyncEnabled'))
        } else {
          // Revert auto sync if push failed
          config.sync.enabled = false
          await saveGeneralSettings(config, true, true)
        }
      }
    } else {
      await saveGeneralSettings(config, true, true)
    }
  }

  const resolveConflictCloud = async () => {
    const success = await handleSyncToCloud(true)
    if (success) {
      config.sync.enabled = true
      await saveGeneralSettings(config, false, true)
      toast.success(t('msgLocalPushedAutoSync'))
    }
  }

  const resolveConflictLocal = async () => {
    const success = await syncFromCloud(true)
    if (success) {
      await loadLocalData()
      config.sync.enabled = true
      await saveGeneralSettings(config, true, true)
      toast.success(t('msgSyncedFromCloudAutoSync'))
      showConflictModal.value = false
    }
  }

  return {
    config,
    cloudConfig,
    showConflictModal,
    softwareVersion,
    cloudNewer,
    cloudLocked,
    cloudError,
    loadLocalData,
    loadCloudData,
    handleSyncToCloud,
    handleSyncFromCloud,
    toggleAutoSync,
    resolveConflictCloud,
    resolveConflictLocal,
    cancelAutoSync: async () => {
      showConflictModal.value = false
      config.sync.enabled = false
      await saveGeneralSettings(config, true, true)
    }
  }
}
