<script setup>
import { VIP_COLORS, VIP_NAMES } from '@/constants/vip'

defineProps({ level: { type: Number, default: 0 } })
</script>

<template>
  <span class="vip" :style="{ color: VIP_COLORS[level], borderColor: VIP_COLORS[level] }">{{ VIP_NAMES[level] }}</span>
</template>

<style scoped>
.vip {
  display: inline-block;
  padding: 0 6px;
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
  white-space: nowrap;
  border: 1px solid;
  border-radius: 9px;
}
</style>
