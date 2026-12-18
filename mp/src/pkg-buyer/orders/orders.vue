<script setup>
// 顾客的订单列表：全部 / 进行中 / 已完成 / 售后。订单由客服创建，这里只看进度和办售后，不能下单。
import { ref } from 'vue'
import { onLoad, onPullDownRefresh, onReachBottom } from '@dcloudio/uni-app'
import { buyer } from '../../api/index.js'
import { lost } from '../../route.js'
import { useLive } from '../../utils/live.js'
import { toast } from '../../utils/ui.js'
import { cancelOrder, requestRefund, withdrawRefund } from '../actions.js'
import BuyerTabs from '../components/BuyerTabs.vue'
import OrderCard from '../components/OrderCard.vue'
import RefundSheet from '../components/RefundSheet.vue'

const TABS = [
  { key: 'all', text: '全部' },
  { key: 'ongoing', text: '进行中', count: 'ongoing' },
  { key: 'completed', text: '已完成' },
  { key: 'aftersale', text: '售后', count: 'refunding' },
]
const SIZE = 10
const MAX_SIZE = 50 // 后端一次最多给 50 条

const tab = ref('all')
const list = ref([])
const pages = ref(0) // 已经加载了几页；0 表示还没加载过
const more = ref(false)
const counts = ref({})
const problem = ref('')
const refunding = ref(null) // 正在填售后原因的订单
const sending = ref(false)

let revision = 0
let loadingMore = false

/** 重新加载已经看过的这几页（没加载过就取第一页），翻到后面的页不会丢。 */
async function load(silent = false) {
  if (silent && (refunding.value || pages.value * SIZE > MAX_SIZE)) return
  const request = ++revision
  const keep = Math.min(Math.max(1, pages.value), MAX_SIZE / SIZE)
  try {
    const [result, summary] = await Promise.all([buyer.orders(tab.value, 1, keep * SIZE), buyer.counts()])
    if (request !== revision) return
    list.value = result.list
    more.value = result.hasMore
    pages.value = keep
    counts.value = summary
    problem.value = ''
  } catch (error) {
    if (request !== revision || lost(error)) return
    if (!silent || !pages.value) problem.value = error.message
  } finally {
    uni.stopPullDownRefresh()
  }
}

async function loadMore() {
  if (!more.value || loadingMore) return
  loadingMore = true
  const request = revision
  try {
    const result = await buyer.orders(tab.value, pages.value + 1, SIZE)
    if (request !== revision) return
    const seen = new Set(list.value.map((o) => o.id))
    list.value.push(...result.list.filter((o) => !seen.has(o.id)))
    more.value = result.hasMore
    pages.value++
  } catch (error) {
    if (!lost(error)) toast(error)
  } finally {
    loadingMore = false
  }
}

function choose(key) {
  if (key === tab.value) return
  tab.value = key
  list.value = []
  pages.value = 0
  load()
}

onLoad((query) => {
  if (TABS.some((t) => t.key === query.tab)) tab.value = query.tab
})
useLive(load)
onPullDownRefresh(() => load())
onReachBottom(loadMore)

const open = (order) => uni.navigateTo({ url: '/pkg-buyer/order/order?id=' + order.id })
// 操作完整个列表重新取一次：订单可能已经不属于当前这一栏。
const after = (result) => result !== undefined && load()

async function submitRefund(reason) {
  sending.value = true
  const result = await requestRefund(refunding.value, reason)
  sending.value = false
  if (result === undefined) return
  refunding.value = null
  load()
}
</script>

<template>
  <view class="page">
    <view class="tabs even top">
      <view v-for="t in TABS" :key="t.key" class="tab" :class="{ active: t.key === tab }" @click="choose(t.key)">
        {{ t.text }}<text v-if="t.count && counts[t.count]" class="count">{{ counts[t.count] }}</text>
      </view>
    </view>
    <OrderCard v-for="o in list" :key="o.id" :order="o" @open="open(o)" @cancel="cancelOrder(o).then(after)"
      @refund="refunding = o" @withdraw="withdrawRefund(o).then(after)" />
    <view v-if="problem && !list.length" class="empty">{{ problem }}</view>
    <view v-else-if="!pages" class="empty">加载中…</view>
    <view v-else-if="!list.length" class="empty">{{ tab === 'all' ? '还没有订单' : '这里还没有订单' }}</view>
    <view v-else class="muted end">{{ more ? '上滑加载更多' : '没有更多了' }}</view>
  </view>
  <RefundSheet :order="refunding" :busy="sending" @confirm="submitRefund" @close="refunding = null" />
  <BuyerTabs current="orders" />
</template>

<style scoped>
.page {
  padding-bottom: calc(130rpx + env(safe-area-inset-bottom));
}
/* 分栏吸在导航栏下面。浏览器预览里导航栏是页面的一部分，用 --window-top 让出它的高度；小程序里这个值是 0。 */
.top {
  position: sticky;
  top: var(--window-top, 0);
  z-index: 5;
  padding-top: 8rpx;
  padding-bottom: 8rpx;
  background: #fff;
}
.end {
  padding: 8rpx 0 32rpx;
  text-align: center;
}
</style>
