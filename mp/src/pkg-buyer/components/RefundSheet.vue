<script setup>
// 从底部弹出的「申请售后」面板：选一个原因，可以补充说明。
import { computed, ref, watch } from 'vue'
import { SERVICE_REFUND_REASONS } from '@shared/constants/order.js'
import { toast } from '../../utils/ui.js'
import { OTHER_REASON, refundReason, refundTip } from '../order.js'

const props = defineProps({ order: { type: Object, default: null }, busy: Boolean })
const emit = defineEmits(['confirm', 'close'])
const reason = ref('')
const note = ref('')
const needNote = computed(() => reason.value === OTHER_REASON)

watch(() => props.order?.id, () => {
  reason.value = ''
  note.value = ''
})

function submit() {
  if (!reason.value) return toast('请选择售后原因')
  if (needNote.value && !note.value.trim()) return toast('请写一下售后原因')
  emit('confirm', refundReason(reason.value, note.value))
}
</script>

<template>
  <view v-if="order" class="mask" @click="emit('close')">
    <view class="sheet" @click.stop="() => {}">
      <view class="title">申请售后</view>
      <view class="muted message">{{ refundTip(order) }}</view>
      <view v-for="item in SERVICE_REFUND_REASONS" :key="item" class="choice" :class="{ on: reason === item }" @click="reason = item">
        <text class="grow">{{ item }}</text>
        <text class="mark">{{ reason === item ? '✓' : '' }}</text>
      </view>
      <textarea v-model="note" class="area" :maxlength="needNote ? 50 : 30" :show-confirm-bar="false"
        :placeholder="needNote ? '请写一下售后原因（必填）' : '补充说明（选填）'" />
      <view class="actions">
        <view class="btn plain grow" hover-class="btn-hover" @click="emit('close')">取消</view>
        <view class="btn grow" :class="{ disabled: busy }" hover-class="btn-hover" @click="submit">提交申请</view>
      </view>
    </view>
  </view>
</template>

<style scoped>
.mask {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 100;
  display: flex;
  align-items: flex-end;
  background: rgba(0, 0, 0, 0.45);
}
.sheet {
  box-sizing: border-box;
  width: 100%;
  padding: 36rpx 32rpx;
  padding-bottom: calc(36rpx + env(safe-area-inset-bottom));
  border-radius: 32rpx 32rpx 0 0;
  background: #fff;
}
.message {
  margin: 8rpx 0 16rpx;
}
.choice {
  display: flex;
  align-items: center;
  padding: 22rpx 0;
  border-bottom: 2rpx solid var(--line);
}
.choice.on {
  color: var(--brand);
  font-weight: 600;
}
.mark {
  width: 40rpx;
  text-align: right;
}
.area {
  height: 150rpx;
  margin-top: 24rpx;
}
.actions {
  display: flex;
  gap: 20rpx;
  margin-top: 28rpx;
}
</style>
