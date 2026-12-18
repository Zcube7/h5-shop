<script setup>
// 账号与退出：两端各有自己的「我的」页，这里给进不了任何一端的情况用，
// 比如还没绑定，或绑定的打手账号被停用，只剩解除绑定和退出登录可做。
import { onLoad } from '@dcloudio/uni-app'
import { signOut, unbindBuyer, unbindStaff } from '../../account.js'
import { session } from '../../store/session.js'

// 直接打开这个页面时还没有身份状态，回启动页走一遍登录。
onLoad(() => {
  if (!session.ready) uni.reLaunch({ url: '/pages/launch/launch' })
})
</script>

<template>
  <view class="card">
    <view class="kv">
      <text class="k">顾客</text>
      <text class="v">{{ session.buyer ? session.buyer.nickname : session.bound.buyer ? '已绑定，顾客端暂未开放' : '未绑定' }}</text>
    </view>
    <view class="kv">
      <text class="k">打手</text>
      <text class="v">{{ session.staff ? session.staff.name : session.bound.staff ? '已绑定，但账号已停用、已调岗或打手端暂未开放' : '未绑定' }}</text>
    </view>
  </view>
  <view class="actions">
    <view v-if="session.bound.buyer" class="btn plain" hover-class="btn-hover" @click="unbindBuyer">解除顾客绑定</view>
    <view v-if="session.bound.staff" class="btn plain" hover-class="btn-hover" @click="unbindStaff">解除打手绑定</view>
    <view class="btn plain" hover-class="btn-hover" @click="signOut">退出登录</view>
  </view>
</template>

<style scoped>
.actions {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
  margin: 24rpx;
}
</style>
