<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ArrowLeft, Refresh, Search } from '@element-plus/icons-vue'
import { SHOP_CATEGORIES } from '@/constants/catalog'
import { STATUS_META } from '@/constants/order'
import { formatOrderOption } from '@/utils/format'
import BoosterAvatar from '@/components/BoosterAvatar.vue'
import RankTag from '../../components/RankTag.vue'
import { authApi, boosterApi } from '../../api'
import { dateTime, yuan } from '../../utils/fmt'
import PartnerPanel from './PartnerPanel.vue'

const route = useRoute()
const router = useRouter()
const orderId = computed(() => route.params.orderId || '')
const state = ref(null)
const refreshing = ref(false)
const failed = ref(false)
const busy = ref('')
const keyword = ref('')
const tab = ref('open')
const me = computed(() => state.value?.me)
const partner = computed(() => state.value?.partner)
const zone = (o) => SHOP_CATEGORIES.find((c) => c.id === o.goods.categoryId)?.label || ''
const isOpen = (o) => o.status === 'dispatching' && (!o.offlineService || o.releasedAt != null)
function stageText(o) {
  if (isOpen(o)) return o.mine ? '已报名 · 待派单' : '可报名'
  if (o.status === 'confirming') return '待管理员审核'
  if (o.status === 'refunding') return '售后审核中'
  if (o.status === 'refunded') return '售后已处理'
  return STATUS_META[o.status]?.text
}
function hallTime(o) {
  if (o.releasedAt != null) return '开放报名 ' + dateTime(o.releasedAt).slice(5)
  return o.paidAt ? dateTime(o.paidAt).slice(5) : ''
}
const tabs = computed(() => {
  const all = state.value?.orders || []
  return [
    { key: 'open', label: '待报名', rows: all.filter(isOpen) },
    { key: 'named', label: '指定我', rows: all.filter((o) => o.named && isOpen(o)) },
    { key: 'mine', label: '我的报名', rows: all.filter((o) => o.mine) },
  ]
})
const rows = computed(() => {
  if (orderId.value) return state.value?.orders || []
  const query = keyword.value.trim().toLowerCase()
  return tabs.value.find((t) => t.key === tab.value).rows.filter((o) =>
    !query || [o.id, zone(o), o.goods.title, formatOrderOption(o.goods)].some((s) => s.toLowerCase().includes(query)))
})

let version = 0
async function load() {
  const current = ++version
  refreshing.value = true
  try {
    const res = await boosterApi.hall(orderId.value || undefined)
    if (version !== current) return
    state.value = res
    failed.value = false
  } catch {
    if (version === current) failed.value = true
  } finally {
    if (version === current) refreshing.value = false
  }
}
watch(orderId, () => {
  state.value = null
  tab.value = 'open'
  keyword.value = ''
  load()
}, { immediate: true })
function refreshOnChange(e) {
  if (['h5shop:orders', 'h5shop:staff', 'h5shop:partners'].includes(e.key)) load()
}
let timer
onMounted(() => {
  window.addEventListener('storage', refreshOnChange)
  window.addEventListener('focus', load)
  timer = setInterval(() => { if (!document.hidden && !busy.value && !refreshing.value) load() }, 10000)
})
onBeforeUnmount(() => {
  version++
  clearInterval(timer)
  window.removeEventListener('storage', refreshOnChange)
  window.removeEventListener('focus', load)
})

async function toggleOnline(online) {
  if (busy.value) return
  busy.value = 'online'
  try {
    await authApi.setStatus({ online })
    await load()
  } catch { /* 请求层已提示 */ }
  finally { busy.value = '' }
}

async function act(order, mode) {
  if (busy.value) return
  const pair = partner.value
  const cancel = mode === 'withdraw'
  const title = cancel ? '撤回报名' : mode === 'pair' ? '固排组队报名' : '单人报名'
  const action = cancel
    ? (order.mine === 'pair' ? '撤回后，你和固排队友将一起退出本次报名。' : '撤回后，订单尚未派出时可重新报名。')
    : (mode === 'pair' ? '你和 ' + pair.name + ' 将一起报名，无需对方再次确认。' : '仅你本人报名，由客服确定最终人选。')
  busy.value = order.id
  try {
    const ok = await ElMessageBox.confirm(order.goods.title + ' · ' + order.id + '\n' + action, title, {
      confirmButtonText: cancel ? '确认撤回' : '确认报名', cancelButtonText: '取消', customClass: 'hall-confirm',
    }).then(() => true).catch(() => false)
    if (!ok) return
    if (cancel) await boosterApi.withdrawApplication(order.id, order.version)
    else await boosterApi.apply(order.id, mode, mode === 'pair' ? pair.id : undefined, order.version)
    ElMessage.success(cancel ? '报名已撤回' : '报名成功，等待客服派单')
  } catch { /* 请求层已提示 */ }
  finally {
    await load()
    busy.value = ''
  }
}
</script>

