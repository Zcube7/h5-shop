<script setup>
// 贴在页面底部的导航。顾客端和打手端各有一套页面，所以不用微信原生的 tabBar。
const props = defineProps({ tabs: { type: Array, required: true }, current: { type: String, required: true } })

function go(tab) {
  if (tab.key !== props.current) uni.redirectTo({ url: tab.url })
}
</script>

<template>
  <view class="nav">
    <view v-for="tab in tabs" :key="tab.key" class="item" :class="{ active: tab.key === current }" @click="go(tab)">{{ tab.text }}</view>
  </view>
</template>

<style scoped>
.nav {
  position: fixed;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 10;
  display: flex;
  padding-bottom: env(safe-area-inset-bottom);
  background: #fff;
  box-shadow: 0 -2rpx 12rpx rgba(0, 0, 0, 0.04);
}
.item {
  flex: 1;
  color: var(--text-2);
  font-size: 28rpx;
  line-height: 100rpx;
  text-align: center;
}
.item.active {
  color: var(--brand);
  font-weight: 600;
}
</style>
