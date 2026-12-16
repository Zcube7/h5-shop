<script setup>
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { deliverTag } from '@/constants/order'
import { formatPrice, formatSales } from '@/utils/format'

const props = defineProps({ goods: { type: Object, required: true } })
const router = useRouter()
const open = () => router.push(`/goods/${props.goods.id}`)
const soldOut = computed(() => props.goods.stock === 0)
const service = computed(() => props.goods.deliverMode === 'service')
</script>

<template>
  <div class="goods-card" @click="open">
    <div class="cover-wrap">
      <img
        class="cover"
        :class="{ 'poster-cover': goods.poster }"
        :src="goods.image.url"
        :style="{ aspectRatio: `${goods.image.w} / ${goods.image.h}` }"
        loading="lazy"
        :alt="goods.title"
      />
      <div v-if="soldOut" class="soldout"><span>已售罄</span></div>
    </div>
    <div v-if="goods.poster" class="body poster-body">
      <div class="title ellipsis-2">{{ goods.title }}</div>
      <span class="sales">已售 {{ formatSales(goods.sales) }}</span>
      <span class="poster-link">查看详情<van-icon name="arrow" /></span>
    </div>
    <div v-else class="body" :class="{ service }">
      <div class="title ellipsis-2">{{ goods.title }}</div>
      <div class="tags">
        <span class="tag" :class="{ manual: goods.deliverMode === 'manual' }">{{ deliverTag(goods.deliverMode) }}</span>
        <span class="sub">{{ goods.subtitle }}</span>
      </div>
      <span class="price">
        <small>¥</small>{{ formatPrice(goods.minPrice) }}<span v-if="goods.multiPrice"> 起</span><span v-else-if="service" class="unit">/{{ goods.unit }}</span>
      </span>
      <span class="sales">已售 {{ formatSales(goods.sales) }}</span>
    </div>
  </div>
</template>

<style scoped>
/* 文字区高度固定（标题固定占两行），瀑布流估算的卡片高度才准 */
.goods-card {
  container-type: inline-size;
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
.poster-cover {
  object-position: top;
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
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-rows: 36px 22px 26px;
  align-items: end;
  padding: 8px 8px 10px;
}
.title {
  grid-column: 1 / -1;
  height: 36px;
  font-size: 13px;
  line-height: 18px;
}
/* 保持与普通卡片相同的文字区高度，瀑布流分列无需另算。 */
.poster-body {
  grid-template-columns: 1fr auto;
  grid-template-rows: 44px 32px;
  row-gap: 8px;
  align-items: center;
}
.poster-body .title {
  height: auto;
  font-size: 14px;
  font-weight: 600;
  line-height: 21px;
  overflow-wrap: anywhere;
}
.poster-link {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 0 8px;
  height: 100%;
  font-size: 13px;
  color: var(--brand-ink);
  background: var(--brand-tint);
  border-radius: 6px;
}
.single-poster .poster-cover {
  max-height: max(240px, 100dvh - 310px);
}
.single-poster .poster-body {
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-rows: auto 20px;
  gap: 4px 12px;
  padding: 14px;
}
.single-poster .title {
  grid-column: 1;
  font-size: 16px;
}
.single-poster .sales {
  font-size: 12px;
}
.single-poster .poster-link {
  grid-area: 1 / 2 / 3 / 3;
  height: 40px;
  padding-inline: 14px;
  font-size: 14px;
}
.tags {
  grid-column: 1 / -1;
  display: flex;
  gap: 4px;
  height: 18px;
  overflow: hidden;
  font-size: 10px;
  line-height: 16px;
  white-space: nowrap;
}
.tag {
  flex: none;
  padding: 0 4px;
  color: var(--brand);
  border: 1px solid currentColor;
  border-radius: 3px;
}
.tag.manual {
  color: #ff976a;
}
.service .tag {
  color: #6350bf;
}
.sub {
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--text-3);
}
.price,
.sales {
  white-space: nowrap;
  line-height: 20px;
}
.price {
  font-size: 16px;
}
.unit {
  margin-left: 2px;
  font-size: 11px;
  font-weight: 400;
}
.sales {
  font-size: 11px;
  color: var(--text-3);
}
/* 分类页的窄卡把销量移到标签旁，价格和单位保留一整行。 */
@container (max-width: 168px) {
  .tags {
    grid-column: 1;
    margin-right: 4px;
  }
  .sub {
    display: none;
  }
  .body:not(.poster-body) .sales {
    grid-area: 2 / 2;
    line-height: 18px;
  }
  .poster-link {
    font-size: 12px;
    padding: 0 4px;
  }
  .price {
    grid-column: 1 / -1;
  }
}
@container (max-width: 120px) {
  .body {
    padding-inline: 5px;
  }
  .tag {
    padding-inline: 2px;
  }
  .sales {
    font-size: 10px;
  }
  .price {
    font-size: 14px;
  }
}
@container (max-width: 134px) {
  .poster-body {
    grid-template-columns: 1fr;
    grid-template-rows: 40px 16px 24px;
    row-gap: 2px;
  }
}
@container (max-width: 105px) {
  .tag {
    display: none;
  }
  .price {
    font-size: 12px;
  }
}
</style>
