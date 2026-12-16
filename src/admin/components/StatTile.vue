<script setup>
// 指标卡：图标 + 标签 + 数值 + （可选）和上一期比的变化。
// 变化的颜色 = 方向 × 涨了是不是好事（退款涨了是坏事），并配箭头和文字，不单靠颜色。
// tone：default 普通；attention 有待办时用品牌橙强调；quiet 次要指标。
// attention 配合 count 使用：count 为 0 时自动变淡，表示没有要处理的。
import { computed } from 'vue'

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
  icon: { type: [Object, Function], default: null },
  tone: { type: String, default: 'default' },
  /** 待办数量。给了就按有无待办切换强调和变淡 */
  count: { type: Number, default: null },
})
defineEmits(['click'])

const delta = computed(() => {
  const { current: c, previous: p } = props
  if (c === null || p === null) return null
  if (c === p) return { text: '持平', kind: 'flat', arrow: '' }
  const up = c > p
  const text = p === 0 ? '新增' : `${Math.abs(((c - p) / p) * 100).toFixed(1)}%`
  return { text, arrow: up ? '↑' : '↓', kind: up === props.upIsGood ? 'good' : 'bad' }
})
const state = computed(() => {
  if (props.count === null) return props.tone
  return props.count > 0 ? props.tone : 'idle'
})
</script>

<template>
  <div
    class="tile"
    :class="[`tone-${state}`, { clickable }]"
    :role="clickable ? 'button' : undefined"
    :tabindex="clickable ? 0 : undefined"
    @click="clickable && $emit('click')"
    @keydown.enter="clickable && $emit('click')"
  >
    <div class="top">
      <span v-if="icon" class="icon" aria-hidden="true"><el-icon :size="16"><component :is="icon" /></el-icon></span>
      <span class="label">{{ label }}</span>
      <span v-if="state === 'attention'" class="flag">待处理</span>
    </div>
    <div class="value num">{{ value }}</div>
    <div v-if="delta" class="delta">
      <span class="change" :class="delta.kind">{{ delta.arrow }} {{ delta.text }}</span>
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
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
  transition: box-shadow 0.15s, border-color 0.15s, transform 0.15s;
}
.tile.clickable {
  cursor: pointer;
}
.tile.clickable:hover,
.tile.clickable:focus-visible {
  border-color: #cfd8e6;
  box-shadow: var(--shadow-hover);
  outline: none;
}
.top {
  display: flex;
  gap: 8px;
  align-items: center;
  min-width: 0;
}
.icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  color: var(--accent);
  background: var(--accent-tint);
  border-radius: 8px;
}
.label {
  min-width: 0;
  overflow: hidden;
  font-size: 13px;
  color: var(--text-2);
  white-space: nowrap;
  text-overflow: ellipsis;
}
.flag {
  flex: none;
  margin-left: auto;
  padding: 1px 7px;
  font-size: 11px;
  font-weight: 650;
  color: var(--brand-ink);
  background: var(--brand-tint);
  border-radius: 999px;
}
.value {
  margin-top: 10px;
  font-size: 26px;
  font-weight: 650;
  line-height: 1.2;
  color: var(--text-1);
  white-space: nowrap;
}
.delta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.5;
}
.change {
  padding: 0 6px;
  font-weight: 600;
  border-radius: 999px;
  color: var(--text-2);
  background: var(--info-tint);
}
.change.good {
  color: var(--good);
  background: var(--good-tint);
}
.change.bad {
  color: var(--bad);
  background: var(--bad-tint);
}

/* 有待处理：橙色左边和图标，数字更醒目 */
.tone-attention {
  border-color: #ffc4d9;
  background: linear-gradient(180deg, #fff5f9, #fff 60%);
}
.tone-attention .icon {
  color: #fff;
  background: var(--brand);
}
.tone-attention .value {
  font-size: 30px;
  color: var(--brand-ink);
}
/* 没有待办：变淡，不抢注意力 */
.tone-idle {
  box-shadow: none;
}
.tone-idle .icon {
  color: #94a3b8;
  background: var(--fill);
}
.tone-idle .value {
  color: #94a3b8;
}
.tone-quiet .icon {
  color: var(--text-3);
  background: var(--fill);
}
.tone-quiet .value {
  font-size: 22px;
}
</style>
