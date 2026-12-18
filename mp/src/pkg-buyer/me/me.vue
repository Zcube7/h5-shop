<script setup>
// 顾客的「我的」：资料、会员等级、订单入口、联系客服、切换到打手端、解除绑定、退出登录。
import { computed, ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { buyer } from '../../api/index.js'
import { signOut, unbindBuyer } from '../../account.js'
import { HOME, lost } from '../../route.js'
import { session } from '../../store/session.js'
import { publicUrl } from '../../utils/image.js'
import { contactShop } from '../actions.js'
import BuyerTabs from '../components/BuyerTabs.vue'
import { vipPercent, wholeYuan } from '../vip.js'

const profile = ref(null)
const counts = ref({})
const problem = ref('')
const avatar = computed(() => publicUrl(profile.value?.avatar || profile.value?.kookAvatar))
const vip = computed(() => profile.value?.vip)

onShow(async () => {
  try {
    const [me, summary] = await Promise.all([buyer.profile(), buyer.counts()])
    profile.value = me
    counts.value = summary
    problem.value = ''
  } catch (error) {
    if (!lost(error) && !profile.value) problem.value = error.message
  }
})

const go = (url) => uni.navigateTo({ url })
const orders = (tab) => uni.redirectTo({ url: HOME.buyer + '?tab=' + tab })
const staffHome = () => uni.reLaunch({ url: HOME.staff })
</script>

<template>
  <view v-if="profile" class="page">
    <view class="card" @click="go('/pkg-buyer/profile/profile')">
      <view class="row">
        <view class="avatar" :style="avatar ? '' : { background: profile.avatarColor, color: '#fff' }">
          <image v-if="avatar" :src="avatar" mode="aspectFill" />
          <text v-else>{{ profile.nickname.slice(0, 1) }}</text>
        </view>
        <view class="grow">
          <view class="name ellipsis">{{ profile.nickname }}</view>
          <view class="muted">顾客 · ID {{ profile.id }}</view>
        </view>
        <view class="link">编辑资料 ›</view>
      </view>
      <view v-if="profile.bio" class="muted bio">{{ profile.bio }}</view>
    </view>

    <view class="card vip" @click="go('/pkg-buyer/vip/vip')">
      <view class="row">
        <view class="strong">VIP 权益 <text class="chip">{{ vip.name }}</text></view>
        <view class="vip-link">查看权益 ›</view>
      </view>
      <view v-if="vip.level && vip.perk" class="perk">{{ vip.perk }}</view>
      <view class="track"><view class="fill" :style="{ width: vipPercent(vip) + '%' }" /></view>
      <view class="vip-note">{{ vip.nextLevel ? `再消费 ${wholeYuan(vip.need)} 升至 ${vip.nextName}` : '已是最高等级' }}</view>
    </view>

    <view class="card">
      <view class="row" @click="orders('all')">
        <view class="title">我的订单</view>
        <view class="muted">全部订单 ›</view>
      </view>
      <view class="shortcuts">
        <view class="shortcut" @click="orders('ongoing')">
          <view class="number">{{ counts.ongoing || 0 }}</view>
          <view class="muted">进行中</view>
        </view>
        <view class="shortcut" @click="orders('completed')">
          <view class="number">{{ counts.completed || 0 }}</view>
          <view class="muted">已完成</view>
        </view>
        <view class="shortcut" @click="orders('aftersale')">
          <view class="number">{{ counts.refunding || 0 }}</view>
          <view class="muted">售后审核中</view>
        </view>
      </view>
    </view>

    <view class="card menu">
      <view class="entry" @click="go('/pkg-buyer/family/family')"><text class="grow">VIP 小家庭</text><text class="muted">›</text></view>
      <view class="entry" @click="contactShop"><text class="grow">联系客服</text><text class="muted">›</text></view>
    </view>
    <view v-if="session.staff || (session.open.booster && !session.bound.staff)" class="card menu">
      <view v-if="session.staff" class="entry" @click="staffHome"><text class="grow">切换到打手工作台</text><text class="muted">{{ session.staff.name }} ›</text></view>
      <view v-else class="entry" @click="go('/pages/bind/bind?as=staff')"><text class="grow">我也是打手</text><text class="muted">用员工账号登录 ›</text></view>
    </view>
    <view class="card menu">
      <view class="entry" @click="unbindBuyer"><text class="grow">解除微信绑定</text><text class="muted">›</text></view>
      <view class="entry" @click="signOut"><text class="grow">退出登录</text><text class="muted">›</text></view>
    </view>
  </view>
  <view v-else class="empty">{{ problem || '加载中…' }}</view>
  <BuyerTabs current="me" />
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
.vip {
  background: linear-gradient(135deg, #4a3f8f, #7a5cc4);
  color: #fff;
}
.chip {
  margin-left: 12rpx;
  padding: 2rpx 16rpx;
  border-radius: 999rpx;
  background: rgba(255, 255, 255, 0.22);
  font-size: 24rpx;
  font-weight: 400;
}
.vip-link,
.vip-note,
.perk {
  font-size: 24rpx;
  opacity: 0.9;
}
.perk {
  margin-top: 8rpx;
}
.track {
  height: 10rpx;
  margin: 20rpx 0 12rpx;
  border-radius: 999rpx;
  background: rgba(255, 255, 255, 0.25);
  overflow: hidden;
}
.fill {
  height: 100%;
  border-radius: 999rpx;
  background: #d4c9ff;
}
.shortcuts {
  display: flex;
  margin-top: 20rpx;
}
.shortcut {
  flex: 1;
  text-align: center;
}
.number {
  font-size: 36rpx;
  font-weight: 600;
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
