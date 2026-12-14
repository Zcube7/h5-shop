<script setup>
import { computed } from 'vue'
import { SERVICE_STATUSES, STATUS_META, statusText } from '@/constants/order'
import { canOrderAction, useOrderActions } from '@/composables/useOrderActions'
import { formatOrderOption, formatPrice, formatTime } from '@/utils/format'
import { preferredBoosterNames } from '@/utils/orderBoosters'

const props = defineProps({ order: { type: Object, required: true } })
const emit = defineEmits(['changed'])

const actions = useOrderActions()
const meta = computed(() => STATUS_META[props.order.status])
const can = (action) => canOrderAction(props.order, action)
const service = computed(() => props.order.goods.deliverMode === 'service')
const status = computed(() => {
  const key = props.order.status
  if (service.value) {
    const label = { dispatching: '待安排', assigned: '待接单', refunding: '售后审核中', refunded: '售后已处理' }[key]
    if (label) return label
  }
  return statusText(key, true)
})
const preferredNames = computed(() => preferredBoosterNames(props.order))

async function run(fn) {
  const updated = await fn(props.order)
  if (updated) emit('changed', updated)
}
</script>

<template>
  <div class="order-card" @click="actions.view(order)">
    <div class="head">
      <span class="time">{{ formatTime(order.createdAt) }}</span>
      <span class="status" :style="{ color: meta.color }">
        {{ status }}
      </span>
    </div>
    <div class="goods">
      <img :src="order.goods.image.url" alt="" />
      <div class="info">
        <div class="title ellipsis-2">{{ order.goods.title }}</div>
        <div v-if="order.goods.optionLabel" class="muted ellipsis-2">{{ formatOrderOption(order.goods) }}</div>
        <div v-if="preferredNames" class="muted ellipsis-2">意向打手 · {{ preferredNames }}</div>
        <div class="muted">¥{{ formatPrice(order.goods.price) }} × {{ order.quantity }} {{ order.goods.unit }}</div>
        <div v-if="SERVICE_STATUSES.includes(order.status)" class="hint">{{ meta.title }}</div>
        <div v-else-if="order.status === 'delivering'" class="hint">等待商家发货</div>
        <div v-else-if="order.status === 'refunding'" class="hint">{{ service ? '等待客服处理' : '退款审核中' }}</div>
      </div>
    </div>
    <div class="sum">
      {{ !service && order.paidAt ? '实付' : '订单金额' }} <span class="price"><small>¥</small>{{ formatPrice(order.amount) }}</span>
    </div>
    <div class="btns" @click.stop>
      <van-button v-if="can('cancel')" size="small" round @click="run(actions.cancel)">取消订单</van-button>
      <van-button v-if="can('pay')" size="small" round type="primary" @click="actions.pay(order)">去支付</van-button>
      <van-button v-if="can('refund')" size="small" round @click="run(actions.refund)">{{ service ? '申请售后' : '申请退款' }}</van-button>
      <van-button v-if="can('refundCancel')" size="small" round @click="run(actions.refundCancel)">撤销申请</van-button>
      <van-button v-if="order.status === 'completed'" size="small" round type="primary" plain @click="actions.view(order)">
        {{ service ? '查看服务结果' : '查看交付' }}
      </van-button>
      <van-button v-else-if="SERVICE_STATUSES.includes(order.status)" size="small" round plain type="primary" @click="actions.view(order)">
        查看进度
      </van-button>
      <van-button v-if="order.status !== 'completed' && can('rebuy')" size="small" round @click="actions.rebuy(order)">
        再次购买
      </van-button>
    </div>
  </div>
</template>

<style scoped>
.order-card {
  margin: 10px 12px;
  padding: 12px;
  background: var(--card-bg);
  border-radius: var(--radius);
}
.head {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
}
.time {
  color: var(--text-3);
}
.status {
  font-weight: 600;
}
.goods {
  display: flex;
  gap: 10px;
  margin-top: 10px;
}
.goods img {
  width: 64px;
  height: 64px;
  object-fit: cover;
  border-radius: 6px;
}
.info {
  flex: 1;
  min-width: 0;
  font-size: 13px;
}
.info .muted {
  margin-top: 6px;
  font-size: 12px;
}
.hint {
  margin-top: 4px;
  font-size: 12px;
  color: var(--text-2);
}
.sum {
  margin-top: 8px;
  font-size: 12px;
  text-align: right;
}
.sum .price {
  font-size: 15px;
}
.btns {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  margin-top: 10px;
}
.btns:empty {
  display: none;
}
</style>
