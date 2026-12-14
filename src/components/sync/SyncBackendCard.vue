<template>
  <section class="mb-5">
    <div class="ui-card-label">
      <span class="label-text">{{ $t('lblSyncBackend') }}</span>
    </div>
    <div class="ui-card rounded-xl border shadow-sm transition-colors px-4 py-3">
      <div class="sync-grid">
        <label class="text-sm fw-medium ui-text-primary" for="syncType">{{ $t('lblSyncBackendType') }}</label>
        <select id="syncType" v-model="form.type" class="form-select ui-input rounded-lg border text-sm">
          <option value="browser">{{ $t('optSyncBrowser') }}</option>
          <option value="webdav">WebDAV</option>
          <option value="s3">{{ $t('optSyncS3') }}</option>
        </select>

        <template v-if="form.type === 'webdav'">
          <label class="text-sm ui-text-primary" for="davUrl">{{ $t('lblSyncFileUrl') }}</label>
          <input id="davUrl" v-model.trim="form.url" class="ui-input rounded-lg border text-sm px-2"
            placeholder="https://dav.example.com/proxmux/config.json" autocomplete="off" />
          <label class="text-sm ui-text-primary" for="davUser">{{ $t('lblSyncUsername') }}</label>
          <input id="davUser" v-model.trim="form.username" class="ui-input rounded-lg border text-sm px-2" autocomplete="off" />
          <label class="text-sm ui-text-primary" for="davPass">{{ $t('lblSyncPassword') }}</label>
          <input id="davPass" v-model="form.password" type="password" class="ui-input rounded-lg border text-sm px-2" autocomplete="new-password" />
        </template>

        <template v-if="form.type === 's3'">
          <label class="text-sm ui-text-primary" for="s3Endpoint">{{ $t('lblSyncEndpoint') }}</label>
          <input id="s3Endpoint" v-model.trim="form.endpoint" class="ui-input rounded-lg border text-sm px-2"
            placeholder="https://s3.example.com" autocomplete="off" />
          <label class="text-sm ui-text-primary" for="s3Region">{{ $t('lblSyncRegion') }}</label>
          <input id="s3Region" v-model.trim="form.region" class="ui-input rounded-lg border text-sm px-2" placeholder="us-east-1" autocomplete="off" />
          <label class="text-sm ui-text-primary" for="s3Bucket">{{ $t('lblSyncBucket') }}</label>
          <input id="s3Bucket" v-model.trim="form.bucket" class="ui-input rounded-lg border text-sm px-2" autocomplete="off" />
          <label class="text-sm ui-text-primary" for="s3Key">{{ $t('lblSyncObjectKey') }}</label>
          <input id="s3Key" v-model.trim="form.key" class="ui-input rounded-lg border text-sm px-2" placeholder="proxmux/config.json" autocomplete="off" />
          <label class="text-sm ui-text-primary" for="s3Ak">{{ $t('lblSyncAccessKey') }}</label>
          <input id="s3Ak" v-model.trim="form.accessKeyId" class="ui-input rounded-lg border text-sm px-2" autocomplete="off" />
          <label class="text-sm ui-text-primary" for="s3Sk">{{ $t('lblSyncSecretKey') }}</label>
          <input id="s3Sk" v-model="form.secretAccessKey" type="password" class="ui-input rounded-lg border text-sm px-2" autocomplete="new-password" />
          <span></span>
          <div class="form-check">
            <input id="s3PathStyle" v-model="form.pathStyle" class="form-check-input" type="checkbox" />
            <label class="form-check-label text-sm ui-text-secondary" for="s3PathStyle">{{ $t('lblSyncPathStyle') }}</label>
          </div>
        </template>

        <label class="text-sm ui-text-primary" for="syncPass">{{ $t('lblSyncPassphrase') }}</label>
        <div>
          <input id="syncPass" v-model="form.passphrase" type="password" class="ui-input rounded-lg border text-sm px-2 w-100"
            autocomplete="new-password" />
          <p class="text-xs ui-text-secondary mt-1 m-0">{{ $t('descSyncPassphrase') }}</p>
        </div>
      </div>

      <div class="d-flex flex-wrap align-items-center gap-2 mt-3">
        <button @click="onSave" :disabled="busy"
          class="fw-medium ui-button-primary border rounded-lg transition-colors d-flex align-items-center gap-2 px-3 py-1.5">
          <i class="bi bi-check2 text-sm"></i><span class="text-sm">{{ $t('btnSave') }}</span>
        </button>
        <button @click="onTest" :disabled="busy"
          class="fw-medium ui-button-secondary border rounded-lg transition-colors d-flex align-items-center gap-2 px-3 py-1.5">
          <i class="bi bi-plug text-sm" :class="{ 'animate-pulse': busy }"></i><span class="text-sm">{{ $t('btnSyncTest') }}</span>
        </button>
        <span v-if="status" class="text-xs" :class="statusOk ? 'text-success' : 'text-danger'">{{ status }}</span>
      </div>
    </div>
  </section>
