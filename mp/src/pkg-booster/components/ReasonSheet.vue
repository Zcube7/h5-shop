<script setup>
// 从底部弹出的「填写原因」面板：拒单、退单用。
import { ref, watch } from 'vue'
import { toast } from '../../utils/ui.js'

const props = defineProps({
  open: Boolean,
  title: { type: String, default: '' },
  message: { type: String, default: '' },
  placeholder: { type: String, default: '' },
  busy: Boolean,
})
const emit = defineEmits(['confirm', 'close'])
const reason = ref('')

watch(() => props.open, (open) => {
  if (open) reason.value = ''
})

function submit() {
  const text = reason.value.trim()
  if (!text) return toast('请填写原因')
  emit('confirm', text)
}
</script>

<template>
  <view v-if="open" class="mask" @click="emit('close')">
    <view class="sheet" @click.stop="() => {}">
      <view class="title">{{ title }}</view>
      <view class="muted message">{{ message }}</view>
      <textarea v-model="reason" class="area" maxlength="100" :placeholder="placeholder" :show-confirm-bar="false" />
      <view class="actions">
        <view class="btn plain grow" hover-class="btn-hover" @click="emit('close')">取消</view>
        <view class="btn grow" :class="{ disabled: busy }" hover-class="btn-hover" @click="submit">确认{{ title }}</view>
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
  margin: 8rpx 0 24rpx;
}
.actions {
  display: flex;
  gap: 20rpx;
  margin-top: 28rpx;
}
</style>
