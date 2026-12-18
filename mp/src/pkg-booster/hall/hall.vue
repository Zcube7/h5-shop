<script setup>
// 抢单大厅：看还没派出去的订单，单人或和固排一起报名，由客服决定最终派给谁。
import { computed, ref } from 'vue'
import { onPullDownRefresh } from '@dcloudio/uni-app'
import { STATUS_META } from '@shared/constants/order.js'
import { booster } from '../../api/index.js'
import { lost } from '../../route.js'
import { dateTime, optionText, yuan } from '../../utils/format.js'
import { publicUrl } from '../../utils/image.js'
import { useLive } from '../../utils/live.js'
import { confirm, toast } from '../../utils/ui.js'
import BoosterTabs from '../components/BoosterTabs.vue'

const state = ref(null)
const problem = ref('')
const tab = ref('open')
const busy = ref('')
const zones = ref(new Map())
const partner = computed(() => state.value?.partner)

const isOpen = (o) => o.status === 'dispatching' && (!o.offlineService || o.releasedAt != null)
const tabs = computed(() => {
  const all = state.value?.orders || []
  return [
    { key: 'open', text: '待报名', rows: all.filter(isOpen), none: '暂无可报名订单' },
    { key: 'named', text: '指定我', rows: all.filter((o) => o.named && isOpen(o)), none: '暂时没有指定你的订单' },
    { key: 'mine', text: '我的报名', rows: all.filter((o) => o.mine), none: '还没有报名记录' },
  ]
})
const current = computed(() => tabs.value.find((t) => t.key === tab.value))

function stageText(o) {
  if (isOpen(o)) return o.mine ? '已报名 · 待派单' : '可报名'
  if (o.status === 'confirming') return '待管理员审核'
  if (o.status === 'refunding') return '售后审核中'
  if (o.status === 'refunded') return '售后已处理'
  return STATUS_META[o.status]?.text
}
const hallTime = (o) => (o.releasedAt != null ? '开放报名 ' + dateTime(o.releasedAt) : o.paidAt ? dateTime(o.paidAt) : '')
const zone = (o) => zones.value.get(o.goods.categoryId) || ''

async function load(quiet = false) {
  if (quiet && busy.value) return
  try {
    if (!zones.value.size) zones.value = new Map((await booster.games()).map((game) => [game.id, game.name]))
    state.value = await booster.hall()
    problem.value = ''
  } catch (error) {
    if (lost(error)) return
    if (!quiet || !state.value) problem.value = error.message
  }
}
useLive(load, 10000)
onPullDownRefresh(async () => {
  await load()
  uni.stopPullDownRefresh()
})

async function act(order, mode) {
  if (busy.value) return
  const cancel = mode === 'withdraw'
  const content = cancel
    ? (order.mine === 'pair' ? '撤回后，你和固排队友将一起退出本次报名。' : '撤回后，订单尚未派出时可重新报名。')
    : (mode === 'pair' ? '你和 ' + partner.value.name + ' 将一起报名，无需对方再次确认。' : '仅你本人报名，由客服确定最终人选。')
  busy.value = order.id
  try {
    const sure = await confirm({
      title: cancel ? '撤回报名' : mode === 'pair' ? '固排组队报名' : '单人报名',
      content: order.goods.title + '\n' + content, confirmText: cancel ? '确认撤回' : '确认报名',
    })
    if (!sure) return
    if (cancel) await booster.withdraw(order)
    else await booster.apply(order, mode, mode === 'pair' ? partner.value.id : undefined)
    toast(cancel ? '报名已撤回' : '报名成功，等待客服派单')
  } catch (error) {
    if (lost(error)) return
    toast(error)
  } finally {
    busy.value = ''
    load()
  }
}

const toPartner = () => uni.navigateTo({ url: '/pkg-booster/partner/partner' })
const toWork = () => uni.redirectTo({ url: '/pkg-booster/work/work' })
</script>

