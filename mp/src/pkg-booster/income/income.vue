<script setup>
// 收入明细：按月看我的订单和本人分成。按完成时间归月，还没完成的按派单时间。
import { ref } from 'vue'
import { onLoad, onPullDownRefresh } from '@dcloudio/uni-app'
import { booster } from '../../api/index.js'
import { lost } from '../../route.js'
import { dateTime, optionText, yuan } from '../../utils/format.js'
import { incomeAmount, incomeLabel, shareText, statusOf } from '../order.js'

const data = ref(null)
const problem = ref('')

async function load(month) {
  try {
    data.value = await booster.orders(month)
    problem.value = ''
  } catch (error) {
    if (lost(error)) return
    if (data.value) uni.showToast({ title: error.message, icon: 'none' })
    else problem.value = error.message
  }
}
onLoad(() => load())
onPullDownRefresh(async () => {
  await load(data.value?.month)
  uni.stopPullDownRefresh()
})

const pick = (event) => load(data.value.months[event.detail.value])
const open = (order) => uni.navigateTo({ url: '/pkg-booster/order/order?id=' + order.id })
const time = (order) => dateTime(order.completedAt || order.dispatchedAt || order.paidAt)
</script>

<template>
  <view v-if="data">
    <view class="card">
      <picker :range="data.months" :value="data.months.indexOf(data.month)" @change="pick">
        <view class="row">
          <view class="title">{{ data.month }}</view>
          <view class="link">换月份 ›</view>
        </view>
      </picker>
      <view class="stats">
        <view class="stat"><view class="num">{{ data.done }}</view><view class="muted">完成订单</view></view>
        <view class="stat"><view class="num">{{ yuan(data.income) }}</view><view class="muted">本人收入</view></view>
      </view>
      <view class="muted">只统计已确认完成的订单；售后退款的不计收入。</view>
    </view>
    <view v-if="!data.list.length" class="empty">这个月还没有订单</view>
    <view v-for="o in data.list" :key="o.id" class="card line" @click="open(o)">
      <view class="row">
        <view class="grow strong ellipsis">{{ o.goods.title }}</view>
        <view class="status" :style="{ color: statusOf(o).color }">{{ statusOf(o).text }}</view>
      </view>
      <view class="muted">{{ optionText(o.goods) }} × {{ o.quantity }}{{ o.goods.unit }}</view>
      <view class="muted">{{ time(o) }}{{ o.orderTypeName ? ' · ' + o.orderTypeName + ' · ' + shareText(o) : '' }}</view>
      <view class="income right"><text class="muted">{{ incomeLabel(o) }}</text>{{ incomeAmount(o) }}</view>
    </view>
  </view>
  <view v-else class="empty">{{ problem || '加载中…' }}</view>
</template>

<style scoped>
.stats {
  display: flex;
  margin: 24rpx 0 12rpx;
}
.stat {
  flex: 1;
  text-align: center;
}
.num {
  font-size: 40rpx;
  font-weight: 600;
}
.line {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}
.status {
  flex: none;
  font-size: 26rpx;
}
.right {
  text-align: right;
}
</style>
