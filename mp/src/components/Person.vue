<script setup>
// 一名打手：头像、昵称、等级、是否在线。右侧放操作按钮（插槽）。
import { computed } from 'vue'
import { publicUrl } from '../utils/image.js'

const props = defineProps({ person: { type: Object, required: true }, caption: { type: String, default: '' } })
const avatar = computed(() => publicUrl(props.person.avatar || props.person.kookAvatar))
</script>

<template>
  <view class="person">
    <view class="avatar">
      <image v-if="avatar" :src="avatar" mode="aspectFill" />
      <text v-else>{{ person.name.slice(0, 1) }}</text>
    </view>
    <view class="grow">
      <view class="strong ellipsis">{{ person.name }}</view>
      <view class="muted">
        {{ caption }}{{ person.rank || '未定级' }} ·
        <text :class="{ online: person.online }">{{ person.online ? '在线' : '离线' }}</text>
      </view>
    </view>
    <slot />
  </view>
</template>

<style scoped>
.person {
  display: flex;
  align-items: center;
  gap: 20rpx;
  padding: 16rpx 0;
}
.online {
  color: #07a35a;
}
</style>
