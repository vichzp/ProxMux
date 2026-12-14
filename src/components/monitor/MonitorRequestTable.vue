<template>
  <div
    class="flex-1 overflow-auto custom-scrollbar position-relative"
    style="background: var(--ui-bg-card)"
  >
    <!-- Table Header (Sticky) -->
    <div
      class="monitor-table-head d-flex align-items-center gap-3 px-4 py-2 border-bottom text-xs font-semibold ui-text-tertiary text-uppercase position-sticky top-0"
      style="background: var(--ui-bg-subtle); min-width: 1050px; z-index: 10"
    >
      <div style="width: 80px" class="flex-shrink-0">{{ $t('colTime') }}</div>
      <div style="flex: 1 1 0; min-width: 240px" class="d-flex align-items-center gap-1">
        {{ $t('colURL') }} <i class="bi bi-clipboard text-muted opacity-50 text-xxs"></i>
      </div>
      <div style="width: 150px" class="flex-shrink-0">{{ $t('colPattern') }}</div>
      <div style="width: 120px" class="flex-shrink-0">{{ $t('colProxyName') }}</div>
      <div style="width: 120px" class="flex-shrink-0 d-flex align-items-center gap-1">
        {{ $t('colIP') }} <i class="bi bi-clipboard text-muted opacity-50 text-xxs"></i>
      </div>
      <div style="width: 60px" class="flex-shrink-0">{{ $t('colMethod') }}</div>
      <div style="width: 60px" class="flex-shrink-0">{{ $t('colStatus') }}</div>
      <div style="width: 70px" class="text-end flex-shrink-0">{{ $t('colDuration') }}</div>
    </div>

    <!-- Request List -->
    <div v-if="requests.length > 0">
      <MonitorRequestRow
        v-for="request in requests"
        :key="request.id"
        :request="request"
        :ipTags="ipTags"
        @copy="$emit('copy', $event)"
      />
    </div>

    <!-- Empty State -->
    <div
      v-else
      class="d-flex flex-column align-items-center justify-content-center py-5 ui-text-tertiary"
    >
      <i class="bi bi-inbox fs-1 mb-2"></i>
      <template v-if="monitoringOff">
        <span class="text-sm">{{ $t('msgMonitoringOff') }}</span>
        <span class="text-xs mt-1">{{ $t('msgMonitoringOffHint') }}</span>
      </template>
      <template v-else>
        <span class="text-sm">{{ $t('msgNoRequests') }}</span>
        <span class="text-xs mt-1">{{ $t('msgNavigateToSeeRequests') }}</span>
      </template>
    </div>
  </div>
</template>

<script setup>
import MonitorRequestRow from './MonitorRequestRow.vue'

defineProps({
  requests: { type: Array, required: true },
  ipTags: { type: Object, default: () => ({}) },
  monitoringOff: { type: Boolean, default: false }
})

defineEmits(['copy'])
</script>
