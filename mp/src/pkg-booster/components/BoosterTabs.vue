<script setup>
// 打手端三个主页面底部的导航。
import BottomNav from '../../components/BottomNav.vue'

defineProps({ current: { type: String, required: true } })

const TABS = [
  { key: 'work', text: '工作台', url: '/pkg-booster/work/work' },
  { key: 'hall', text: '抢单大厅', url: '/pkg-booster/hall/hall' },
  { key: 'me', text: '我的', url: '/pkg-booster/me/me' },
]
</script>

<template>
  <BottomNav :tabs="TABS" :current="current" />
</template>
