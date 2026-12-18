<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { showConfirmDialog, showToast } from 'vant'
import BoosterAvatar from '@/components/BoosterAvatar.vue'
import { getVipFamily, confirmVipFamily } from '@/api/user'
import { FAMILY_FIRST_PICK } from '@/constants/vip'
import { formatPrice } from '@/utils/format'
import { useLiveRefresh } from '@/composables/useLiveRefresh'

const card = ref(null)
const family = ref(null)
const failed = ref(false)
const visible = ref(false)
const expanded = ref(false)
const search = ref('')
const picked = ref([])
const saving = ref(false)

const members = computed(() => family.value?.members || [])
const first = computed(() => !members.value.length)
const canChoose = computed(() => family.value?.eligible && family.value.remaining > 0)
const maximum = computed(() => first.value ? FAMILY_FIRST_PICK : family.value.remaining)
const candidates = computed(() => family.value?.candidates || [])
const results = computed(() => {
  const q = search.value.trim().toLowerCase()
  return candidates.value.filter((b) => b.name.toLowerCase().includes(q))
})
const chosen = computed(() => picked.value.map((id) => candidates.value.find((b) => b.id === id)).filter(Boolean))
const canSave = computed(() => canChoose.value && chosen.value.length >= (first.value ? FAMILY_FIRST_PICK : 1) &&
  chosen.value.length <= maximum.value && chosen.value.filter((b) => !b.inFamily).length <= family.value.free)

let revision = 0
async function load(silent = false) {
  const request = ++revision
  try {
    const latest = await getVipFamily({ silent })
    if (request !== revision || (silent && (saving.value || visible.value))) return
    family.value = latest
    failed.value = false
    if (!canChoose.value) visible.value = false
    picked.value = picked.value.filter((id) => latest.candidates.some((b) => b.id === id))
  } catch {
    if (request !== revision || (silent && family.value)) return
    failed.value = true
    visible.value = false
  }
}
function onStorage(e) {
  if (['h5shop:users', 'h5shop:orders', 'h5shop:settings', 'h5shop:staff', 'h5shop:categories'].includes(e.key)) load()
}
onMounted(() => {
  load()
  window.addEventListener('storage', onStorage)
})
onUnmounted(() => {
  revision++
  window.removeEventListener('storage', onStorage)
})

function open() {
  if (!canChoose.value || failed.value) {
    card.value?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    expanded.value = true
    return
  }
  search.value = ''
  picked.value = []
  visible.value = true
}
defineExpose({ open })
useLiveRefresh(() => !saving.value && !visible.value && load(true))

function toggle(b) {
  if (saving.value) return
  if (picked.value.includes(b.id)) {
    picked.value = picked.value.filter((id) => id !== b.id)
    return
  }
  if (chosen.value.length >= maximum.value) return showToast(`本次最多选择 ${maximum.value} 人`)
  if (!b.inFamily && chosen.value.filter((m) => !m.inFamily).length >= family.value.free) {
    return showToast('其余名额已有登记，请从已登记的打手中选择')
  }
  picked.value.push(b.id)
}

