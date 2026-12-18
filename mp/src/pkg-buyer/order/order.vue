<script setup>
// 顾客的订单详情：进度、服务结果、预约资料（可改组队码）、取消和售后。
import { computed, reactive, ref, watch } from 'vue'
import { onHide, onLoad, onPullDownRefresh } from '@dcloudio/uni-app'
import { VIP_NAMES, discountText } from '@shared/constants/vip.js'
import { buyer } from '../../api/index.js'
import { lost } from '../../route.js'
import { dateTime, optionText, yuan } from '../../utils/format.js'
import { privateImage, publicUrl } from '../../utils/image.js'
import { useLive } from '../../utils/live.js'
import { copy, toast } from '../../utils/ui.js'
import { cancelOrder, contactShop, requestRefund, withdrawRefund } from '../actions.js'
import { STEPS, can, contactLabel, preferredNames, statusColor, statusNotes, statusTitle, stepOf } from '../order.js'
import RefundSheet from '../components/RefundSheet.vue'

let id = ''
const order = ref(null)
const problem = ref('')
const revealed = ref(false) // 预约资料默认打码，点「查看资料」才显示
const showHistory = ref(false)
const edit = reactive({ open: false, draft: '', busy: false })
const refunding = ref(false)
const sending = ref(false)
const shots = reactive({}) // 服务截图：接口里的地址 → 下载到本地的临时文件

const step = computed(() => stepOf(order.value))
const history = computed(() => [...(order.value.events || [])].reverse())
// 售后被驳回过，现在又不在售后流程里：把驳回原因告诉顾客
const rejected = computed(() => !!order.value.refundRejectReason && !['refunding', 'refunded'].includes(order.value.status))
const codeRemoved = computed(() => ['cancelled', 'completed', 'refunded'].includes(order.value.status))
const actions = computed(() => ['cancel', 'refund', 'refundCancel'].filter((action) => can(order.value, action)))
const saved = computed(() => order.value.goods.basePrice * order.value.quantity - order.value.amount)
const display = (value) => (!value ? '未填写' : revealed.value ? value : '••••••')

let revision = 0
async function load(silent = false) {
  // 正在改组队码或填售后原因时不自动刷新，免得订单在手底下变了。
  if (silent && (edit.open || refunding.value)) return
  const request = ++revision
  try {
    const latest = await buyer.order(id)
    if (request !== revision) return
    order.value = latest
    problem.value = ''
  } catch (error) {
    if (request !== revision || lost(error)) return
    if (!silent || !order.value) {
      order.value = null
      problem.value = error.message || '订单加载失败'
    }
  } finally {
    uni.stopPullDownRefresh()
  }
}

onLoad((query) => {
  id = query.id || ''
})
useLive(load)
onPullDownRefresh(() => load())
onHide(() => {
  revealed.value = false
})

watch(() => order.value?.canEditTeamCode, (allowed) => {
  if (!allowed) edit.open = false
})
watch(() => (order.value?.report?.images || []).join('|'), () => {
  for (const url of order.value?.report?.images || []) {
    if (!shots[url]) privateImage(url).then((path) => (shots[url] = path), () => {})
  }
})

function preview(url) {
  const urls = order.value.report.images.map((image) => shots[image]).filter(Boolean)
  if (shots[url]) uni.previewImage({ urls, current: shots[url] })
}

function startEdit() {
  edit.draft = ''
  edit.open = true
}

async function saveCode() {
  const value = edit.draft.trim()
  if (!value || [...value].length > 50) return toast('组队码需填写 1 至 50 个字符')
  if (edit.busy) return
  edit.busy = true
  try {
    order.value = await buyer.setTeamCode(order.value, value)
    edit.open = false
    toast('组队码已更新')
  } catch (error) {
    if (lost(error)) return
    toast(error)
    // 订单在这期间变了：收起输入框，把最新的订单取回来再让顾客核对。
    if (error.code === 409) {
      edit.open = false
      load()
    }
  } finally {
    edit.busy = false
  }
}

// 操作成功用返回的新订单；失败多半是订单已经变了，重新取一次。
function apply(result) {
  if (result) order.value = result
  else if (result === false) load()
}

async function submitRefund(reason) {
  sending.value = true
  const result = await requestRefund(order.value, reason)
  sending.value = false
  if (result === undefined) return
  refunding.value = false
  apply(result)
}
</script>

