<script setup>
// 订单详情：接单、拒单、退单、去报单，进行中时可以看到并复制游戏 ID 和组队码。
import { reactive, ref } from 'vue'
import { onLoad, onPullDownRefresh, onShow } from '@dcloudio/uni-app'
import { booster } from '../../api/index.js'
import { lost } from '../../route.js'
import { dateTime, optionText } from '../../utils/format.js'
import { privateImage } from '../../utils/image.js'
import { copy, toast } from '../../utils/ui.js'
import ReasonSheet from '../components/ReasonSheet.vue'
import { incomeAmount, incomeLabel, shareText, statusOf, teamHint } from '../order.js'

let id = ''
const order = ref(null)
const problem = ref('')
const busy = ref(false)
const shots = reactive({}) // 截图地址（接口给的是 /api/files/…）→ 下载到本地后的路径
const sheet = reactive({ open: false, kind: '', title: '', message: '', placeholder: '' })

function leave() {
  if (getCurrentPages().length > 1) uni.navigateBack()
  else uni.redirectTo({ url: '/pkg-booster/work/work' })
}

function show(detail) {
  order.value = detail
  for (const report of detail.reports) {
    for (const image of report.images) {
      if (!shots[image]) privateImage(image).then((path) => { shots[image] = path }, () => {})
    }
  }
}

async function load() {
  try {
    show(await booster.order(id))
    problem.value = ''
  } catch (error) {
    if (lost(error)) return
    // 订单被改派或撤回后就不归我了。
    if (!order.value) problem.value = error.code === 404 ? '这笔订单已不在你名下' : error.message
    else toast(error)
  }
}

onLoad((query) => { id = query.id })
onShow(load)
onPullDownRefresh(async () => {
  await load()
  uni.stopPullDownRefresh()
})

// 订单在别处变了（409）就刷新；已经不归我（404）就退回上一页。
function failed(error) {
  if (lost(error)) return
  toast(error)
  if (error.code === 404) setTimeout(leave, 800)
  else load()
}

async function accept() {
  if (busy.value) return
  busy.value = true
  try {
    show(await booster.accept(order.value))
    toast(order.value.status === 'assigned' ? '已接单，等待队友接单' : '已接单，等待客服开始服务')
  } catch (error) {
    failed(error)
  } finally {
    busy.value = false
  }
}

function ask(kind) {
  const team = order.value.teamSize === 2
  Object.assign(sheet, kind === 'decline'
    ? { title: '拒单', message: (team ? '拒单后你和队友一起退出，整单退回客服重新派单。' : '拒单后订单退回客服重新派单。') + '请填写原因，客服可见。', placeholder: '比如：这个时间段有别的单了' }
    : { title: '退单', message: (team ? '退单后整单退回客服，你和队友都不计收入。' : '退单后订单退回客服，这单不计收入。') + '请填写原因，客服可见。', placeholder: '比如：临时有事无法继续' },
  { kind, open: true })
}

async function giveBack(reason) {
  if (busy.value) return
  busy.value = true
  try {
    await (sheet.kind === 'decline' ? booster.decline(order.value, reason) : booster.giveUp(order.value, reason))
    sheet.open = false
    toast(sheet.kind === 'decline' ? '已拒单' : '已退单')
    setTimeout(leave, 800)
  } catch (error) {
    sheet.open = false
    failed(error)
  } finally {
    busy.value = false
  }
}

const report = () => uni.navigateTo({ url: '/pkg-booster/report/report?id=' + id })
const can = (action) => order.value.actions.includes(action)
function preview(report, image) {
  const urls = report.images.map((item) => shots[item]).filter(Boolean)
  if (shots[image]) uni.previewImage({ urls, current: shots[image] })
}
</script>

