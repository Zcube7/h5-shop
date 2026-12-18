<script setup>
// 顾客端两个主页面底部的导航。
import BottomNav from '../../components/BottomNav.vue'

defineProps({ current: { type: String, required: true } })

const TABS = [
  { key: 'orders', text: '订单', url: '/pkg-buyer/orders/orders' },
  { key: 'me', text: '我的', url: '/pkg-buyer/me/me' },
]
</script>

<template>
  <BottomNav :tabs="TABS" :current="current" />
</template>
