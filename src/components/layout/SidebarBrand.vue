<template>
  <div
    class="brand-section d-flex align-items-center px-3 transition-colors ui-bg-card"
    style="height: 6rem"
  >
    <img src="../../assets/icons/proxmux/proxmux-mark.svg" alt="" class="brand-mark" />
    <!-- Brand Text -->
    <span class="brand-text d-flex align-items-center">ProxMux</span>
  </div>
</template>

<style scoped>
.brand-section {
  gap: 4px;
}

.brand-mark {
  width: 44px;
  height: 44px;
  margin-right: 10px;
  flex-shrink: 0;
}

.brand-text {
  font-size: 24px;
  font-weight: 900;
  height: 36px;
  color: var(--ui-text-primary);
  white-space: nowrap;
}
</style>
