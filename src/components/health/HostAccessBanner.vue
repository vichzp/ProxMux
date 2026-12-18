<template>
  <div v-if="missing" class="host-access-banner" role="alert">
    <div class="d-flex align-items-start gap-2">
      <i class="bi bi-exclamation-triangle-fill text-danger"></i>
      <div class="flex-fill">
        <p class="m-0 fw-semibold">{{ $t('hostAccessTitle') }}</p>
        <p class="m-0 mt-1 opacity-75">{{ $t('hostAccessDesc') }}</p>
      </div>
      <button class="btn btn-sm btn-danger text-nowrap" @click="grant">
        {{ $t('hostAccessGrant') }}
      </button>
    </div>
  </div>
</template>

<script setup>
// Firefox MV3 treats host permissions as optional; without them nothing is proxied.
import { ref, onMounted, onUnmounted } from 'vue'
import { allSitesPermission, hasAllSitesAccess } from '../../common/hostAccess'

const missing = ref(false)

const check = async () => {
  if (!__FIREFOX__) return
  missing.value = !(await hasAllSitesAccess())
}

// Must run directly in the click handler: Firefox only allows the request from a user action.
const grant = () => {
  chrome.permissions.request(allSitesPermission()).then(check)
}

onMounted(() => {
  check()
  chrome.permissions.onAdded?.addListener(check)
  chrome.permissions.onRemoved?.addListener(check)
})
onUnmounted(() => {
  chrome.permissions.onAdded?.removeListener(check)
  chrome.permissions.onRemoved?.removeListener(check)
})
</script>

<style scoped>
.host-access-banner {
  margin: 0.5rem;
  padding: 0.625rem 0.75rem;
  border-radius: 0.5rem;
  font-size: 12px;
  border: 1px solid rgba(239, 68, 68, 0.4);
  background: rgba(239, 68, 68, 0.08);
  color: var(--ui-text-primary);
}
</style>
