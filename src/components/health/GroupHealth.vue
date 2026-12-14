<template>
  <div v-if="active && groups.length" class="mb-2">
    <div class="d-flex align-items-center justify-content-between pe-2">
      <h3 class="section-heading m-0">{{ $t('healthHeading') }}</h3>
      <button
        class="btn btn-sm btn-link p-0 text-decoration-none recheck"
        :disabled="rechecking"
        @click="recheck"
      >
        <i class="bi bi-arrow-repeat me-1" :class="{ spin: rechecking }"></i>
        {{ $t('healthRecheck') }}
      </button>
    </div>
    <div v-for="g in groups" :key="g.id" class="group-row">
      <span class="group-name text-truncate">{{ g.name }}</span>
      <span class="members">
        <span
          v-for="pid in g.members"
          :key="pid"
          class="member"
          :class="{ dim: statusOf(pid) === 'down' }"
          :title="`${proxyName(pid)}: ${describe(pid)}`"
        >
          <HealthDot :status="statusOf(pid)" :title="describe(pid)" />
          <span class="text-truncate">{{ proxyName(pid) }}</span>
        </span>
      </span>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import HealthDot from './HealthDot.vue'
import { useProxyHealth } from '../../composables/useProxyHealth'

const props = defineProps({ config: Object })
const { active, rechecking, recheck, statusOf, describe } = useProxyHealth()

const groups = computed(() =>
  Object.values(props.config?.proxyGroups || {})
    .filter((g) => g.healthCheck !== false)
    .map((g) => ({
      id: g.id,
      name: g.name,
      members: (g.proxies || []).filter((pid) => props.config?.proxies?.[pid])
    }))
    .filter((g) => g.members.length)
)

const proxyName = (pid) => {
  const p = props.config?.proxies?.[pid]
  return p ? p.label || p.host : pid
}
</script>

<style scoped>
.group-row {
  display: flex;
  gap: 8px;
  padding: 0.25rem 0.75rem;
  font-size: 12px;
  align-items: baseline;
}
.group-name {
  flex: 0 0 72px;
  color: var(--ui-text-secondary);
}
.members {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  min-width: 0;
}
.member {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 130px;
  color: var(--ui-text-primary);
}
.member.dim {
  opacity: 0.55;
}
.recheck {
  font-size: 11px;
}
.spin {
  display: inline-block;
  animation: spin 0.9s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
