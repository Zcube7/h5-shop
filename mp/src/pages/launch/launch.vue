<script setup>
import { ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { api } from '../../api/index.js'
import { enter, SIGNED_OUT } from '../../route.js'

// loading：登录中；closed：小程序还没开放；failed：登录失败；out：之前点过「退出登录」，等用户主动再登录
const status = ref('loading')
const message = ref('')

async function start() {
  uni.removeStorageSync(SIGNED_OUT)
  status.value = 'loading'
  try {
    if (!enter(await api.login())) status.value = 'closed'
  } catch (error) {
    status.value = 'failed'
    message.value = error.message || '登录没有成功'
  }
}

onLoad(() => {
  if (uni.getStorageSync(SIGNED_OUT)) status.value = 'out'
  else start()
})
</script>

<template>
  <view class="launch">
    <view class="name">玩神电竞</view>
    <view v-if="status === 'loading'" class="muted">正在登录…</view>
    <view v-else-if="status === 'closed'" class="muted">小程序暂未开放，敬请期待</view>
    <template v-else>
      <view class="muted">{{ status === 'out' ? '你已退出登录' : message }}</view>
      <view class="btn" hover-class="btn-hover" @click="start">{{ status === 'out' ? '微信登录' : '重试' }}</view>
    </template>
  </view>
</template>

<style scoped>
.launch {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 32rpx;
  padding: 240rpx 64rpx 0;
}
.name {
  font-size: 44rpx;
  font-weight: 600;
  color: var(--brand-2);
}
.btn {
  width: 100%;
}
</style>
