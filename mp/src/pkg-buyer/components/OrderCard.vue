<script setup>
// 订单列表里的一张卡片。
import { SERVICE_STATUSES } from '@shared/constants/order.js'
import { dateTime, optionText, yuan } from '../../utils/format.js'
import { publicUrl } from '../../utils/image.js'
import { can, cardHint, preferredNames, statusColor, statusLabel } from '../order.js'

defineProps({ order: { type: Object, required: true } })
const emit = defineEmits(['open', 'cancel', 'refund', 'withdraw'])
</script>

<template>
  <view class="card" @click="emit('open')">
    <view class="row">
      <text class="muted">{{ dateTime(order.createdAt, true) }}</text>
      <text class="strong" :style="{ color: statusColor(order) }">{{ statusLabel(order) }}</text>
    </view>
    <view class="goods">
      <image class="cover" :src="publicUrl(order.goods.image)" mode="aspectFill" />
      <view class="grow">
        <view class="title ellipsis">{{ order.goods.title }}</view>
        <view v-if="order.goods.optionLabel" class="muted ellipsis">{{ optionText(order.goods) }}</view>
        <view v-if="preferredNames(order)" class="muted ellipsis">意向打手 · {{ preferredNames(order) }}</view>
        <view class="muted">{{ yuan(order.goods.price) }} × {{ order.quantity }} {{ order.goods.unit }}</view>
        <view v-if="cardHint(order)" class="hint">{{ cardHint(order) }}</view>
      </view>
    </view>
    <view class="sum">订单金额 <text class="price">{{ yuan(order.amount) }}</text></view>
    <view class="btns" @click.stop="() => {}">
      <view v-if="can(order, 'cancel')" class="btn plain small" hover-class="btn-hover" @click="emit('cancel')">取消订单</view>
      <view v-if="can(order, 'refund')" class="btn plain small" hover-class="btn-hover" @click="emit('refund')">申请售后</view>
      <view v-if="can(order, 'refundCancel')" class="btn plain small" hover-class="btn-hover" @click="emit('withdraw')">撤销申请</view>
      <view v-if="order.status === 'completed'" class="btn small" hover-class="btn-hover" @click="emit('open')">查看服务结果</view>
      <view v-else-if="SERVICE_STATUSES.includes(order.status)" class="btn small" hover-class="btn-hover" @click="emit('open')">查看进度</view>
    </view>
  </view>
</template>

<style scoped>
.goods {
  display: flex;
  gap: 20rpx;
  margin-top: 20rpx;
}
.cover {
  flex: none;
  width: 140rpx;
  height: 140rpx;
  border-radius: 16rpx;
  background: var(--fill);
}
.hint {
  margin-top: 6rpx;
  color: var(--brand-2);
  font-size: 24rpx;
}
.sum {
  margin-top: 16rpx;
  color: var(--text-2);
  font-size: 24rpx;
  text-align: right;
}
.price {
  margin-left: 8rpx;
  color: var(--text-1);
  font-size: 32rpx;
  font-weight: 600;
}
.btns {
  display: flex;
  justify-content: flex-end;
  gap: 16rpx;
  margin-top: 16rpx;
}
.btns:empty {
  display: none;
}
</style>
