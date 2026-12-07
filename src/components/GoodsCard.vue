<script setup>
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { formatPrice, formatSales } from '@/utils/format'

const props = defineProps({ goods: { type: Object, required: true } })
const router = useRouter()
const open = () => router.push(`/goods/${props.goods.id}`)
const soldOut = computed(() => props.goods.stock === 0)
const manual = computed(() => props.goods.deliverMode === 'manual')
</script>

<template>
  <div class="goods-card" @click="open">
    <div class="cover-wrap">
      <img
        class="cover"
        :src="goods.image.url"
        :style="{ aspectRatio: `${goods.image.w} / ${goods.image.h}` }"
        loading="lazy"
        :alt="goods.title"
      />
      <div v-if="soldOut" class="soldout"><span>已售罄</span></div>
    </div>
    <div class="body">
      <div class="title ellipsis-2">{{ goods.title }}</div>
      <div class="tags">
        <span class="tag" :class="{ manual }">{{ manual ? '人工发货' : '自动发货' }}</span>
        <span class="sub">{{ goods.subtitle }}</span>
      </div>
      <div class="row">
        <span class="price"><small>¥</small>{{ formatPrice(goods.price) }}</span>
        <span class="sales">已售 {{ formatSales(goods.sales) }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 文字区高度固定（标题固定占两行），瀑布流估算的卡片高度才准 */
.goods-card {
  overflow: hidden;
  margin-bottom: 8px;
  background: var(--card-bg);
  border-radius: var(--radius);
}
.cover-wrap {
  position: relative;
}
.cover {
  width: 100%;
  object-fit: cover;
  background: #eee;
}
.soldout {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.45);
}
.soldout span {
  padding: 4px 12px;
  font-size: 13px;
  color: #fff;
  background: rgba(0, 0, 0, 0.55);
  border-radius: 12px;
}
.body {
  padding: 8px 8px 10px;
}
.title {
  height: 36px;
  font-size: 13px;
  line-height: 18px;
}
.tags {
  display: flex;
  gap: 4px;
  height: 18px;
  margin-top: 4px;
  overflow: hidden;
  font-size: 10px;
  line-height: 16px;
  white-space: nowrap;
}
.tag {
  padding: 0 4px;
  color: var(--brand);
  border: 1px solid currentColor;
  border-radius: 3px;
}
.tag.manual {
  color: #ff976a;
}
.sub {
  color: var(--text-3);
}
.row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  height: 20px;
  margin-top: 6px;
}
.row .price {
  font-size: 16px;
}
.sales {
  font-size: 11px;
  color: var(--text-3);
}
</style>
