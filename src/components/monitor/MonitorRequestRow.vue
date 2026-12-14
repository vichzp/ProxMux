<template>
  <div
    class="request-row d-flex align-items-center gap-3 px-4 py-2 border-bottom font-mono text-xs"
    :class="{ expanded }"
    style="min-width: 1050px"
    @click="expanded = !expanded"
  >
    <div style="width: 80px" class="mc-time ui-text-primary flex-shrink-0">
      {{ formatTime(request.startTime) }}
    </div>
    <!-- URL, with the host highlighted: click the host to copy it, anywhere else to copy the URL -->
    <div class="mc-url request-url text-truncate" style="flex: 1 1 0; min-width: 240px">
      <span
        v-if="urlParts.host"
        class="url-seg url-rest"
        :title="$t('tipCopyUrl')"
        @click.stop="$emit('copy', request.url)"
        >{{ urlParts.before }}</span
      ><span
        v-if="urlParts.host"
        class="url-seg url-host"
        :title="$t('tipCopyDomain')"
        @click.stop="$emit('copy', urlParts.host)"
        >{{ urlParts.host }}</span
      ><span
        class="url-seg url-rest"
        :title="$t('tipCopyUrl')"
        @click.stop="$emit('copy', request.url)"
        >{{ urlParts.host ? urlParts.after : request.url }}</span
      >
    </div>

    <div
      style="width: 150px"
      class="mc-pattern text-truncate ui-text-primary d-flex align-items-center flex-shrink-0"
      :title="ruleLabel"
    >
      <template v-if="request.ruleSource">
        <i
          class="bi bi-diagram-3 me-2 ui-text-tertiary"
          :title="request.ruleSource"
          style="cursor: pointer"
        ></i>
      </template>
      <span class="text-truncate" :class="{ 'ui-text-tertiary': request.wholeProfile }">{{ ruleLabel }}</span>
    </div>
    <div style="width: 120px" class="mc-proxy ui-text-primary flex-shrink-0" :title="request.proxyUsed">
      <span v-if="request.proxyUsed" class="ui-tag ui-tag-default">{{ request.proxyUsed }}</span>
      <span v-else class="ui-text-primary">-</span>
    </div>
    <div
      style="width: 120px"
      class="mc-ip text-truncate ui-text-primary d-flex align-items-center gap-2 flex-shrink-0 cursor-copy"
      :title="request.ip || '-'"
      @click.stop="$emit('copy', request.ip)"
    >
      <span v-if="request.fromCache" class="ui-text-tertiary" :title="$t('lblFromCache')">
        <i class="bi bi-database-fill-check"></i>
      </span>
      <span>{{ getIpDisplay(request.ip) }}</span>
    </div>
    <div style="width: 60px" class="mc-method flex-shrink-0">
      <span class="ui-tag ui-tag-default" :class="getMethodClass(request.method)">{{
        request.method
      }}</span>
    </div>
    <div style="width: 60px" class="mc-status flex-shrink-0">
      <span
        v-if="request.status"
        class="ui-tag ui-tag-default"
        :class="getStatusClass(request.status)"
      >
        {{ request.status }}
      </span>
      <span v-else class="ui-tag ui-tag-warning">
        <i class="bi bi-arrow-repeat"></i>
      </span>
    </div>
    <div style="width: 70px" class="mc-dur text-end ui-text-primary flex-shrink-0">
      {{ request.duration ? `${request.duration}ms` : '-' }}
    </div>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import { normalizeIp } from '../../common/validation'
import { t } from '../../common/i18n'

const props = defineProps({
  request: { type: Object, required: true },
  ipTags: { type: Object, default: () => ({}) }
})

defineEmits(['copy'])

// Phone layout: tapping a card shows its time and IP
const expanded = ref(false)

const ruleLabel = computed(() =>
  props.request.wholeProfile ? t('lblActiveProfile') : props.request.matchedRule || t('lblDefault')
)

// Split the URL around its host so the host can be highlighted and copied on its own
const urlParts = computed(() => {
  const url = props.request.url || ''
  try {
    const host = new URL(url).hostname
    const at = url.indexOf(host)
    if (!host || at < 0) return { host: '' }
    return { before: url.slice(0, at), host, after: url.slice(at + host.length) }
  } catch {
    return { host: '' }
  }
})

function formatTime(timestamp) {
  if (!timestamp) return '-'
  const date = new Date(timestamp)
  return date.toLocaleTimeString('en-US', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    fractionalSecondDigits: 3
  })
}

function getIpDisplay(ip) {
  if (!ip) return '-'
  const cleanIp = normalizeIp(ip)
  return props.ipTags[cleanIp] || props.ipTags[ip] || ip
}

const getMethodClass = (method) => {
  const classes = {
    GET: 'ui-tag-primary',
    POST: 'ui-tag-success',
    PUT: 'ui-tag-warning',
    DELETE: 'ui-tag-danger',
    PATCH: 'ui-tag-info'
  }
  return classes[method] || ''
}

const getStatusClass = (status) => {
  if (status >= 200 && status < 300) return 'ui-tag-success'
  if (status >= 300 && status < 400) return 'ui-tag-info'
  if (status >= 400) return 'ui-tag-danger'
  return 'ui-tag-warning'
}
</script>

<style scoped>
.url-seg {
  cursor: copy;
  border-radius: 3px;
}
.url-rest {
  color: var(--ui-text-primary);
}
.url-host {
  color: var(--ui-url-host);
  font-weight: 600;
}
/* Hover shows what a click copies: the host alone, or the whole URL */
.url-host:hover {
  background: color-mix(in srgb, var(--ui-url-host) 22%, transparent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--ui-url-host) 45%, transparent);
}
.request-url:has(.url-rest:hover) .url-seg {
  background: rgba(var(--bs-primary-rgb), 0.22);
}
.request-url:has(.url-rest:hover) .url-seg:not(:first-child) {
  border-top-left-radius: 0;
  border-bottom-left-radius: 0;
}
.request-url:has(.url-rest:hover) .url-seg:not(:last-child) {
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
}
</style>