<template>
  <div class="grab-hall">
    <div class="identity-row">
      <section v-if="me" class="self">
        <div class="portrait"><BoosterAvatar :id="me.id" :name="me.name" :avatar="me.avatar" :kook-avatar="me.kookAvatar" /></div>
        <div class="identity">
          <b>{{ me.name }}</b><RankTag :rank="me.rank" class="rank" />
          <p>手上 {{ me.active }} / {{ me.maxActive }} 单</p>
        </div>
        <el-switch :model-value="me.online" :disabled="!!busy" inline-prompt active-text="接单中" inactive-text="休息" @change="toggleOnline" />
      </section>
      <PartnerPanel @changed="load" />
    </div>

    <section class="workspace">
      <div class="bar">
        <el-button v-if="orderId" link :icon="ArrowLeft" @click="router.push('/b/hall')">返回抢单大厅</el-button>
        <div v-else class="filters" role="group" aria-label="订单筛选">
          <button v-for="t in tabs" :key="t.key" type="button" :aria-pressed="tab === t.key" @click="tab = t.key">
            {{ t.label }} <span>{{ t.rows.length }}</span>
          </button>
        </div>
        <el-input v-if="!orderId" v-model="keyword" class="search" :prefix-icon="Search" placeholder="订单号、专区、商品或套餐" aria-label="搜索大厅订单" clearable />
        <el-button :icon="Refresh" title="刷新" aria-label="刷新大厅" :loading="refreshing" @click="load" />
      </div>
      <p v-if="failed" class="warning">订单刷新失败，请重试。</p>
      <p v-else-if="!state" class="message">正在读取订单…</p>
      <template v-else>
        <p class="guide">固排组队只需一人报名。客服派单后，请各自到「我的接单」接单，等待客服开始服务。</p>
        <div v-if="!rows.length" class="message">
          {{ orderId ? '订单已结束或当前账号没有可查看的记录。' : keyword ? '没有匹配的订单' : tab === 'mine' ? '还没有报名记录' : tab === 'named' ? '暂时没有指定你的订单' : '暂无可报名订单' }}
          <div v-if="keyword"><el-button link type="primary" @click="keyword = ''">清空搜索</el-button></div>
          <div v-if="orderId"><el-button type="primary" plain @click="router.push('/b/hall')">查看其他订单</el-button></div>
        </div>
        <div class="list" :class="{ single: orderId }">
          <article v-for="o in rows" :key="o.id" class="offer" :class="{ named: o.named }">
            <div class="top">
              <span class="stage" :class="{ closed: !isOpen(o), applied: isOpen(o) && o.mine }">
                {{ stageText(o) }}
              </span>
              <span v-if="o.named" class="target">买家指定我</span>
              <time>{{ hallTime(o) }}</time>
            </div>
            <div class="item">
              <img :src="o.goods.image.url" alt="" />
              <div class="desc">
                <h3>{{ o.goods.title }}</h3>
                <p>{{ formatOrderOption(o.goods) }}</p>
                <small>{{ zone(o) }} · {{ o.quantity }} {{ o.goods.unit }}</small>
              </div>
              <div class="amount"><b>{{ yuan(o.amount) }}</b><small>订单金额</small></div>
            </div>
            <div class="stats"><span>需 <b>{{ o.size }}</b> 人</span><span>已报名 <b>{{ o.count }}</b> 人</span></div>
            <div class="id">订单号 {{ o.id }}</div>
            <div class="result" v-if="!isOpen(o)">
              <span>{{ !o.assignedToMe ? '本轮报名已结束' : o.status === 'awaitingStart' ? '等待客服开始服务' : '客服已派给你' }}</span>
              <el-button v-if="o.assignedToMe" type="primary" @click="router.push('/b/work')">我的接单</el-button>
            </div>
            <div class="result" v-else-if="o.mine">
              <span>{{ o.mine === 'pair' ? '已与 ' + (partner?.name || '固排队友') + ' 组队报名' : '已单人报名' }}</span>
              <el-button plain :disabled="!!busy" @click="act(o, 'withdraw')">撤回报名</el-button>
            </div>
            <template v-else>
              <div class="buttons">
                <el-button type="primary" :disabled="!!busy || !!o.blocked" @click="act(o, 'solo')">单人报名</el-button>
                <el-button type="primary" plain :disabled="!!busy || !!o.blocked || !!o.pairBlocked" @click="act(o, 'pair')">固排组队报名</el-button>
              </div>
              <p class="reason" v-if="o.blocked || o.pairBlocked">{{ o.blocked || o.pairBlocked }}</p>
            </template>
            <p class="reason" v-if="partner && o.partnerJoined && o.mine === 'solo' && isOpen(o)">固排 {{ partner.name }} 也已单独报名</p>
          </article>
        </div>
      </template>
    </section>
  </div>