</template>

<script setup>
import { reactive, ref, onMounted } from 'vue'
import { loadBackendSettings, saveBackendSettings } from '../../common/sync/backends'
import { readCloud } from '../../common/storage'
import { t } from '../../common/i18n'
import { toast } from '../../options/utils/toast'

const emit = defineEmits(['saved'])

const form = reactive({
  type: 'browser',
  url: '',
  username: '',
  password: '',
  endpoint: '',
  region: 'us-east-1',
  bucket: '',
  key: 'proxmux/config.json',
  accessKeyId: '',
  secretAccessKey: '',
  pathStyle: true,
  passphrase: ''
})
const busy = ref(false)
const status = ref('')
const statusOk = ref(false)

onMounted(async () => Object.assign(form, await loadBackendSettings()))

// Keep only the fields the chosen backend uses, so stale credentials don't linger
function settingsFromForm() {
  const base = { type: form.type, passphrase: form.passphrase }
  if (form.type === 'webdav') return { ...base, url: form.url, username: form.username, password: form.password }
  if (form.type === 's3') {
    const { endpoint, region, bucket, key, accessKeyId, secretAccessKey, pathStyle } = form
    return { ...base, endpoint, region, bucket, key, accessKeyId, secretAccessKey, pathStyle }
  }
  return base
}

function originOf(s) {
  try {
    const u = new URL(s.type === 'webdav' ? s.url : s.endpoint)
    return `${u.protocol}//${u.hostname}/*`
  } catch {
    return null
  }
}

// Firefox grants host permissions only on request, and only straight from a click: call this
// before any await in the handler. It resolves at once, without a prompt, if already granted.
function ensureHostAccess(s) {
  if (s.type === 'browser' || !chrome.permissions?.request) return Promise.resolve(true)
  const origin = originOf(s)
  if (!origin) return Promise.resolve(true)
  return chrome.permissions.request({ origins: [origin] }).catch(() => false)
}

async function onSave() {
  const s = settingsFromForm()
  busy.value = true
  try {
    await ensureHostAccess(s)
    await saveBackendSettings(s)
    status.value = ''
    toast.success(t('msgSyncBackendSaved'))
    emit('saved')
  } catch (e) {
    toast.error(e.message || String(e))
  } finally {
    busy.value = false
  }
}

async function onTest() {
  const s = settingsFromForm()
  busy.value = true
  status.value = ''
  try {
    await ensureHostAccess(s)
    const cloud = await readCloud(s)
    statusOk.value = true
    if (!cloud) status.value = t('msgSyncTestEmpty')
    else if (!cloud.payload) status.value = t('msgSyncTestLocked', [String(cloud.meta.version ?? '?')])
    else
      status.value = t('msgSyncTestFound', [String(cloud.meta.version ?? '?'), cloud.meta.device || '-'])
  } catch (e) {
    statusOk.value = false
    status.value = e.message || String(e)
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.sync-grid {
  display: grid;
  grid-template-columns: minmax(8rem, max-content) 1fr;
  gap: 0.5rem 1rem;
  align-items: center;
}
.sync-grid input:not([type='checkbox']),
.sync-grid select {
  height: 2rem;
}
@media (max-width: 576px) {
  .sync-grid {
    grid-template-columns: 1fr;
  }
}
</style>
