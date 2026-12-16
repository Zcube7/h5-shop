<script setup>
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { BRAND } from '@/config'
import WaterfallList from '@/components/WaterfallList.vue'
import { useKeepScroll } from '@/composables/useKeepScroll'
import { useCatalogRefresh } from '@/composables/useCatalogRefresh'
import { getBanners, getCategories, getGoodsFeed } from '@/api/goods'
import { useShopStore } from '@/stores/shop'

defineOptions({ name: 'Home' }) // keep-alive 按名字缓存

const router = useRouter()
const shop = useShopStore()
const scrollEl = ref(null)
useKeepScroll(scrollEl)

const banners = ref([])
const categories = ref([])
const catalogKey = computed(() => categories.value.map((c) => c.id).join(','))
const bannersLoaded = ref(false)
// Banner 列表变了（后台改过）就重建轮播
const bannerKey = computed(() => banners.value.map((b) => b.id).join(','))

// 店名、公告、Banner 都可能在后台改过：每次回到首页都重新拿一次
async function loadTop(silent = false) {
  const [list, modes] = await Promise.all([getBanners({ silent }).catch(() => null), getCategories({ silent }).catch(() => null), shop.fetch()])
  if (list) banners.value = list
  if (modes) categories.value = modes
  bannersLoaded.value = true
}
useCatalogRefresh(loadTop)

function openBanner(b) {
  if (b.link?.type === 'goods') router.push(`/goods/${b.link.id}`)
  else if (b.link?.type === 'category') router.push({ path: '/category', query: { cid: b.link.id } })
}

const fetchFeed = (page, size = 10) => getGoodsFeed({ page, size }, { silent: true })
</script>

<template>
  <div ref="scrollEl" class="tab-page home">
    <header class="home-header">
      <span class="logo"><img :src="BRAND.avatar" alt="" />三角洲行动</span>
      <span class="slogan">{{ shop.info.shopName }} · 陪玩服务</span>
    </header>

    <div v-if="!bannersLoaded || banners.length" class="banner-wrap">
      <van-swipe v-if="banners.length" :key="bannerKey" class="banner" :autoplay="3000" indicator-color="#fff" lazy-render>
        <van-swipe-item v-for="b in banners" :key="b.id" @click="openBanner(b)">
          <img :src="b.image" :alt="b.title" />
        </van-swipe-item>
      </van-swipe>
      <div v-else class="banner banner-skeleton" />
    </div>

    <van-notice-bar v-if="shop.info.notice" class="notice" left-icon="volume-o" :text="shop.info.notice" :scrollable="false" wrapable />

    <div class="section-title">推荐服务</div>
    <WaterfallList v-if="catalogKey" :fetcher="fetchFeed" :reset-key="catalogKey" />
    <van-empty v-else-if="bannersLoaded" description="暂无开放的玩法" />
  </div>
</template>

<style scoped>
.home-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 14px 14px 12px;
  background: linear-gradient(180deg, var(--brand-tint), var(--page-bg));
}
.logo {
  flex: none;
  font-size: 20px;
  font-weight: 800;
  letter-spacing: .04em;
  color: #192e32;
}
.logo {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}
.logo img {
  width: 32px;
  height: 32px;
  object-fit: cover;
  border-radius: 9px;
  box-shadow: 0 0 0 1px rgba(238, 65, 128, 0.25);
}
.slogan {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 12px;
  color: var(--text-2);
}
.banner-wrap {
  padding: 0 12px;
}
.banner {
  overflow: hidden;
  aspect-ratio: 75 / 32;
  border-radius: var(--radius);
  transform: translateZ(0); /* 让 iOS 上圆角裁切生效 */
}
.banner img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.notice {
  margin: 8px 12px 0;
  border-radius: var(--radius);
  font-size: 12px;
  line-height: 18px;
}
.banner-skeleton {
  background: #e9e9ec;
}
.section-title {
  padding: 14px 16px 10px;
  font-size: 16px;
  font-weight: 600;
}
</style>