async function submit() {
  if (!canSave.value || saving.value) return
  const ids = [...picked.value]
  const names = chosen.value.map((b) => b.name).join('、')
  saving.value = true
  try {
    const confirmed = await showConfirmDialog({
      title: `确认固定这 ${ids.length} 名打手？`,
      message: names + '\n\n名单将同步给客服，确认后不可更换。',
      confirmButtonText: '确认固定', cancelButtonText: '再选选', confirmButtonColor: '#584ca4',
      closeOnClickOverlay: false,
    }).then(() => true, () => false)
    if (!confirmed || !visible.value) return
    if (!canSave.value || ids.join() !== picked.value.join() || names !== chosen.value.map((b) => b.name).join('、')) {
      showToast('名单已更新，请重新确认')
      return
    }
    const result = await confirmVipFamily(ids)
    revision++
    family.value = result
    failed.value = false
    visible.value = false
    expanded.value = true
    picked.value = []
    showToast('名单已固定，已同步给客服')
  } catch {
    // 资格或可选名单可能已变，重新读取最新状态。
    await load()
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section ref="card" class="card family" aria-label="VIP 小家庭">
    <header>
      <h2><van-icon name="friends-o" /> VIP 小家庭</h2>
      <button v-if="failed" class="link" @click="load">重新加载</button>
      <van-loading v-else-if="!family" size="18" color="#584ca4" />
      <button v-else-if="canChoose" type="button" class="action" @click="open">
        {{ first ? '选择打手' : '添加打手' }} <van-icon name="arrow" />
      </button>
      <span v-else class="badge"><van-icon name="lock" /> {{ first ? family.disabled ? '暂不可用' : 'VIP1 解锁' : '已固定' }}</span>
    </header>
    <p v-if="failed">小家庭名单加载失败，请重试。</p>
    <template v-else-if="family">
      <p v-if="family.disabled">当前账号无法添加成员。</p>
      <p v-else-if="first && !canChoose">消费满 ¥{{ formatPrice(family.threshold).replace(/\.00$/, '') }} 可指定 2 名打手，确认后不可更换。</p>
      <p v-else-if="first">首次指定 2 名打手，确认后不可更换。{{ family.limit > 2 ? '当前共有 ' + family.limit + ' 个名额，可分批添加。' : '升级后可追加成员。' }}</p>
      <p v-else-if="!family.limit">原名单已保留，恢复 VIP 后可继续享受对应等级的权益。</p>
      <p v-else-if="members.length > family.limit">原名单已保留，当前等级的权益仅适用于前 {{ family.limit }} 名成员。</p>
      <p v-else>已固定 {{ members.length }} / {{ family.limit }} 人，{{ family.remaining ? '还可添加 ' + family.remaining + ' 人。' : '名单已同步给客服。' }}</p>
      <div v-if="members.length" class="members">
        <div v-for="b in members.slice(0, expanded ? members.length : 4)" :key="b.id" class="member">
          <div class="avatar"><BoosterAvatar :id="b.id" :name="b.name" :avatar="b.avatar" :kook-avatar="b.kookAvatar" /></div>
          <div class="info">
            <b>{{ b.name }}</b>
            <small>{{ b.active ? b.rank || '已固定' : '暂不可用' }}</small>
          </div>
        </div>
      </div>
      <button v-if="members.length > 4" class="link more" @click="expanded = !expanded">
        {{ expanded ? '收起名单' : '查看全部 ' + members.length + ' 人' }}
      </button>
    </template>
  </section>
  <van-popup v-model:show="visible" position="bottom" round teleport="body" safe-area-inset-bottom
    :close-on-click-overlay="!saving" :closeable="!saving">
    <section v-if="family" class="family-picker" aria-label="指定小家庭打手">
      <h2>{{ first ? '选择小家庭打手' : '添加小家庭成员' }}</h2>
      <p>{{ first ? '首次请选择 2 人' : maximum === 1 ? '还可添加 1 人' : '本次最多添加 ' + maximum + ' 人' }}，确认后不可更换。</p>
      <p v-if="family.free < family.remaining">已登记的打手可直接选，新增打手还可选 {{ family.free }} 人。</p>
      <div class="search">
        <van-icon name="search" size="18" />
        <input v-model="search" :disabled="saving" placeholder="搜索打手昵称" type="search" aria-label="搜索打手昵称" />
      </div>
      <div v-if="chosen.length" class="chips">
        <button v-for="b in chosen" :key="b.id" :disabled="saving" :aria-label="'取消选择' + b.name" @click="toggle(b)">
          {{ b.name }} <van-icon name="cross" />
        </button>
      </div>
      <div class="options">
        <p v-if="!candidates.length" class="empty">暂时没有可添加的打手，剩余名额会保留。</p>
        <p v-else-if="!results.length" class="empty">没有匹配的打手</p>
        <button v-for="b in results" :key="b.id" class="option" type="button" :aria-pressed="picked.includes(b.id)"
          :disabled="saving || (!picked.includes(b.id) && picked.length >= maximum)" @click="toggle(b)">
          <span class="avatar"><BoosterAvatar :id="b.id" :name="b.name" :avatar="b.avatar" :kook-avatar="b.kookAvatar" /></span>
          <span class="info">
            <b>{{ b.name }}</b>
            <em v-if="b.rank">{{ b.rank }}</em>
            <em v-if="b.inFamily">已登记</em>
            <small>{{ b.games.join(' · ') || '三角洲行动' }}</small>
          </span>
          <van-icon :name="picked.includes(b.id) ? 'checked' : 'circle'" size="22" />
        </button>
      </div>
      <footer>
        <span aria-live="polite">已选 {{ picked.length }} / {{ maximum }} 人</span>
        <van-button round color="#584ca4" :disabled="!canSave || saving" @click="submit">确认选择</van-button>
      </footer>
    </section>
  </van-popup>
</template>

<style scoped>
.family, .family-picker { font-size: 14px; line-height: 1.5; color: #26243c; overflow-wrap: anywhere; }
.family { padding: 15px 16px; }
header, h2, footer, .member, .option, .search, .badge, .action { display: flex; align-items: center; gap: 8px; }
header, footer { justify-content: space-between; }
h2 { margin: 0; font-size: 16px; }
h2 .van-icon { font-size: 21px; color: #584ca4; }
p { color: #69677f; font-size: 13px; margin: 7px 0 0; }
.family button, .option, .chips button { cursor: pointer; background: none; border: 0; padding: 0; color: inherit; }
.family button:disabled, .option:disabled { cursor: default; }
.family .action { gap: 3px; border-radius: 18px; font-size: 13px; font-weight: 600; padding: 7px 12px; background: #584ca4; color: #fff; }
.badge { font-size: 12px; color: #584ca4; background: #f3f1fe; padding: 4px 9px; gap: 3px; border-radius: 14px; }
.family .link { color: #584ca4; }
.more { width: 100%; margin-top: 10px; font-size: 13px; }
.members { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 12px; }
.member { padding: 9px; border-radius: 10px; background: #f6f5fc; }
.avatar { display: block; width: 38px; height: 38px; border-radius: 50%; overflow: hidden; flex: none; }
.info { min-width: 0; flex: 1; }
small { display: block; color: #76718e; margin-top: 2px; font-size: 12px; }
.family-picker { display: flex; flex-direction: column; padding: 20px 16px 0; max-height: 85vh; max-height: 85dvh; }
.family-picker h2 { font-size: 18px; padding-right: 32px; }
.search { background: #f4f4f8; padding: 0 12px; margin: 14px 0 8px; border-radius: 22px; color: #757185; }
.search input { width: 100%; min-width: 0; border: 0; background: transparent; height: 39px; padding: 0; color: #26243c; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; overflow-y: auto; max-height: 76px; flex: none; padding-block: 3px; }
.chips button { font-size: 12px; padding: 5px 9px; border-radius: 16px; color: #584ca4; background: #f1eefc; }
.chips .van-icon { vertical-align: -1px; }
.options { overflow-y: auto; min-height: 0; overscroll-behavior: contain; }
.option { width: 100%; gap: 12px; text-align: left; padding: 11px 5px; color: #28243b; }
.option + .option { border-top: 1px solid #efedf6; }
.option .avatar { width: 44px; height: 44px; }
.option .van-icon { color: #c8c7d3; }
.option[aria-pressed="true"] .van-icon { color: #584ca4; }
.option[aria-pressed="false"]:disabled { opacity: .5; }
em { display: inline-block; border-radius: 5px; padding: 1px 6px; font-size: 11px; font-style: normal; color: #584ca4; background: #eeeafd; margin-left: 7px; }
.empty { text-align: center; padding: 28px 0; }
footer { flex: none; padding: 12px 0; border-top: 1px solid #efedf6; color: #584ca4; font-weight: 600; }
footer .van-button { min-width: 44%; height: 42px; }
</style>
