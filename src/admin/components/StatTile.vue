<script setup>
// 指标卡：标签 + 数值 + （可选）和上一期比的变化。
// 变化的颜色 = 方向 × 涨了是不是好事（退款涨了是坏事），并配箭头和文字，不单靠颜色。
import { computed } from 'vue'
import { C } from '../utils/charts'

const props = defineProps({
  label: { type: String, required: true },
  value: { type: String, required: true },
  /** 本期、上期的原始数值，用来算变化 */
  current: { type: Number, default: null },
  previous: { type: Number, default: null },
  compareLabel: { type: String, default: '较昨日' },
  upIsGood: { type: Boolean, default: true },
  hint: { type: String, default: '' },
  clickable: { type: Boolean, default: false },
})
defineEmits(['click'])

const delta = computed(() => {
  const { current: c, previous: p } = props
  if (c === null || p === null) return null
  if (c === p) return { text: '持平', color: '#666', arrow: '' }
  const up = c > p
  const text = p === 0 ? '新增' : `${Math.abs(((c - p) / p) * 100).toFixed(1)}%`
  return { text, arrow: up ? '↑' : '↓', color: up === props.upIsGood ? C.good : C.bad }
})
</script>

<template>
  <div class="tile" :class="{ clickable }" @click="clickable && $emit('click')">
    <div class="label">{{ label }}</div>
    <div class="value">{{ value }}</div>
    <div v-if="delta" class="delta">
      <span :style="{ color: delta.color }">{{ delta.arrow }} {{ delta.text }}</span>
      <span class="muted">{{ compareLabel }}</span>
    </div>
    <div v-else-if="hint" class="delta muted">{{ hint }}</div>
  </div>
</template>

<style scoped>
.tile {
  min-width: 0;
  padding: 16px 18px;
  background: #fff;
  border-radius: 8px;
}
.tile.clickable {
  cursor: pointer;
  transition: box-shadow 0.15s;
}
.tile.clickable:hover {
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.06);
}
.label {
  font-size: 13px;
  color: #666;
}
.value {
  margin-top: 6px;
  font-size: 26px;
  font-weight: 600;
  line-height: 1.2;
  white-space: nowrap;
}
.delta {
  display: flex;
  gap: 6px;
  margin-top: 6px;
  font-size: 12px;
}
</style>
