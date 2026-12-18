<script setup>
// 打手的「我的」：个人资料、固排、收入明细、改密码、解除绑定、退出登录。
import { computed, ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { booster } from '../../api/index.js'
import { signOut, unbindStaff } from '../../account.js'
import { HOME, lost } from '../../route.js'
import { session } from '../../store/session.js'
import { yuan } from '../../utils/format.js'
import { publicUrl } from '../../utils/image.js'
import BoosterTabs from '../components/BoosterTabs.vue'

const board = ref(null)
const problem = ref('')
const avatar = computed(() => publicUrl(board.value?.me.avatar || board.value?.me.kookAvatar))

onShow(async () => {
  try {
    board.value = await booster.workbench()
    problem.value = ''
  } catch (error) {
    if (!lost(error) && !board.value) problem.value = error.message
  }
})

const go = (url) => uni.navigateTo({ url })
const buyerHome = () => uni.reLaunch({ url: HOME.buyer })
</script>

<template>
  <view v-if="board" class="page">
    <view class="card" @click="go('/pkg-booster/profile/profile')">
      <view class="row">
        <view class="avatar">
          <image v-if="avatar" :src="avatar" mode="aspectFill" />
          <text v-else>{{ board.me.name.slice(0, 1) }}</text>
        </view>
        <view class="grow">
          <view class="name ellipsis">{{ board.me.name }}</view>
          <view class="muted">打手 · {{ board.me.rank || '未定级' }}</view>
        </view>
        <view class="link">编辑资料 ›</view>
      </view>
      <view v-if="board.me.bio" class="muted bio">{{ board.me.bio }}</view>
    </view>
    <view class="card menu">
      <view class="entry" @click="go('/pkg-booster/income/income')">
        <text class="grow">收入明细</text><text class="muted">本月 {{ yuan(board.month.income) }} ›</text>
      </view>
      <view class="entry" @click="go('/pkg-booster/partner/partner')"><text class="grow">我的固排</text><text class="muted">›</text></view>
      <view class="entry" @click="go('/pages/bind/bind?step=password&change=1')"><text class="grow">修改密码</text><text class="muted">›</text></view>
    </view>
    <view v-if="session.buyer || (session.open.buyer && !session.bound.buyer)" class="card menu">
      <view v-if="session.buyer" class="entry" @click="buyerHome"><text class="grow">切换到顾客端</text><text class="muted">{{ session.buyer.nickname }} ›</text></view>
      <view v-else class="entry" @click="go('/pages/bind/bind?as=buyer')"><text class="grow">绑定顾客身份</text><text class="muted">查看自己的订单 ›</text></view>
    </view>
    <view class="card menu">
      <view class="entry" @click="unbindStaff"><text class="grow">解除微信绑定</text><text class="muted">›</text></view>
      <view class="entry" @click="signOut"><text class="grow">退出登录</text><text class="muted">›</text></view>
    </view>
  </view>
  <view v-else class="empty">{{ problem || '加载中…' }}</view>
  <BoosterTabs current="me" />
</template>

<style scoped>
.page {
  padding-bottom: calc(130rpx + env(safe-area-inset-bottom));
}
.name {
  font-size: 34rpx;
  font-weight: 600;
}
.bio {
  margin-top: 16rpx;
}
.menu {
  padding: 0 28rpx;
}
.entry {
  display: flex;
  align-items: center;
  padding: 28rpx 0;
  border-top: 2rpx solid var(--line);
}
.entry:first-child {
  border-top: none;
}
</style>