<template>
  <view v-if="order" :class="{ 'above-bar': order.actions.length }">
    <view class="card">
      <view class="row">
        <view class="state" :style="{ color: statusOf(order).color }">{{ statusOf(order).text }}</view>
        <view v-if="order.teamSize === 2" class="tag gray">双人订单 · 已接单 {{ order.acceptedCount }}/2</view>
      </view>
      <view v-if="teamHint(order)" class="note">{{ teamHint(order) }}</view>
      <view v-if="order.paused" class="note warn">买家已申请售后，请等待客服处理</view>
      <view v-else-if="order.status === 'awaitingStart'" class="note">请等待客服开始服务，订单转为「进行中」后再开工</view>
      <view v-if="order.lastReject" class="note bad">报单被驳回：{{ order.lastReject.reason }}</view>
    </view>

    <view class="card">
      <view class="title">{{ order.goods.title }}</view>
      <view class="muted">{{ optionText(order.goods) }} × {{ order.quantity }}{{ order.goods.unit }}</view>
      <view class="kv first"><text class="k">订单号</text><text class="v">{{ order.id }}</text><text class="link" @click="copy(order.id)">复制</text></view>
      <view v-if="order.orderTypeName" class="kv"><text class="k">订单类型</text><text class="v">{{ order.orderTypeName }} · {{ shareText(order) }}</text></view>
      <view class="kv"><text class="k">{{ incomeLabel(order) }}</text><text class="v money">{{ incomeAmount(order) }}</text></view>
      <view v-if="order.teammate" class="kv"><text class="k">固排队友</text><text class="v">{{ order.teammate }}</text></view>
    </view>

    <view class="card">
      <view class="title">服务资料</view>
      <template v-if="order.status === 'serving'">
        <view class="kv first"><text class="k">游戏 ID</text><text class="v">{{ order.gameId || '—' }}</text><text v-if="order.gameId" class="link" @click="copy(order.gameId)">复制</text></view>
        <view class="kv"><text class="k">组队码</text><text class="v">{{ order.teamCode || '—' }}</text><text v-if="order.teamCode" class="link" @click="copy(order.teamCode)">复制</text></view>
      </template>
      <view v-else-if="['assigned', 'awaitingStart'].includes(order.status)" class="muted first">客服开始服务后，这里会显示顾客的游戏 ID 和组队码。</view>
      <view v-for="f in order.form" :key="f.label" class="kv">
        <text class="k">{{ f.label }}</text><text class="v">{{ f.value || '—' }}</text>
        <text v-if="f.visible === 'serving' && f.value" class="link" @click="copy(f.value)">复制</text>
      </view>
      <view v-if="order.dispatchNote" class="kv"><text class="k">派单备注</text><text class="v">{{ order.dispatchNote }}</text></view>
      <view v-if="order.cs" class="kv">
        <text class="k">负责客服</text><text class="v">{{ order.cs.name }} {{ order.cs.contact }}</text>
        <text v-if="order.cs.contact" class="link" @click="copy(order.cs.contact)">复制</text>
      </view>
    </view>

    <view class="card">
      <view class="title">进度</view>
      <view class="kv first"><text class="k">派单</text><text class="v">{{ dateTime(order.dispatchedAt, true) }}</text></view>
      <view v-if="order.acceptedAt" class="kv"><text class="k">接单</text><text class="v">{{ dateTime(order.acceptedAt, true) }}</text></view>
      <view v-if="order.startedAt" class="kv"><text class="k">开始服务</text><text class="v">{{ dateTime(order.startedAt, true) }}</text></view>
      <view v-if="order.completedAt" class="kv"><text class="k">完成</text><text class="v">{{ dateTime(order.completedAt, true) }}</text></view>
      <view v-if="order.refundedAt" class="kv"><text class="k">售后退款</text><text class="v">{{ dateTime(order.refundedAt, true) }}</text></view>
    </view>

    <view class="card">
      <view class="title">报单记录</view>
      <view v-if="!order.reports.length" class="muted first">还没有报单</view>
      <view v-for="(r, i) in order.reports.slice().reverse()" :key="r.at" class="report">
        <view class="row">
          <view class="strong">第 {{ order.reports.length - i }} 次报单</view>
          <view class="muted">{{ dateTime(r.at) }}</view>
        </view>
        <view class="text">{{ r.text }}</view>
        <view v-if="r.images.length" class="shots">
          <view v-for="image in r.images" :key="image" class="shot" @click="preview(r, image)">
            <image v-if="shots[image]" :src="shots[image]" mode="aspectFill" />
          </view>
        </view>
        <view v-if="r.rejectedAt" class="note bad">已驳回（{{ dateTime(r.rejectedAt) }}）：{{ r.rejectReason }}</view>
      </view>
    </view>

    <view v-if="order.actions.length" class="bar">
      <view v-if="can('giveUp')" class="btn danger" :class="{ disabled: busy }" hover-class="btn-hover" @click="ask('giveUp')">退单</view>
      <view v-if="can('decline')" class="btn plain" :class="{ disabled: busy }" hover-class="btn-hover" @click="ask('decline')">拒单</view>
      <view v-if="can('accept')" class="btn grow" :class="{ disabled: busy }" hover-class="btn-hover" @click="accept">接单</view>
      <view v-if="can('report')" class="btn grow" hover-class="btn-hover" @click="report">报单</view>
      <view v-if="!can('accept') && !can('report')" class="grow" />
    </view>
    <ReasonSheet :open="sheet.open" :title="sheet.title" :message="sheet.message" :placeholder="sheet.placeholder" :busy="busy" @confirm="giveBack" @close="sheet.open = false" />
  </view>
  <view v-else class="empty">{{ problem || '加载中…' }}</view>
</template>

<style scoped>
.state {
  font-size: 36rpx;
  font-weight: 600;
}
.first {
  margin-top: 16rpx;
}
.money {
  color: var(--brand-2);
  font-weight: 600;
}
.report {
  margin-top: 20rpx;
  padding-top: 20rpx;
  border-top: 2rpx solid var(--line);
}
.text {
  margin-top: 8rpx;
  white-space: pre-wrap;
  word-break: break-all;
}
.shots {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 12rpx;
}
.shot {
  width: 200rpx;
  height: 200rpx;
  border-radius: 12rpx;
  background: var(--fill);
  overflow: hidden;
}
.shot image {
  display: block;
  width: 100%;
  height: 100%;
}
</style>
