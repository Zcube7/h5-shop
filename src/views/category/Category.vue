<script setup>
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import WaterfallList from '@/components/WaterfallList.vue'
import { useKeepScroll } from '@/composables/useKeepScroll'
import { useCatalogRefresh } from '@/composables/useCatalogRefresh'
import { getCategories, getGoodsFeed } from '@/api/goods'
import { groupSections } from '@/constants/catalog'

defineOptions({ name: 'Category' })

const route = useRoute()
const router = useRouter()
const scrollEl = ref(null)
const { resetScroll } = useKeepScroll(scrollEl)

const categories = ref([])
const loaded = ref(false)
const activeCid = ref('')
const sections = computed(() => groupSections(categories.value))
const activeSection = computed(() => sections.value.find((s) => s.items.some((c) => c.id === activeCid.value)))
let lastOperation = ''

function selectSection(section) {
  const remembered = section.items.find((c) => c.id === lastOperation)
  select(remembered?.id || section.items[0].id)
}

function select(cid) {
  if (!cid) return
  if (activeCid.value !== cid) {
    activeCid.value = cid
    if (activeSection.value?.id === 'operations') lastOperation = cid
    resetScroll()
  }
  // 把当前分类写进地址，刷新或分享链接时还停在这个分类
  if (route.name === 'Category' && route.query.cid !== cid) router.replace({ path: '/category', query: { cid } })
}

// 地址里的分类不存在（被隐藏或删除）就退回第一个分类
const pick = (cid) => (categories.value.some((c) => c.id === cid) ? cid : categories.value[0]?.id)

async function loadCategories(silent = false) {
  const list = await getCategories({ silent }).catch(() => null)
  if (list) categories.value = list
  loaded.value = true
  if (!categories.value.length) activeCid.value = ''
  select(pick(route.query.cid || activeCid.value))
}
useCatalogRefresh(loadCategories)

// 从别的页面带 ?cid= 跳进来（比如首页 banner、详情页的分类）时切过去。
// 页面被缓存时这个 watch 仍在跑，所以只在当前就是分类页时响应；
// 点底部 Tab 进来不带 cid，则保持上次的分类。
watch(
  () => route.query.cid,
  (cid) => {
    if (route.name === 'Category' && cid && categories.value.length) select(pick(cid))
  },
)

const fetchFeed = (page, size = 10) => getGoodsFeed({ categoryId: activeCid.value, page, size }, { silent: true })
</script>

<template>
  <div class="tab-page category">
    <header v-if="sections.length">
      <h1>三角洲行动</h1>
      <nav class="modes" aria-label="业务板块">
        <button v-for="s in sections" :key="s.id" :class="s.id" type="button" :aria-pressed="s.id === activeSection?.id" @click="selectSection(s)">
          {{ s.name }}
        </button>
      </nav>
      <nav v-if="activeSection?.id === 'operations'" class="levels" aria-label="烽火地带玩法">
        <button v-for="c in activeSection.items" :key="c.id" type="button" :aria-pressed="c.id === activeCid" @click="select(c.id)">
          {{ c.label }}
        </button>
      </nav>
    </header>

    <div ref="scrollEl" class="main">
      <WaterfallList v-if="activeCid" :fetcher="fetchFeed" :reset-key="activeCid" />
      <van-empty v-else-if="loaded" description="暂无开放的玩法" />
      <van-loading v-else vertical>加载中…</van-loading>
    </div>
  </div>
</template>

<style scoped>
.category {
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
header {
  padding: 14px 12px 12px;
  background: #fff;
}
h1 {
  margin: 0 0 12px;
  font-size: 18px;
  color: #192e32;
}
nav {
  display: flex;
  gap: 8px;
}
button {
  flex: 1;
  border: 0;
  border-radius: 8px;
  padding: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text-2);
  background: #f1f3f5;
  line-height: 42px;
  cursor: pointer;
}
.modes [aria-pressed="true"] {
  color: white;
  background: linear-gradient(110deg, #163d3b, #1e6560);
}
.modes .warfare[aria-pressed="true"] {
  background: linear-gradient(110deg, #283b59, #3d5480);
}
.levels {
  margin-top: 10px;
  gap: 5px;
}
.levels button {
  flex: 1 0 auto;
  white-space: nowrap;
  font-size: 13px;
  line-height: 34px;
  font-weight: 400;
  border-radius: 18px;
}
.levels [aria-pressed="true"] {
  background: #e2f5ee;
  color: #105d52;
  font-weight: 600;
  box-shadow: inset 0 0 0 1px #7cc3b3;
}
.main {
  flex: 1;
  min-height: 0;
  padding-top: 10px;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
}
.van-loading {
  padding: 80px 0;
}
</style>
