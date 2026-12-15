<script setup>
import { computed, nextTick, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import OrderCard from '@/components/OrderCard.vue'
import { getOrderCounts, listOrders } from '@/api/order'
import { ORDER_TABS, tabMatches } from '@/constants/order'
import { refreshPages, useLiveRefresh } from '@/composables/useLiveRefresh'
import { goBack } from '@/utils/nav'

const route = useRoute()
const router = useRouter()

const validKeys = ORDER_TABS.map((t) => t.key)
// 兼容旧版「我的」分享出来的待发货链接。
const initialTab = route.query.status === 'delivering' ? 'ongoing' : route.query.status
const active = ref(validKeys.includes(initialTab) ? initialTab : 'all')
// 只有普通虚拟商品可能待付款。保留旧链接，避免筛选中途移走当前页签。
const hasPending = ref(active.value === 'pending')
const tabs = computed(() => ORDER_TABS.filter((t) => t.key !== 'pending' || hasPending.value || active.value === 'pending'))

async function refreshPending() {
  const counts = await getOrderCounts().catch(() => null)
  if (counts) hasPending.value = counts.pending > 0
}
refreshPending()

const listRef = ref(null)
const list = ref([])
const loading = ref(false)
const finished = ref(false)
const error = ref(false)
const refreshing = ref(false)

let page = 1
let seq = 0 // 切 Tab 时丢弃上一个 Tab 还没回来的请求

// 静默刷新已加载的分页，不重置滚动位置。切页或本页操作优先于在途的轮询。
let changed = 0
useLiveRefresh(async () => {
  if (loading.value || refreshing.value || page === 1) return
  const id = seq
  const previous = changed
  const status = active.value
  try {
    const data = await refreshPages((page, size) => listOrders({ status, page, size }, { silent: true }), page - 1)
    if (seq !== id || previous !== changed) return
    list.value = data.list
    finished.value = !data.hasMore
    if (list.value.some((o) => o.status === 'pending')) hasPending.value = true
  } catch {
    // 网络中断时保留已载入的订单。
  }
})

async function onLoad() {
  const my = ++seq
  try {
    const res = await listOrders({ status: active.value, page }, { silent: true })
    if (my !== seq) return
    list.value = page === 1 ? res.list : list.value.concat(res.list)
    page += 1
    finished.value = !res.hasMore
  } catch {
    if (my === seq) error.value = true
  } finally {
    if (my === seq) {
      loading.value = false
      refreshing.value = false
    }
  }
}

function reset() {
  seq += 1
  page = 1
  list.value = []
  finished.value = false
  error.value = false
  loading.value = false
  nextTick(() => listRef.value?.check())
}

function onTab(name) {
  router.replace({ path: '/orders', query: { status: name } })
  window.scrollTo({ top: 0 })
  reset()
}

function onRefresh() {
  refreshPending()
  reset()
}

// 卡片上做了操作（取消 / 申请退款 / 撤销申请）后，就地更新；不再属于当前 Tab 的移出列表
function onChanged(updated) {
  changed++
  const i = list.value.findIndex((o) => o.id === updated.id)
  if (i < 0) return
  if (list.value[i].status === 'pending' && updated.status !== 'pending') refreshPending()
  if (!tabMatches(active.value, updated.status)) list.value.splice(i, 1)
  else list.value.splice(i, 1, updated)
}
</script>

<template>
  <div class="order-list">
    <van-nav-bar title="我的订单" left-arrow fixed placeholder @click-left="goBack(router, '/mine')" />
    <van-tabs v-model:active="active" sticky :offset-top="46" @change="onTab">
      <van-tab v-for="t in tabs" :key="t.key" :name="t.key" :title="t.key === 'aftersale' ? '售后' : t.title" />
    </van-tabs>

    <van-pull-refresh v-model="refreshing" class="body" @refresh="onRefresh">
      <van-list
        ref="listRef"
        v-model:loading="loading"
        v-model:error="error"
        :finished="finished"
        :finished-text="list.length ? '没有更多了' : ''"
        error-text="加载失败，点击重试"
        @load="onLoad"
      >
        <OrderCard v-for="o in list" :key="o.id" :order="o" @changed="onChanged" />
      </van-list>
      <van-empty v-if="finished && !list.length" image="search" description="暂无订单">
        <van-button round type="primary" to="/home">去逛逛</van-button>
      </van-empty>
    </van-pull-refresh>
  </div>
</template>

<style scoped>
.order-list {
  min-height: 100vh;
}
.body {
  min-height: calc(100vh - 90px);
}
</style>
