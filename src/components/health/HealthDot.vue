<template>
  <span
    class="health-dot"
    :class="`health-${status}`"
    :title="title"
    role="img"
    :aria-label="title"
  ></span>
</template>

<script setup>
defineProps({
  status: { type: String, default: 'unknown' }, // up | down | unknown | off
  title: { type: String, default: '' }
})
</script>

<style scoped>
.health-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}
.health-up {
  background: #10b981;
}
.health-down {
  background: #ef4444;
}
.health-unknown {
  background: transparent;
  border: 1.5px solid #94a3b8;
}
.health-off {
  display: none;
}
</style>
