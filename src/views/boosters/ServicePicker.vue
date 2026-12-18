<script setup>
import { ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { getGoodsFeed } from '@/api/goods'
import { refreshPages, useLiveRefresh } from '@/composables/useLiveRefresh'
import { formatPrice } from '@/utils/format'
import BoosterAvatar from '@/components/BoosterAvatar.vue'

const props = defineProps({
  booster: { type: Object, required: true },
  modes: { type: Array, required: true },
  initial: { type: String, default: '' },
})
const emit = defineEmits(['close', 'reload'])
const router = useRouter()
const modeId = ref(props.initial)
const scroller = ref(null)
const list = ref([])
const busy = ref(false)
const failed = ref(false)
const more = ref(false)
let page = 1
let request = 0
const fetchServices = (page, size) => getGoodsFeed({ boosterId: props.booster.id, categoryId: modeId.value, page, size }, { silent: true })

useLiveRefresh(async () => {
  if (busy.value || page < 2) return
  const id = request
  const data = await refreshPages(fetchServices, page - 1, 12).catch(() => null)
  if (id !== request || !data) return
  list.value = data.list
  more.value = data.hasMore
})

async function load() {
  const id = ++request
  busy.value = true
  failed.value = false
  try {
    const res = await fetchServices(page, 12)
    if (id !== request) return
    list.value.push(...res.list)
    more.value = res.hasMore
    page++
  } catch {
    if (id === request) failed.value = true
  } finally {
    if (id === request) busy.value = false
  }
}

watch([modeId, () => props.booster], () => {
  if (modeId.value && !props.booster.categoryIds.includes(modeId.value)) {
    modeId.value = ''
    return
  }
  list.value = []
  more.value = false
  page = 1
  scroller.value?.scrollTo(0, 0)
  load()
}, { immediate: true })

function book(g) {
  emit('close')
  router.push({ path: '/goods/' + g.id, query: { book: '1', booster: props.booster.id } })
}
</script>

<template>
  <van-popup :show="true" round position="bottom" closeable safe-area-inset-bottom teleport="body" @update:show="emit('close')">
    <div class="picker">
      <div class="head">
        <div class="photo"><BoosterAvatar :id="booster.id" :name="booster.name" :avatar="booster.avatar" :kook-avatar="booster.kookAvatar" /></div>
        <div class="title"><h2>选择服务</h2><span>已选 {{ booster.name }} · 下单时可再选 1 人</span></div>
      </div>
      <nav aria-label="可接专区">
        <button :aria-pressed="!modeId" @click="modeId = ''">全部</button>
        <button v-for="m in modes" :key="m.id" :aria-pressed="m.id === modeId" @click="modeId = m.id">{{ m.label }}</button>
      </nav>
      <div ref="scroller" class="services">
        <button v-for="g in list" :key="g.id" class="service-row" type="button" @click="book(g)">
          <img :src="g.image.url" alt="" loading="lazy" />
          <span class="info">
            <b class="ellipsis-2">{{ g.title }}</b>
            <small>{{ modes.find((c) => c.id === g.categoryId)?.name }}</small>
          </span>
          <span class="amount">¥{{ formatPrice(g.minPrice) }}<small v-if="g.multiPrice"> 起</small></span>
          <van-icon name="arrow" />
        </button>
        <van-loading v-if="busy" size="19" class="loading">加载中</van-loading>
        <button v-else-if="failed" class="more" @click="load">加载失败，点击重试</button>
        <button v-else-if="more" class="more" @click="load">加载更多服务</button>
        <van-empty v-else-if="!list.length" description="当前暂无可接服务" image-size="72">
          <button class="more" @click="emit('reload')">刷新打手状态</button>
        </van-empty>
      </div>
    </div>
  </van-popup>
</template>

<style scoped>
.picker {
  display: flex;
  flex-direction: column;
  height: 76vh;
  height: 76dvh;
  padding: 18px 16px 0;
  color: #242832;
}
.head, .service-row, nav { display: flex; gap: 10px; align-items: center; }
.head { padding-right: 30px; overflow-wrap: anywhere; }
.title { min-width: 0; line-height: 1.4; }
.photo { width: 48px; height: 48px; border-radius: 12px; overflow: hidden; flex: none; }
h2 { font-size: 18px; margin: 0 0 3px; }
.head span, .info small { font-size: 13px; color: #737985; }
button {
  padding: 0;
  appearance: none;
  border: 0;
  background: none;
  font: inherit;
  color: inherit;
  cursor: pointer;
}
nav { margin: 16px 0 6px; gap: 6px; flex-wrap: wrap; }
nav button { border-radius: 18px; padding: 7px 12px; color: #565e6a; background: #f4f5f6; font-size: 13px; }
nav button[aria-pressed="true"] { color: #dc2544; background: #ffedf1; font-weight: 600; }
.services { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
.service-row { width: 100%; padding: 12px 0; text-align: left; border-bottom: 1px solid #f1f1f3; }
.service-row img { width: 50px; height: 56px; object-fit: cover; object-position: top; border-radius: 7px; background: #f2f2f4; }
.info { font-size: 14px; min-width: 0; flex: 1; overflow-wrap: anywhere; }
.info small { display: block; margin-top: 5px; font-size: 12px; }
.amount { font-size: 14px; font-weight: 600; color: #ea344e; }
.amount small { font-weight: 400; font-size: 11px; }
.service-row .van-icon { font-size: 13px; color: #9da2ac; }
.loading, .more { padding: 16px 0; text-align: center; width: 100%; color: #757b85; font-size: 13px; }
.more { color: #dc2544; }
@media (max-height: 440px) {
  .picker { height: 90dvh; }
  nav { flex-wrap: nowrap; overflow-x: auto; }
  nav button { flex: none; }
}
</style>
