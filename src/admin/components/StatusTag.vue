<script setup>
// 订单状态胶囊。文字来自 STATUS_META（商城也用它，不改）；颜色用后台的 .st-* 配色，没有时退回 STATUS_META 的颜色。
import { STATUS_META } from '@/constants/order'

defineProps({ status: { type: String, required: true } })
</script>

<template>
  <span class="status" :class="'st-' + status" :style="{ '--fallback': STATUS_META[status]?.color }">
    <i />{{ STATUS_META[status]?.text || status }}
  </span>
</template>

<style scoped>
.status {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  padding: 2px 9px;
  font-size: 12px;
  font-weight: 600;
  line-height: 20px;
  white-space: nowrap;
  color: var(--tone, var(--fallback, var(--text-2)));
  background: var(--tint, var(--info-tint));
  border-radius: 999px;
}
i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.status.big {
  padding: 4px 12px;
  font-size: 14px;
  line-height: 22px;
}
</style>
