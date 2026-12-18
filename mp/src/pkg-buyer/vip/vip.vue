<script setup>
// VIP 权益：我的等级和进度、小家庭、各等级的权益明细。
import { computed, ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { DEFAULT_VIP_THRESHOLDS, VIP_NAMES, VIP_TITLES, vipBenefits } from '@shared/constants/vip.js'
import { buyer } from '../../api/index.js'
import { lost } from '../../route.js'
import { familyNote, vipPercent, wholeYuan } from '../vip.js'

const vip = ref(null)
const family = ref(null)
const problem = ref('')
const selected = ref(0) // 正在看哪个等级的权益；0 表示跟着自己的等级
const level = computed(() => selected.value || vip.value?.level || 1)
const thresholds = computed(() => vip.value?.thresholds || DEFAULT_VIP_THRESHOLDS)
const benefits = computed(() => vipBenefits(level.value))

onShow(async () => {
  try {
    const [profile, mine] = await Promise.all([buyer.profile(), buyer.family()])
    vip.value = profile.vip
    family.value = mine
    problem.value = ''
  } catch (error) {
    if (!lost(error) && !vip.value) problem.value = error.message
  }
})

const openFamily = () => uni.navigateTo({ url: '/pkg-buyer/family/family' })
</script>

<template>
  <view v-if="vip">
    <view class="card membership">
      <view class="rank">{{ vip.name }}<text v-if="vip.level" class="rank-title">{{ VIP_TITLES[vip.level - 1] }}</text></view>
      <view class="line">累计消费 <text class="strong">{{ wholeYuan(vip.spent) }}</text></view>
      <view class="track"><view class="fill" :style="{ width: vipPercent(vip) + '%' }" /></view>
      <view class="line">{{ vip.nextLevel ? `再消费 ${wholeYuan(vip.need)} 升至 ${vip.nextName}` : '已是最高等级' }}</view>
      <view v-if="vip.level" class="status">
        <text>趣味折扣 · {{ vip.weeklyUsed ? '本周已使用' : '本周未使用' }}</text>
        <text v-if="vip.level >= 3">VIP · {{ vip.active ? '已活跃' : '未活跃' }}</text>
      </view>
    </view>

    <view v-if="family" class="card" @click="openFamily">
      <view class="row">
        <view class="title">VIP 小家庭</view>
        <view class="link">{{ family.eligible && family.remaining ? (family.members.length ? '添加打手' : '选择打手') : '查看' }} ›</view>
      </view>
      <view class="muted note">{{ familyNote(family) }}</view>
    </view>

    <view class="card">
      <view class="title">等级权益</view>
      <view class="levels">
        <view v-for="n in 6" :key="n" class="level" :class="{ on: level === n }" @click="selected = n">{{ VIP_NAMES[n] }}</view>
      </view>
      <view class="threshold">
        <text class="strong">{{ VIP_NAMES[level] }} · {{ VIP_TITLES[level - 1] }}</text>
        <text class="muted">累计消费满 {{ wholeYuan(thresholds[level - 1]) }}</text>
      </view>
      <view v-for="[label, value] in benefits" :key="label" class="kv benefit">
        <text class="k">{{ label }}</text>
        <text class="v">{{ value }}</text>
      </view>
      <view v-if="level >= 3" class="muted rule">VIP3 及以上的生日福利和赛季礼遇需保持活跃。上月或本月任一月消费满 500 元即为活跃。</view>
    </view>
  </view>
  <view v-else class="empty">{{ problem || '加载中…' }}</view>
</template>

<style scoped>
.membership {
  background: linear-gradient(135deg, #4a3f8f, #7a5cc4);
  color: #fff;
}
.rank {
  font-size: 40rpx;
  font-weight: 600;
}
.rank-title {
  margin-left: 16rpx;
  font-size: 28rpx;
  font-weight: 400;
  opacity: 0.9;
}
.line {
  font-size: 26rpx;
  opacity: 0.95;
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
.status {
  display: flex;
  gap: 32rpx;
  margin-top: 16rpx;
  font-size: 24rpx;
  opacity: 0.9;
}
.note {
  margin-top: 8rpx;
}
.levels {
  display: flex;
  gap: 12rpx;
  margin: 20rpx 0;
}
.level {
  flex: 1;
  padding: 10rpx 0;
  border-radius: 12rpx;
  background: var(--fill);
  color: var(--text-2);
  font-size: 24rpx;
  text-align: center;
}
.level.on {
  background: #584ca4;
  color: #fff;
  font-weight: 600;
}
.threshold {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16rpx;
  padding-bottom: 12rpx;
}
.benefit {
  border-top: 2rpx solid var(--line);
  padding: 18rpx 0;
}
.benefit .k {
  width: 220rpx;
}
.rule {
  margin-top: 16rpx;
}
</style>
