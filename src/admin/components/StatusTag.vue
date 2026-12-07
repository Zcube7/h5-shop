<script setup>
import { STATUS_META } from '@/constants/order'

defineProps({ status: { type: String, required: true } })
</script>

<template>
  <span class="status" :style="{ color: STATUS_META[status]?.color }">
    <i :style="{ background: STATUS_META[status]?.color }" />{{ STATUS_META[status]?.text || status }}
  </span>
</template>

<style scoped>
.status {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  white-space: nowrap;
}
i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}
</style>
