<script setup>
// 订单进度条：一眼看出订单走到哪一步。只读订单里已有的时间和状态，不改任何数据。
// 陪玩服务：下单 → 派单 → 接单 → 服务 → 完成；其他商品：下单 → 付款 → 发货 → 完成。
// 取消、退款另起一行说明，不混进主流程。
import { computed } from 'vue'
import { STATUS_META } from '@/constants/order'
import { dateTime } from '../utils/fmt'

const props = defineProps({ order: { type: Object, required: true } })

const SERVICE = ['下单', '派单', '接单', '服务', '完成']
const GOODS = ['下单', '付款', '发货', '完成']
// 每个状态停在第几步（这一步正在进行）。completed 表示全部完成。
const SERVICE_AT = { pending: 0, dispatching: 1, assigned: 2, awaitingStart: 3, serving: 3, confirming: 4, completed: 5 }
const GOODS_AT = { pending: 1, delivering: 2, completed: 4 }
const BRANCH = ['cancelled', 'refunding', 'refunded']

const service = computed(() => props.order.goods?.deliverMode === 'service')
const branch = computed(() => (BRANCH.includes(props.order.status) ? props.order.status : ''))

// 进入分支状态前走到了哪一步：用已有的时间推断
function reached(o) {
  if (service.value) {
    if (o.deliveredAt) return 5
    if (o.firstStartedAt) return 4
    if (o.acceptedAt) return 3
    if (o.dispatchedAt) return 2
    return 1
  }
  if (o.deliveredAt) return 4
  if (o.paidAt) return 2
  return 1
}

const steps = computed(() => {
  const o = props.order
  const labels = service.value ? SERVICE : GOODS
  const at = branch.value ? reached(o) : (service.value ? SERVICE_AT : GOODS_AT)[o.status] ?? 0
  const times = service.value
    ? [o.createdAt, o.dispatchedAt, o.acceptedAt, o.firstStartedAt, o.deliveredAt]
    : [o.createdAt, o.paidAt, o.deliveredAt, o.deliveredAt]
  return labels.map((label, i) => ({
    label,
    time: i < at && times[i] ? dateTime(times[i]).slice(5) : '',
    state: i < at ? 'done' : i === at && !branch.value ? 'current' : 'todo',
  }))
})
const branchTime = computed(() => {
  const o = props.order
  return { cancelled: o.cancelledAt, refunding: o.refundRequestedAt, refunded: o.refundedAt }[branch.value]
})
</script>

<template>
  <div class="order-steps">
    <ol :class="{ halted: branch }" :aria-label="'订单进度：' + (STATUS_META[order.status]?.text || order.status)">
      <li v-for="(s, i) in steps" :key="s.label" :class="s.state" :aria-current="s.state === 'current' ? 'step' : undefined">
        <span class="dot" aria-hidden="true">{{ s.state === 'done' ? '✓' : i + 1 }}</span>
        <span class="label">{{ s.label }}</span>
        <span v-if="s.time" class="time num">{{ s.time }}</span>
      </li>
    </ol>
    <div v-if="branch" class="branch" :class="'st-' + branch">
      {{ STATUS_META[branch].text }}<template v-if="branchTime"> · {{ dateTime(branchTime) }}</template>
    </div>
  </div>
</template>

<style scoped>
ol {
  display: flex;
  margin: 0;
  padding: 0;
  list-style: none;
}
li {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  min-width: 0;
  text-align: center;
}
/* 连接线：画在每一步左边，第一步没有 */
li + li::before {
  content: '';
  position: absolute;
  top: 11px;
  right: 50%;
  left: -50%;
  height: 2px;
  background: var(--line);
}
li.done + li::before,
li.done + li.current::before {
  background: var(--accent);
}
.dot {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  font-size: 12px;
  font-weight: 650;
  color: #94a3b8;
  background: #fff;
  border: 2px solid var(--line);
  border-radius: 50%;
}
.done .dot {
  color: #fff;
  background: var(--accent);
  border-color: var(--accent);
}
.current .dot {
  color: var(--accent);
  border-color: var(--accent);
  box-shadow: 0 0 0 4px var(--accent-tint);
}
.label {
  font-size: 12px;
  color: var(--text-3);
}
.done .label {
  color: var(--text-2);
}
.current .label {
  font-weight: 650;
  color: var(--accent);
}
.time {
  font-size: 11px;
  color: #94a3b8;
}
.halted .done .dot {
  background: #94a3b8;
  border-color: #94a3b8;
}
.halted li.done + li::before {
  background: #cbd5e1;
}
.branch {
  margin-top: 12px;
  padding: 6px 10px;
  font-size: 12px;
  font-weight: 600;
  text-align: center;
  color: var(--tone);
  background: var(--tint);
  border-radius: 6px;
}
</style>
