<script setup>
// 打手工作台：班次、统计、我手上的订单。
import { computed, ref } from 'vue'
import { onPullDownRefresh } from '@dcloudio/uni-app'
import { booster } from '../../api/index.js'
import { lost } from '../../route.js'
import { dateTime, duration, optionText, yuan } from '../../utils/format.js'
import { publicUrl } from '../../utils/image.js'
import { useLive } from '../../utils/live.js'
import { toast } from '../../utils/ui.js'
import BoosterTabs from '../components/BoosterTabs.vue'
import { incomeAmount, incomeLabel, statusOf, teamHint, waitOf } from '../order.js'

const TABS = [
  { key: 'assigned', text: '待接单' },
  { key: 'awaitingStart', text: '待开始' },
  { key: 'serving', text: '进行中' },
  { key: 'confirming', text: '待确认' },
  { key: 'completed', text: '已完成' },
]
const SHIFTS = [
  { key: 'on', text: '接单中', done: '已开始接单' },
  { key: 'break', text: '休息', done: '已切到休息，客服派单时会看到你在休息' },
  { key: 'off', text: '下班', done: '已下班' },
]

const board = ref(null)
const tab = ref('assigned')
const problem = ref('')
const busy = ref('')
const orders = computed(() => board.value?.tabs[tab.value] || [])
const avatar = computed(() => publicUrl(board.value?.me.avatar || board.value?.me.kookAvatar))

async function load(quiet = false) {
  try {
    board.value = await booster.workbench()
    problem.value = ''
  } catch (error) {
    if (lost(error)) return
    if (!quiet || !board.value) problem.value = error.message
  }
}
useLive(load)
onPullDownRefresh(async () => {
  await load()
  uni.stopPullDownRefresh()
})

async function setShift(shift) {
  if (board.value.me.shift === shift.key || busy.value) return
  busy.value = 'shift'
  try {
    await booster.setShift(shift.key)
    toast(shift.done)
    await load()
  } catch (error) {
    if (!lost(error)) toast(error)
  } finally {
    busy.value = ''
  }
}

async function accept(order) {
  if (busy.value) return
  busy.value = order.id
  try {
    const updated = await booster.accept(order)
    toast(updated.status === 'assigned' ? '已接单，等待队友接单' : '已接单，等待客服开始服务')
  } catch (error) {
    if (lost(error)) return
    toast(error)
  } finally {
    busy.value = ''
  }
  load()
}

function wait(order) {
  const w = waitOf(order, board.value.serverNow)
  return w ? `${w.label} ${duration(w.ms)}` : ''
}
const open = (order) => uni.navigateTo({ url: '/pkg-booster/order/order?id=' + order.id })
const report = (order) => uni.navigateTo({ url: '/pkg-booster/report/report?id=' + order.id })
</script>