<template>
  <view v-if="order" :class="{ 'above-bar': actions.length }">
    <view class="head" :style="{ backgroundColor: statusColor(order) }">
      <view class="head-title">{{ statusTitle(order) }}</view>
      <view v-for="line in statusNotes(order)" :key="line" class="head-note">{{ line }}</view>
    </view>

    <view v-if="rejected" class="card">
      <view class="strong bad">售后申请未通过</view>
      <view>{{ order.refundRejectReason }}</view>
      <view class="muted">{{ dateTime(order.refundRejectedAt, true) }} · 有疑问可以联系客服</view>
    </view>

    <view class="card">
      <view class="title">{{ order.status === 'refunding' ? '申请售后前的进度' : '服务进度' }}</view>
      <view v-if="step >= 0" class="steps">
        <view v-for="(name, index) in STEPS" :key="name" class="step" :class="{ done: index < step, now: index === step }">
          <view class="dot">{{ index < step ? '✓' : index + 1 }}</view>
          <view class="step-name">{{ name }}</view>
        </view>
      </view>
      <template v-if="history.length">
        <view class="fold link" @click="showHistory = !showHistory">{{ showHistory ? '收起处理记录' : '查看处理记录' }}</view>
        <template v-if="showHistory">
          <view v-for="(event, index) in history" :key="index" class="event">
            <text class="muted when">{{ dateTime(event.at) }}</text>
            <text class="grow">{{ event.text }}</text>
          </view>
        </template>
      </template>
      <view v-if="order.cs" class="row agent">
        <view class="grow">
          <view class="strong">负责客服 · {{ order.cs.name }}</view>
          <view v-if="order.cs.contact" class="muted">{{ order.cs.contact }}</view>
        </view>
        <view v-if="order.cs.contact" class="btn plain small" hover-class="btn-hover" @click="copy(order.cs.contact)">复制联系方式</view>
      </view>
    </view>

    <view v-if="order.report" class="card">
      <view class="title">服务结果</view>
      <view class="report">{{ order.report.text }}</view>
      <view v-if="order.report.images?.length" class="shots">
        <view v-for="url in order.report.images" :key="url" class="shot" @click="preview(url)">
          <image v-if="shots[url]" :src="shots[url]" mode="aspectFill" />
        </view>
      </view>
    </view>

    <view class="card">
      <view class="row">
        <view class="title">预约资料</view>
        <view class="link" @click="revealed = !revealed">{{ revealed ? '隐藏资料' : '查看资料' }}</view>
      </view>
      <view class="kv"><text class="k">{{ contactLabel(order.contactType) }}</text><text class="v">{{ display(order.contact) }}</text></view>
      <view class="kv"><text class="k">游戏 ID</text><text class="v">{{ display(order.gameId) }}</text></view>
      <view class="kv"><text class="k">组队码</text><text class="v">{{ codeRemoved ? '已清除' : display(order.teamCode) }}</text></view>
      <template v-if="order.canEditTeamCode">
        <view v-if="!edit.open" class="btn plain small code-btn" hover-class="btn-hover" @click="startEdit">修改组队码</view>
        <template v-else>
          <input v-model="edit.draft" class="field code-input" maxlength="50" placeholder="请输入新组队码" :focus="true" />
          <view class="row">
            <view class="btn plain small grow" hover-class="btn-hover" @click="edit.open = false">取消</view>
            <view class="btn small grow" :class="{ disabled: edit.busy }" hover-class="btn-hover" @click="saveCode">保存组队码</view>
          </view>
        </template>
      </template>
    </view>

    <view class="card">
      <view class="goods">
        <image class="cover" :src="publicUrl(order.goods.image)" mode="aspectFill" />
        <view class="grow">
          <view class="title">{{ order.goods.title }}</view>
          <view v-if="order.goods.optionLabel" class="muted">{{ optionText(order.goods) }}</view>
          <view class="muted">{{ yuan(order.goods.price) }} × {{ order.quantity }} {{ order.goods.unit }}</view>
        </view>
      </view>
      <template v-if="order.goods.vipLevel != null">
        <view class="kv"><text class="k">意向打手</text><text class="v">{{ preferredNames(order) || '不指定' }}</text></view>
        <view class="kv"><text class="k">下单时等级</text><text class="v">{{ VIP_NAMES[order.goods.vipLevel] }}</text></view>
        <template v-if="order.goods.rate < 100">
          <view class="kv"><text class="k">原价</text><text class="v">{{ yuan(order.goods.basePrice * order.quantity) }}</text></view>
          <view class="kv"><text class="k">优惠</text><text class="v">{{ order.goods.benefit }} · {{ discountText(order.goods.rate) }}，−{{ yuan(saved) }}</text></view>
        </template>
      </template>
      <view class="kv"><text class="k">订单金额</text><text class="v strong">{{ yuan(order.amount) }}</text></view>
    </view>

    <view v-if="order.form?.length" class="card">
      <view class="title">下单信息</view>
      <view v-for="field in order.form" :key="field.label" class="kv">
        <text class="k">{{ field.label }}</text>
        <text v-if="field.cleared" class="v muted">订单结束，已清除</text>
        <text v-else-if="field.visible === 'serving' && field.value" class="v">已填写 · 已隐藏</text>
        <text v-else class="v">{{ field.value || '未填写' }}</text>
      </view>
    </view>

    <view class="card">
      <view class="title">订单信息 <text class="muted">· 北京时间</text></view>
      <view class="kv" @click="copy(order.id)"><text class="k">订单编号</text><text class="v">{{ order.id }}</text><text class="link">复制</text></view>
      <view class="kv"><text class="k">下单时间</text><text class="v">{{ dateTime(order.createdAt, true) }}</text></view>
      <view v-if="order.releasedAt != null" class="kv"><text class="k">进入大厅时间</text><text class="v">{{ dateTime(order.releasedAt, true) }}</text></view>
      <view v-if="order.startedAt" class="kv"><text class="k">开始时间</text><text class="v">{{ dateTime(order.startedAt, true) }}</text></view>
      <view v-if="order.deliveredAt" class="kv"><text class="k">完成时间</text><text class="v">{{ dateTime(order.deliveredAt, true) }}</text></view>
      <view v-if="order.cancelledAt" class="kv"><text class="k">取消时间</text><text class="v">{{ dateTime(order.cancelledAt, true) }}</text></view>
      <view v-if="order.status === 'refunding'" class="kv"><text class="k">申请售后</text><text class="v">{{ dateTime(order.refundRequestedAt, true) }}</text></view>
      <view v-if="order.refundedAt" class="kv"><text class="k">售后处理</text><text class="v">{{ dateTime(order.refundedAt, true) }}</text></view>
      <view v-if="order.remark" class="kv"><text class="k">备注</text><text class="v">{{ order.remark }}</text></view>
    </view>

    <view class="card row" @click="contactShop">
      <text class="grow">联系客服</text><text class="muted">›</text>
    </view>

    <view v-if="actions.length" class="bar">
      <view v-if="actions.includes('cancel')" class="btn plain grow" hover-class="btn-hover" @click="cancelOrder(order).then(apply)">取消订单</view>
      <view v-if="actions.includes('refund')" class="btn plain grow" hover-class="btn-hover" @click="refunding = true">申请售后</view>
      <view v-if="actions.includes('refundCancel')" class="btn plain grow" hover-class="btn-hover" @click="withdrawRefund(order).then(apply)">撤销申请</view>
    </view>
    <RefundSheet :order="refunding ? order : null" :busy="sending" @confirm="submitRefund" @close="refunding = false" />
  </view>
  <view v-else class="empty">{{ problem || '加载中…' }}</view>
