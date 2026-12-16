<script setup>
// 空状态：图标 + 一句说明，可在默认插槽放一个操作按钮。
import { Box } from '@element-plus/icons-vue'

defineProps({
  text: { type: String, default: '暂无数据' },
  icon: { type: [Object, Function], default: () => Box },
  compact: { type: Boolean, default: false },
})
</script>

<template>
  <div class="empty-state" :class="{ compact }" role="status">
    <span class="icon" aria-hidden="true"><el-icon :size="compact ? 18 : 22"><component :is="icon" /></el-icon></span>
    <div class="text">{{ text }}</div>
    <div v-if="$slots.default" class="act"><slot /></div>
  </div>
</template>

<style scoped>
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 40px 16px;
  text-align: center;
}
.empty-state.compact {
  gap: 6px;
  padding: 20px 12px;
}
.icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  color: #94a3b8;
  background: var(--fill);
  border-radius: 50%;
}
.compact .icon {
  width: 34px;
  height: 34px;
}
.text {
  font-size: 13px;
  color: var(--text-3);
}
</style>