<template>
  <view v-if="state" class="page">
    <view class="card">
      <view class="row">
        <view class="grow">
          <view class="strong">{{ state.me.online ? '接单中' : '休息中' }} · 手上 {{ state.me.active }} / {{ state.me.maxActive }} 单</view>
          <view class="muted">{{ partner ? '固排：' + partner.name + (partner.online ? '（在线）' : '（离线）') : '还没有固排' }}</view>
        </view>
        <view class="link" @click="toPartner">{{ partner ? '管理固排' : '找固排' }} ›</view>
      </view>
      <view v-if="!state.me.online" class="note warn" @click="toWork">休息中不能报名，到工作台切到「接单中」›</view>
    </view>

    <view class="tabs">
      <view v-for="t in tabs" :key="t.key" class="tab" :class="{ active: tab === t.key }" @click="tab = t.key">
        {{ t.text }}<text v-if="t.rows.length" class="count">{{ t.rows.length }}</text>
      </view>
    </view>
    <view class="muted guide">固排组队只需一人报名。客服派单后，请各自到「工作台」接单，等待客服开始服务。</view>

    <view v-if="!current.rows.length" class="empty">{{ current.none }}</view>
    <view v-for="o in current.rows" :key="o.id" class="card offer">
      <view class="row">
        <view class="row left">
          <view class="tag" :class="{ gray: !isOpen(o), green: isOpen(o) && o.mine }">{{ stageText(o) }}</view>
          <view v-if="o.named" class="tag">买家指定我</view>
        </view>
        <view class="muted">{{ hallTime(o) }}</view>
      </view>
      <view class="row item">
        <image class="cover" :src="publicUrl(o.goods.image)" mode="aspectFill" />
        <view class="grow">
          <view class="strong ellipsis">{{ o.goods.title }}</view>
          <view class="muted">{{ optionText(o.goods) }}</view>
          <view class="muted">{{ zone(o) }} · {{ o.quantity }} {{ o.goods.unit }}</view>
        </view>
        <view class="amount"><view class="strong">{{ yuan(o.amount) }}</view><view class="muted">订单金额</view></view>
      </view>
      <view class="muted">需 {{ o.size }} 人 · 已报名 {{ o.count }} 人 · 订单号 {{ o.id }}</view>

      <view v-if="!isOpen(o)" class="row result">
        <view class="grow muted">{{ !o.assignedToMe ? '本轮报名已结束' : o.status === 'awaitingStart' ? '等待客服开始服务' : '客服已派给你' }}</view>
        <view v-if="o.assignedToMe" class="btn small" hover-class="btn-hover" @click="toWork">去工作台</view>
      </view>
      <view v-else-if="o.mine" class="row result">
        <view class="grow muted">{{ o.mine === 'pair' ? '已与 ' + (partner?.name || '固排队友') + ' 组队报名' : '已单人报名' }}</view>
        <view class="btn small plain" :class="{ disabled: !!busy }" hover-class="btn-hover" @click="act(o, 'withdraw')">撤回报名</view>
      </view>
      <template v-else>
        <view class="row result">
          <view class="btn small grow" :class="{ disabled: !!busy || !!o.blocked }" hover-class="btn-hover" @click="act(o, 'solo')">单人报名</view>
          <view v-if="o.size === 2" class="btn small plain grow" :class="{ disabled: !!busy || !!o.blocked || !!o.pairBlocked }" hover-class="btn-hover" @click="act(o, 'pair')">固排组队报名</view>
        </view>
        <view v-if="o.blocked || (o.size === 2 && o.pairBlocked)" class="muted reason">{{ o.blocked || '不能组队报名：' + o.pairBlocked }}</view>
      </template>
      <view v-if="partner && o.partnerJoined && o.mine === 'solo' && isOpen(o)" class="muted reason">固排 {{ partner.name }} 也已单独报名</view>
    </view>
  </view>
  <view v-else class="empty">{{ problem || '加载中…' }}</view>
  <BoosterTabs current="hall" />
</template>

<style scoped>
.page {
  padding-bottom: calc(130rpx + env(safe-area-inset-bottom));
}
.guide {
  padding: 8rpx 32rpx 0;
}
.offer {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}
.left {
  justify-content: flex-start;
  gap: 12rpx;
}
.item {
  align-items: flex-start;
}
.cover {
  flex: none;
  width: 120rpx;
  height: 120rpx;
  border-radius: 16rpx;
  background: var(--fill);
}
.amount {
  flex: none;
  text-align: right;
}
.result {
  margin-top: 8rpx;
  padding-top: 16rpx;
  border-top: 2rpx solid var(--line);
}
.reason {
  color: #a86200;
}
</style>