<template>
  <view v-if="board" class="page">
    <view class="card head">
      <view class="row">
        <view class="avatar">
          <image v-if="avatar" :src="avatar" mode="aspectFill" />
          <text v-else>{{ board.me.name.slice(0, 1) }}</text>
        </view>
        <view class="grow">
          <view class="name ellipsis">{{ board.me.name }}</view>
          <view class="muted">{{ board.me.rank || '未定级' }} · 手上 {{ board.me.active }} / {{ board.me.maxActive }} 单</view>
        </view>
      </view>
      <view class="shifts">
        <view v-for="s in SHIFTS" :key="s.key" class="shift" :class="{ active: board.me.shift === s.key }" @click="setShift(s)">{{ s.text }}</view>
      </view>
      <view class="stats">
        <view class="stat"><view class="num">{{ board.today.done }}</view><view class="muted">今日完成</view></view>
        <view class="stat"><view class="num">{{ yuan(board.today.income) }}</view><view class="muted">今日收入</view></view>
        <view class="stat"><view class="num">{{ board.month.done }}</view><view class="muted">本月完成</view></view>
        <view class="stat"><view class="num">{{ yuan(board.month.income) }}</view><view class="muted">本月收入</view></view>
      </view>
    </view>

    <view class="tabs even">
      <view v-for="t in TABS" :key="t.key" class="tab" :class="{ active: tab === t.key }" @click="tab = t.key">
        {{ t.text }}<text v-if="board.tabs[t.key].length" class="count">{{ board.tabs[t.key].length }}</text>
      </view>
    </view>

    <view v-if="!orders.length" class="empty">{{ tab === 'completed' ? '近 30 天还没有完成的订单' : '这里暂时没有订单' }}</view>
    <view v-for="o in orders" :key="o.id" class="card order" @click="open(o)">
      <view class="row">
        <view class="grow strong ellipsis">{{ o.goods.title }}</view>
        <view class="status" :style="{ color: statusOf(o).color }">{{ statusOf(o).text }}</view>
      </view>
      <view class="muted">{{ optionText(o.goods) }} × {{ o.quantity }}{{ o.goods.unit }}{{ o.orderTypeName ? ' · ' + o.orderTypeName : '' }}</view>
      <view v-if="o.teamSize === 2" class="muted">{{ o.teammate ? '固排 · ' + o.teammate : '双人订单' }} · 已接单 {{ o.acceptedCount }}/2</view>
      <view v-if="teamHint(o)" class="note">{{ teamHint(o) }}</view>
      <view v-if="o.paused" class="note warn">买家已申请售后，请等待客服处理</view>
      <view v-else-if="o.status === 'awaitingStart'" class="note">请等待客服开始服务，订单转为「进行中」后再开工</view>
      <view v-if="o.lastReject" class="note bad">报单被驳回：{{ o.lastReject.reason }}</view>
      <view v-if="o.dispatchNote" class="note pink">派单备注：{{ o.dispatchNote }}</view>
      <view class="row foot">
        <view class="muted grow">
          <template v-if="tab === 'completed'">{{ o.status === 'refunded' ? '售后已处理 ' + dateTime(o.refundedAt) : '完成于 ' + dateTime(o.completedAt) }}</template>
          <template v-else>{{ wait(o) }}</template>
        </view>
        <view class="income"><text class="muted">{{ incomeLabel(o) }}</text>{{ incomeAmount(o) }}</view>
      </view>
      <view v-if="o.actions.includes('accept') || o.actions.includes('report')" class="actions">
        <view v-if="o.actions.includes('accept')" class="btn small" :class="{ disabled: busy === o.id }" hover-class="btn-hover" @click.stop="accept(o)">接单</view>
        <view v-if="o.actions.includes('report')" class="btn small" hover-class="btn-hover" @click.stop="report(o)">报单</view>
      </view>
    </view>
  </view>
  <view v-else class="empty">{{ problem || '加载中…' }}</view>
  <BoosterTabs current="work" />
</template>

<style scoped>
.page {
  padding-bottom: calc(130rpx + env(safe-area-inset-bottom));
}
.head {
  display: flex;
  flex-direction: column;
  gap: 24rpx;
}
.name {
  font-size: 34rpx;
  font-weight: 600;
}
.shifts {
  display: flex;
  padding: 6rpx;
  border-radius: 999rpx;
  background: var(--fill);
}
.shift {
  flex: 1;
  border-radius: 999rpx;
  color: var(--text-2);
  line-height: 64rpx;
  text-align: center;
}
.shift.active {
  background: var(--brand);
  color: #fff;
}
.stats {
  display: flex;
}
.stat {
  flex: 1;
  text-align: center;
}
.num {
  font-size: 32rpx;
  font-weight: 600;
}
.order {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}
.status {
  flex: none;
  font-size: 26rpx;
}
.foot {
  margin-top: 10rpx;
  padding-top: 16rpx;
  border-top: 2rpx solid var(--line);
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: 16rpx;
  margin-top: 12rpx;
}
</style>