</template>

<style scoped>
.head {
  padding: 36rpx 32rpx 40rpx;
  color: #fff;
}
.head-title {
  font-size: 38rpx;
  font-weight: 600;
}
.head-note {
  margin-top: 8rpx;
  font-size: 26rpx;
  opacity: 0.92;
}
.bad {
  color: #c9302c;
}
.steps {
  display: flex;
  margin: 28rpx 0 8rpx;
}
.step {
  position: relative;
  flex: 1;
  color: var(--text-3);
  font-size: 22rpx;
  text-align: center;
}
/* 两步之间的连线，画在后一步的左边 */
.step::before {
  position: absolute;
  top: 22rpx;
  right: 50%;
  left: -50%;
  height: 4rpx;
  background: var(--line);
  content: '';
}
.step:first-child::before {
  display: none;
}
.step.done::before,
.step.now::before {
  background: var(--brand);
}
/* 圆点盖在连线上面 */
.dot {
  position: relative;
  z-index: 1;
  width: 44rpx;
  height: 44rpx;
  margin: 0 auto 10rpx;
  border-radius: 50%;
  background: var(--fill);
  box-shadow: 0 0 0 6rpx #fff;
  line-height: 44rpx;
}
.step.done .dot {
  background: var(--brand-tint);
  color: var(--brand-2);
}
.step.now {
  color: var(--brand-2);
  font-weight: 600;
}
.step.now .dot {
  background: var(--brand);
  color: #fff;
}
.fold {
  margin-top: 20rpx;
  font-size: 26rpx;
}
.event {
  display: flex;
  gap: 20rpx;
  padding: 10rpx 0;
  font-size: 26rpx;
}
.when {
  flex: none;
  width: 170rpx;
}
.agent {
  margin-top: 20rpx;
  padding-top: 20rpx;
  border-top: 2rpx solid var(--line);
}
.report {
  margin-top: 12rpx;
  white-space: pre-wrap;
  word-break: break-all;
}
.shots {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
  margin-top: 20rpx;
}
.shot {
  width: 200rpx;
  height: 200rpx;
  border-radius: 16rpx;
  background: var(--fill);
  overflow: hidden;
}
.shot image {
  display: block;
  width: 100%;
  height: 100%;
}
.code-btn {
  display: inline-block;
  margin-top: 12rpx;
}
.code-input {
  margin-top: 16rpx;
}
.goods {
  display: flex;
  gap: 20rpx;
  margin-bottom: 12rpx;
}
.cover {
  flex: none;
  width: 140rpx;
  height: 140rpx;
  border-radius: 16rpx;
  background: var(--fill);
}
</style>