</template>

<style scoped>
.grab-hall { --el-color-primary: #2563eb; color: #17243c; font-size: 14px; line-height: 1.5; max-width: 1520px; margin: auto; }
.identity-row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 14px; }
.self, .offer { border: 1px solid #e3e9f2; background: #fff; border-radius: 12px; }
.self, .bar, .top, .item, .buttons, .result, .stats { display: flex; gap: 10px; align-items: center; }
.self { padding: 12px 16px; }
.portrait { flex: none; width: 42px; height: 42px; border-radius: 12px; overflow: hidden; }
.identity, .desc { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.identity b { font-size: 16px; }
.target, .stage { border-radius: 5px; background: #fff2da; color: #925305; padding: 2px 7px; font-size: 12px; white-space: nowrap; font-weight: 600; }
.rank { margin-left: 7px; }
h3, p { margin: 0; }
p, time, small, .id { color: #66758c; font-size: 13px; }
.bar { flex-wrap: wrap; padding: 6px 0; }
.filters { display: flex; gap: 20px; flex-wrap: wrap; margin-right: auto; }
.filters button { padding: 10px 0; border: none; border-bottom: 3px solid transparent; background: none; cursor: pointer; font-size: 15px; font-weight: 600; color: #475569; }
.filters button[aria-pressed=true] { border-color: currentColor; color: #1d56ce; }
.filters span { font-size: 13px; padding: 2px 6px; border-radius: 6px; background: #e7ebf2; }
.filters button[aria-pressed=true] span { background: #dfeaff; }
.search { width: min(255px, 100%); }
.bar .el-button:last-child { padding-inline: 10px; margin-left: auto; }
.bar .search + .el-button { margin-left: 0; }
.guide { margin: 6px 0 14px; color: #536179; }
.warning { color: #ac371c; }
.message { text-align: center; color: #607088; margin-top: 14px; padding: 58px 10px; border: 1px dashed #d8e0eb; border-radius: 12px; background: #fff; line-height: 3; }
.list { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(335px,100%), 1fr)); gap: 14px; align-items: start; }
.list.single { display: block; max-width: 650px; }
.offer { padding: 16px; box-shadow: var(--shadow); transition: box-shadow .15s; }
.offer:hover { box-shadow: var(--shadow-hover); }
.offer.named { border-color: #f2c98a; box-shadow: inset 3px 0 0 #f59e0b, var(--shadow); }
.top { flex-wrap: wrap; }
.stage { background: #e5eeff; color: #174fbb; }
.stage.applied { background: #e2f7f0; color: #04735b; }
.stage.closed { background: #f1f4f8; color: #4c607a; }
time { margin-left: auto; }
.item { border-block: 1px solid #eef1f6; padding-block: 15px; margin-block: 12px; align-items: flex-start; }
.item img { flex: none; width: 46px; height: 62px; border-radius: 6px; object-fit: cover; object-position: top; }
h3 { font-size: 15px; }
.desc p { color: #43516a; margin: 3px 0; }
.amount { text-align: right; }
.amount b { display: block; font-size: 19px; font-weight: 700; font-variant-numeric: tabular-nums; color: #17243c; }
.stats { gap: 20px; }
.stats b { font-size: 17px; }
.id { margin-top: 3px; font-size: 12px; }
.result, .buttons { margin-top: 14px; }
.result { justify-content: space-between; color: #04735b; }
.result span { min-width: 0; overflow-wrap: anywhere; }
.buttons .el-button { flex: 1; margin: 0; min-height: 40px; border-radius: 8px; font-size: 14px; }
.reason { margin-top: 7px; font-size: 12px; }
:global(.hall-confirm .el-message-box__message p) { white-space: pre-line; }
@media (max-width: 970px) {
  .identity-row { grid-template-columns: minmax(0,1fr); gap: 8px; }
}
@media (max-width: 660px) {
  .filters { flex: 1 0 100%; gap: 15px; }
  .filters button { font-size: 14px; }
  .search { flex: 1; }
  .offer { padding: 12px; }
  .buttons .el-button { padding-inline: 7px; }
  .identity-row { margin-bottom: 4px; }
}
@media (max-width: 380px) {
  .amount b { font-size: 14px; }
  .item img { width: 34px; height: 43px; }
  .top { gap: 5px; }
  time { font-size: 11px; }
  .filters { gap: 8px; }
}
</style>
