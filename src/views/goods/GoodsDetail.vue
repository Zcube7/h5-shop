<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showImagePreview } from 'vant'
import ServiceSteps from '@/components/ServiceSteps.vue'
import BookingSheet from '@/components/BookingSheet.vue'
import { getGoodsDetail } from '@/api/goods'
import { useUserStore } from '@/stores/user'
import { loginFor } from '@/router/buyer'
import { useLiveRefresh } from '@/composables/useLiveRefresh'
import { useContact } from '@/composables/useContact'
import { formatPrice, formatSales } from '@/utils/format'
import { goBack } from '@/utils/nav'

const route = useRoute()
const router = useRouter()
const user = useUserStore()
const { showContact } = useContact()

const goods = ref(null)
const loading = ref(true)
const current = ref(0)

const sheet = ref(null)
let revision = 0
async function loadGoods(silent = false) {
  const request = ++revision
  try {
    const item = await getGoodsDetail(route.params.id, { silent })
    if (request === revision) goods.value = item
  } catch (err) {
    if (request === revision && (!silent || err?.code === 404)) goods.value = null
  } finally {
    loading.value = false
  }
}
function refresh(event) {
  if (['h5shop:goods', 'h5shop:categories', 'h5shop:settings', 'h5shop:staff', 'h5shop:users', 'h5shop:orders'].includes(event.key)) loadGoods()
}
onMounted(async () => {
  window.addEventListener('storage', refresh)
  await loadGoods()
  if (route.query.book === '1' && goods.value?.onSale && service.value) {
    await nextTick()
    sheet.value?.open()
    const { book, ...query } = route.query
    router.replace({ path: route.path, query })
  }
})
onUnmounted(() => window.removeEventListener('storage', refresh))
useLiveRefresh(() => loadGoods(true))

const manual = computed(() => goods.value?.deliverMode === 'manual')
const service = computed(() => goods.value?.deliverMode === 'service')
// 不能买的原因：已下架 / 已售罄（卡密商品库存为 0）
const blocked = computed(() => {
  if (!goods.value?.onSale) return '已下架'
  if (goods.value.stock === 0) return '已售罄'
  if (goods.value.purchaseBlock) return goods.value.purchaseBlock
  if (service.value && !goods.value.options?.length) return '暂无可选价位'
  return ''
})

function preview(i) {
  const { images, poster } = goods.value
  showImagePreview({ images, startPosition: i, closeable: !!poster, showIndex: !poster || images.length > 1 })
}
function buy() {
  if (service.value && user.guest) {
    const redirect = router.resolve({ path: route.path, query: { ...route.query, book: '1' } }).fullPath
    return router.push(loginFor(redirect))
  }
  if (service.value) sheet.value.open()
  else router.push({ path: '/order/confirm', query: { goodsId: goods.value.id } })
}
</script>

