<script setup>
import { computed } from 'vue'
import { SERVICE_STATUSES, STATUS_META } from '@/constants/order'

const props = defineProps({ order: { type: Object, required: true }, remain: { type: Number, default: 0 } })
defineEmits(['expired'])
const meta = computed(() => STATUS_META[props.order.status] || {})
const service = computed(() => props.order.goods.deliverMode === 'service')
const title = computed(() => {
  if (service.value && props.order.status === 'refunding') return '售后审核中'
  if (service.value && props.order.status === 'refunded') return '售后已处理'
  return meta.value.title
})
</script>

<template>
  <div class="status-head" :style="{ backgroundColor: meta.color }" aria-live="polite">
    <div class="st-title">{{ title }}</div>
    <div class="st-sub">
      <template v-if="order.status === 'pending'">
        剩余 <van-count-down :time="remain" format="mm:ss" class="cd" @finish="$emit('expired')" /> 后订单自动取消
      </template>
      <template v-else-if="order.status === 'dispatching'">
        {{ order.releasedAt ? '客服已开放打手报名，正在安排人选。' : '请留意客服消息。' }}
        <span v-if="order.canCancel">派单前可取消订单。</span>
      </template>
      <template v-else-if="order.status === 'assigned'">等待打手接单。如需调整安排，请联系负责客服。</template>
      <template v-else-if="order.status === 'awaitingStart'">
        {{ order.offlineService ? '线下结算由客服处理，请留意客服的开局安排。' : '请留意负责客服的开局安排。' }}
      </template>
      <template v-else-if="order.status === 'serving'">服务结束后，打手将提交完成说明。</template>
      <template v-else-if="order.status === 'confirming'">打手已提交完成说明，管理员确认后可在这里查看结果。</template>
      <template v-else-if="order.status === 'delivering'">商家正在处理，发货后可在这里查看交付内容。</template>
      <template v-else-if="order.status === 'completed'">
        <template v-if="service">管理员已确认服务完成，如有疑问请联系客服。</template>
        <template v-else>{{ order.goods.deliverMode === 'manual' ? '商家已发货' : '已自动发货' }}，交付内容见下方。</template>
      </template>
      <template v-else-if="order.status === 'refunding'">
        <span v-if="SERVICE_STATUSES.includes(order.refundFrom)">服务流程已暂停，等待客服审核。</span>
        <span v-else>{{ service ? '等待客服审核。' : '等待商家审核。' }}</span>
        <span v-if="service">如需退费，客服会联系你线下处理。</span>
        <div v-if="order.refundReason">{{ service ? '申请原因' : '退款原因' }}：{{ order.refundReason }}</div>
      </template>
      <template v-else-if="order.status === 'cancelled'">{{ order.cancelReason }}</template>
      <template v-else-if="order.status === 'refunded'">
        {{ order.refundReason ? order.refundReason + ' · ' : '' }}{{ service ? '退费由客服线下处理，进度请联系负责客服。' : '款项已原路退回' }}
      </template>
    </div>
  </div>
</template>

<style scoped>
.status-head {
  padding: 20px;
  color: #fff;
  background-image: linear-gradient(110deg, #0004, #0002);
}
.st-title {
  font-size: 20px;
  font-weight: 600;
}
.st-sub {
  margin-top: 6px;
  font-size: 13px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.cd {
  display: inline-block;
  --van-count-down-text-color: #fff;
  --van-count-down-font-size: 13px;
  font-weight: 600;
}
</style>
