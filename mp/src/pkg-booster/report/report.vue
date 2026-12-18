<script setup>
// 报单：写完成说明，最多带 6 张截图。提交后进入「待确认」，由管理员审核。
import { ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { booster } from '../../api/index.js'
import { lost } from '../../route.js'
import { optionText } from '../../utils/format.js'
import { pickImages } from '../../utils/image.js'
import { requestKey, toast } from '../../utils/ui.js'

const MAX_IMAGES = 6
const order = ref(null)
const problem = ref('')
const text = ref('')
const images = ref([]) // { path, url }
const busy = ref(false)
const key = requestKey() // 这次报单的请求编号：网络不好重试时不会重复提交

const leave = () => uni.navigateBack()

onLoad(async (query) => {
  try {
    const detail = await booster.order(query.id)
    if (!detail.actions.includes('report')) {
      toast('订单状态已变，当前无需报单')
      return setTimeout(leave, 800)
    }
    order.value = detail
  } catch (error) {
    if (!lost(error)) problem.value = error.code === 404 ? '这笔订单已不在你名下' : error.message
  }
})

async function add() {
  if (busy.value) return
  busy.value = true
  try {
    images.value.push(...await pickImages(MAX_IMAGES - images.value.length))
  } catch (error) {
    toast(error)
  } finally {
    busy.value = false
  }
}

async function submit() {
  const content = text.value.trim()
  if (!content) return toast('请写完成说明')
  if (busy.value) return
  busy.value = true
  try {
    await booster.report(order.value, content, images.value.map((image) => image.url), key)
    toast('已报单，等待管理员审核')
    setTimeout(leave, 800)
  } catch (error) {
    busy.value = false
    if (lost(error)) return
    toast(error)
    // 订单已经变了或不归我了，留在这里也交不上。
    if (error.code === 409 || error.code === 404) setTimeout(leave, 800)
  }
}
</script>

<template>
  <view v-if="order" class="above-bar">
    <view class="card">
      <view class="title">{{ order.goods.title }}</view>
      <view class="muted">{{ optionText(order.goods) }} × {{ order.quantity }}{{ order.goods.unit }} · 订单号 {{ order.id }}</view>
      <view v-if="order.lastReject" class="note bad">上次报单被驳回：{{ order.lastReject.reason }}</view>
      <view v-if="order.teamSize === 2" class="note">本次代表两人报单，队友无需重复提交。</view>
    </view>
    <view class="card">
      <view class="title">完成说明</view>
      <textarea v-model="text" class="area text" maxlength="300" placeholder="请填写实际完成的任务、局数或时长。套餐有保底要求时，请注明达成情况。" :show-confirm-bar="false" />
      <view class="muted count">{{ text.length }} / 300</view>
    </view>
    <view class="card">
      <view class="title">截图<text class="muted">（选填，最多 {{ MAX_IMAGES }} 张）</text></view>
      <view class="shots">
        <view v-for="(image, i) in images" :key="image.path" class="shot">
          <image :src="image.path" mode="aspectFill" />
          <view class="remove" @click="images.splice(i, 1)">×</view>
        </view>
        <view v-if="images.length < MAX_IMAGES" class="shot add" @click="add">＋</view>
      </view>
    </view>
    <view class="bar">
      <view class="btn grow" :class="{ disabled: busy }" hover-class="btn-hover" @click="submit">提交报单</view>
    </view>
  </view>
  <view v-else class="empty">{{ problem || '加载中…' }}</view>
</template>

<style scoped>
.text {
  height: 280rpx;
  margin-top: 16rpx;
}
.count {
  margin-top: 8rpx;
  text-align: right;
}
.shots {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
  margin-top: 16rpx;
}
.shot {
  position: relative;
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
.add {
  color: var(--text-3);
  font-size: 64rpx;
  line-height: 200rpx;
  text-align: center;
}
.remove {
  position: absolute;
  top: 0;
  right: 0;
  width: 48rpx;
  height: 48rpx;
  border-radius: 0 0 0 12rpx;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  line-height: 44rpx;
  text-align: center;
}
</style>