<template>
  <div class="page-with-bar">
    <van-nav-bar :title="goods?.poster ? goods.title : '商品详情'" left-arrow fixed placeholder @click-left="goBack(router)">
      <template v-if="goods?.poster" #right>
        <span class="poster-sales">已售 {{ formatSales(goods.sales) }}</span>
      </template>
    </van-nav-bar>

    <template v-if="goods">
      <van-notice-bar v-if="!goods.onSale" color="#ee0a24" background="#fff1f0" left-icon="warning-o" :scrollable="false">
        该商品已下架，暂时不能购买
      </van-notice-bar>
      <template v-if="goods.poster">
        <button
          v-for="(src, i) in goods.images"
          :key="i"
          type="button"
          class="poster-image"
          :aria-label="`放大查看${goods.title}第 ${i + 1} 张原图`"
          @click="preview(i)"
        >
          <img :src="src" :alt="goods.title" />
        </button>
      </template>
      <template v-else>
        <van-swipe class="gallery" :class="{ service }" :loop="false" @change="current = $event">
          <van-swipe-item v-for="(src, i) in goods.images" :key="i" @click="preview(i)">
            <img :src="src" :alt="goods.title" />
          </van-swipe-item>
          <template #indicator>
            <div class="indicator">{{ current + 1 }}/{{ goods.images.length }}</div>
          </template>
        </van-swipe>

        <div class="card">
          <div class="price-row">
            <span class="price big">
              <small>¥</small>{{ formatPrice(goods.minPrice) }}<span v-if="goods.multiPrice"> 起</span><span v-else-if="service" class="unit">/ {{ goods.unit }}</span>
            </span>
            <span v-if="goods.originPrice > goods.price" class="origin">¥{{ formatPrice(goods.originPrice) }}</span>
            <span class="sales">已售 {{ formatSales(goods.sales) }}</span>
          </div>
          <div v-if="service && goods.min > 1" class="minimum">
            {{ goods.min }} {{ goods.unit }}起购，最低 ¥{{ formatPrice(goods.min * goods.minPrice) }}
          </div>
          <h1 class="title">{{ goods.title }}</h1>
          <div class="tags">
            <van-tag v-for="t in goods.tags" :key="t" plain type="primary">{{ t }}</van-tag>
          </div>
        </div>

        <div v-if="service" class="card">
          <h3 class="card-title">下单后的服务流程</h3>
          <ServiceSteps />
          <p v-if="goods.deliverTip" class="service-tip">{{ goods.deliverTip }}</p>
        </div>

        <van-cell-group inset class="kv-cells">
          <van-cell v-if="service" title="购买数量" :value="`${goods.min} ${goods.unit}起购，最多 ${goods.limit} ${goods.unit}`" />
          <van-cell v-else title="发货">
            <template #value>
              <div>{{ manual ? '付款后商家人工发货' : '付款后自动发货' }}</div>
              <div v-if="manual && goods.deliverTip" class="cell-sub">{{ goods.deliverTip }}</div>
            </template>
          </van-cell>
          <van-cell v-if="!service && goods.deliverFields.length" title="交付内容" :value="goods.deliverFields.join(' + ')" />
          <van-cell v-if="goods.stock !== null" title="库存">
            <template #value>
              <span :class="{ 'stock-out': goods.stock === 0 }">{{ goods.stock === 0 ? '已售罄' : `${goods.stock} 件` }}</span>
            </template>
          </van-cell>
          <van-cell v-if="!service" title="限购" :value="`每单最多 ${goods.limit} 件`" />
          <van-cell title="所属玩法" :value="goods.categoryName" is-link :to="`/category?cid=${goods.categoryId}`" />
        </van-cell-group>

        <div class="card">
          <h3 class="card-title">{{ service ? '服务说明' : '商品说明' }}</h3>
          <p v-for="(p, i) in goods.description" :key="i" class="para">{{ p }}</p>
        </div>

        <div class="card">
          <h3 class="card-title">购买须知</h3>
          <ol class="notice">
            <li v-for="(n, i) in goods.notice" :key="i">{{ n }}</li>
          </ol>
        </div>
      </template>

      <van-action-bar safe-area-inset-bottom>
        <van-action-bar-icon icon="home-o" text="推荐" to="/home" />
        <van-action-bar-icon v-if="!service" icon="service-o" text="客服" @click="showContact" />
        <van-action-bar-icon v-else icon="vip-card-o" text="VIP 权益" to="/mine/vip" />
        <van-action-bar-button type="danger" :text="blocked || (service ? '下单' : '立即购买')" :disabled="!!blocked" @click="buy" />
      </van-action-bar>
      <BookingSheet v-if="service && !user.guest" ref="sheet" :goods="goods" :preferred-id="typeof route.query.booster === 'string' ? route.query.booster : ''" @refresh="loadGoods" />
    </template>

    <van-loading v-else-if="loading" class="state" vertical>加载中...</van-loading>
    <van-empty v-else description="商品不存在或已下架">
      <van-button round type="primary" to="/home">回推荐页</van-button>
    </van-empty>
  </div>
</template>

<style scoped>
.poster-sales {
  font-size: 12px;
  color: var(--text-2);
  white-space: nowrap;
}
.poster-image {
  display: block;
  width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: zoom-in;
}
.poster-image img {
  width: 100%;
  height: auto;
}
.gallery {
  aspect-ratio: 1;
  background: #fff;
}
.gallery img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.gallery.service img {
  object-fit: contain;
}
.indicator {
  position: absolute;
  right: 12px;
  bottom: 12px;
  padding: 2px 8px;
  font-size: 12px;
  color: #fff;
  background: rgba(0, 0, 0, 0.35);
  border-radius: 10px;
}
.price-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
}
.price.big {
  font-size: 24px;
}
.unit {
  margin-left: 4px;
  font-size: 14px;
  font-weight: 400;
}
.minimum {
  margin-top: 4px;
  font-size: 13px;
  color: var(--text-2);
}
.origin {
  font-size: 12px;
  color: var(--text-3);
  text-decoration: line-through;
}
.sales {
  margin-left: auto;
  font-size: 12px;
  color: var(--text-3);
}
.title {
  margin: 8px 0;
  font-size: 17px;
  line-height: 1.4;
}
.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.service-tip {
  margin: 12px 0 0;
  text-align: center;
  color: var(--text-2);
  font-size: 13px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.para {
  margin: 0 0 8px;
  font-size: 14px;
  line-height: 1.7;
  color: var(--text-2);
}
/* Vant 的基础样式把列表的序号去掉了（list-style: none），这里加回来 */
.notice {
  margin: 0;
  padding-left: 18px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--text-2);
  list-style: decimal;
}
.notice li + li {
  margin-top: 6px;
}
.notice li::marker {
  color: var(--text-3);
}
/* 标题列固定宽度，长的值（交付内容、发货说明）不用挤在半边里折行 */
.kv-cells :deep(.van-cell__title) {
  flex: none;
  width: 5em;
}
.kv-cells :deep(.van-cell__value) {
  flex: 1;
}
.cell-sub {
  margin-top: 2px;
  font-size: 12px;
  line-height: 18px;
  color: var(--text-3);
}
.stock-out {
  color: var(--price);
}
.state {
  padding: 80px 0;
}
</style>
