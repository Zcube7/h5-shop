<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showImagePreview } from 'vant'
import { getGoodsDetail } from '@/api/goods'
import { useContact } from '@/composables/useContact'
import { formatPrice, formatSales } from '@/utils/format'
import { goBack } from '@/utils/nav'

const route = useRoute()
const router = useRouter()
const { showContact } = useContact()

const goods = ref(null)
const loading = ref(true)
const current = ref(0)

onMounted(async () => {
  try {
    goods.value = await getGoodsDetail(route.params.id)
  } catch {
    goods.value = null
  } finally {
    loading.value = false
  }
})

const manual = computed(() => goods.value?.deliverMode === 'manual')
// 不能买的原因：已下架 / 已售罄（卡密商品库存为 0）
const blocked = computed(() => (!goods.value?.onSale ? '已下架' : goods.value.stock === 0 ? '已售罄' : ''))

const preview = (i) => showImagePreview({ images: goods.value.images, startPosition: i })
const buy = () => router.push({ path: '/order/confirm', query: { goodsId: goods.value.id } })
</script>

<template>
  <div class="page-with-bar">
    <van-nav-bar title="商品详情" left-arrow fixed placeholder @click-left="goBack(router)" />

    <template v-if="goods">
      <van-notice-bar v-if="!goods.onSale" color="#ee0a24" background="#fff1f0" left-icon="warning-o" :scrollable="false">
        该商品已下架，暂时不能购买
      </van-notice-bar>
      <van-swipe class="gallery" :loop="false" @change="current = $event">
        <van-swipe-item v-for="(src, i) in goods.images" :key="i" @click="preview(i)">
          <img :src="src" :alt="goods.title" />
        </van-swipe-item>
        <template #indicator>
          <div class="indicator">{{ current + 1 }}/{{ goods.images.length }}</div>
        </template>
      </van-swipe>

      <div class="card">
        <div class="price-row">
          <span class="price big"><small>¥</small>{{ formatPrice(goods.price) }}</span>
          <span v-if="goods.originPrice > goods.price" class="origin">¥{{ formatPrice(goods.originPrice) }}</span>
          <span class="sales">已售 {{ formatSales(goods.sales) }}</span>
        </div>
        <h1 class="title">{{ goods.title }}</h1>
        <div class="tags">
          <van-tag v-for="t in goods.tags" :key="t" plain type="primary">{{ t }}</van-tag>
        </div>
      </div>

      <van-cell-group inset class="kv-cells">
        <van-cell title="发货">
          <template #value>
            <div>{{ manual ? '付款后商家人工发货' : '付款后自动发货' }}</div>
            <div v-if="manual && goods.deliverTip" class="cell-sub">{{ goods.deliverTip }}</div>
          </template>
        </van-cell>
        <van-cell title="交付内容" :value="goods.deliverFields.join(' + ')" />
        <van-cell v-if="goods.stock !== null" title="库存">
          <template #value>
            <span :class="{ 'stock-out': goods.stock === 0 }">{{ goods.stock === 0 ? '已售罄' : `${goods.stock} 件` }}</span>
          </template>
        </van-cell>
        <van-cell title="限购" :value="`每单最多 ${goods.limit} 件`" />
        <van-cell title="分类" :value="goods.categoryName" is-link :to="`/category?cid=${goods.categoryId}`" />
      </van-cell-group>

      <div class="card">
        <h3 class="card-title">商品说明</h3>
        <p v-for="(p, i) in goods.description" :key="i" class="para">{{ p }}</p>
      </div>

      <div class="card">
        <h3 class="card-title">购买须知</h3>
        <ol class="notice">
          <li v-for="(n, i) in goods.notice" :key="i">{{ n }}</li>
        </ol>
      </div>

      <van-action-bar safe-area-inset-bottom>
        <van-action-bar-icon icon="home-o" text="首页" to="/home" />
        <van-action-bar-icon icon="service-o" text="客服" @click="showContact" />
        <van-action-bar-button type="danger" :text="blocked || '立即购买'" :disabled="!!blocked" @click="buy" />
      </van-action-bar>
    </template>

    <van-loading v-else-if="loading" class="state" vertical>加载中...</van-loading>
    <van-empty v-else description="商品不存在或已下架">
      <van-button round type="primary" to="/home">回首页</van-button>
    </van-empty>
  </div>
</template>

<style scoped>
.gallery {
  aspect-ratio: 1;
  background: #fff;
}
.gallery img {
  width: 100%;
  height: 100%;
  object-fit: cover;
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
  align-items: baseline;
  gap: 8px;
}
.price.big {
  font-size: 24px;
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
