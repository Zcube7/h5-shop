<script setup>
import { computed, onActivated, onDeactivated, ref, watch } from 'vue'
import { showDialog, showToast } from 'vant'
import { useRoute, useRouter } from 'vue-router'
import { useUserStore } from '@/stores/user'
import { useLiveRefresh } from '@/composables/useLiveRefresh'
import { loginFor } from '@/router/buyer'
import { getBoosters, getCategories } from '@/api/goods'
import { useKeepScroll } from '@/composables/useKeepScroll'
import BoosterAvatar from '@/components/BoosterAvatar.vue'
import ServicePicker from './ServicePicker.vue'

defineOptions({ name: 'BoosterList' })

const user = useUserStore()
const route = useRoute()
const router = useRouter()
const tabs = [{ value: '', label: '全部' }, { value: 'male', label: '男神' }, { value: 'female', label: '女神' }]
const statusLabel = { available: '空闲中', busy: '忙碌中', offline: '离线' }
const genderLabel = { male: '男', female: '女' }
const listEl = ref(null)
const { resetScroll } = useKeepScroll(listEl)
const people = ref([])
const categories = ref([])
const loaded = ref(false)
const failed = ref(false)
const gender = ref('')
const keyword = ref('')
const zone = ref('')
const showZones = ref(false)
const selected = ref('')
const profile = ref(false)
const picking = ref(false)
const person = computed(() => people.value.find((b) => b.id === selected.value))
const zones = computed(() => [{ id: '', label: '三角洲专区' }, ...categories.value])
const zoneName = computed(() => zones.value.find((z) => z.id === zone.value)?.label)
const specialties = (p) => categories.value.filter((z) => p.categoryIds.includes(z.id))
const results = computed(() => {
  const term = keyword.value.trim().toLowerCase()
  return people.value.filter((b) =>
    (!gender.value || gender.value === b.gender) &&
    (!zone.value || b.categoryIds.includes(zone.value)) &&
    (!term || b.name.toLowerCase().includes(term)),
  )
})
watch([gender, keyword, zone], resetScroll)
function reset() {
  gender.value = ''
  keyword.value = ''
  zone.value = ''
}

let request = 0
async function load(silent = false) {
  const id = ++request
  failed.value = false
  try {
    const [staff, modes] = await Promise.all([getBoosters({ silent }), getCategories({ silent })])
    if (id !== request) return
    if (JSON.stringify(people.value) !== JSON.stringify(staff)) people.value = staff
    categories.value = modes
    if (!zones.value.some((z) => z.id === zone.value)) zone.value = ''
    if (picking.value && person.value?.status !== 'available') {
      picking.value = false
      showToast('打手状态已更新，请重新选择')
    }
    if (!person.value) profile.value = false
    if (user.account && route.name === 'BoosterList' && route.query.booster) {
      const person = staff.find((b) => b.id === route.query.booster)
      router.replace({ name: 'BoosterList' })
      if (person?.status === 'available') start(person)
      else showToast('打手当前无法接单，请重新选择')
    }
  } catch {
    if (id === request && (!silent || !loaded.value)) failed.value = true
  } finally {
    if (id === request) loaded.value = true
  }
}
function onStorage(e) {
  if (['h5shop:staff', 'h5shop:categories', 'h5shop:goods', 'h5shop:orders', 'h5shop:users', 'h5shop:settings'].includes(e.key)) load()
}
onActivated(() => {
  load()
  window.addEventListener('storage', onStorage)
})
onDeactivated(() => {
  request++
  window.removeEventListener('storage', onStorage)
  picking.value = profile.value = showZones.value = false
})
useLiveRefresh(() => load(true))

function details(p) {
  selected.value = p.id
  profile.value = true
}
function start(p) {
  if (p.status !== 'available') return
  if (user.guest) {
    const redirect = router.resolve({ name: 'BoosterList', query: { booster: p.id } }).fullPath
    return router.push(loginFor(redirect))
  }
  selected.value = p.id
  profile.value = false
  picking.value = true
}
function reward(p) {
  showDialog({ title: '打赏给' + p.name, message: '支付暂未开放，当前无法打赏。', confirmButtonText: '知道了', confirmButtonColor: '#ee3854' })
}
</script>

<template>
  <div class="tab-page players">
    <header>
      <h1>打手列表</h1>
      <nav aria-label="打手分类">
        <button v-for="tab in tabs" :key="tab.value" type="button" :aria-pressed="tab.value === gender" @click="gender = tab.value">
          <span>{{ tab.label }}</span>
        </button>
      </nav>
      <div class="filters">
        <button type="button" class="zone" :aria-expanded="showZones" @click="showZones = true">
          {{ zoneName }} <van-icon name="arrow-down" />
        </button>
        <van-icon name="search" size="19" />
        <input v-model="keyword" type="search" placeholder="请输入打手昵称" aria-label="打手昵称" autocomplete="off" enterkeyhint="search" maxlength="40" />
        <button v-if="keyword" class="clear" aria-label="清空搜索" @click="keyword = ''"><van-icon name="clear" /></button>
      </div>
    </header>

    <main ref="listEl">
      <van-empty v-if="failed" image="network" description="打手列表加载失败">
        <van-button round size="small" @click="load()">重新加载</van-button>
      </van-empty>
      <van-loading v-else-if="!loaded" class="loading" vertical>正在加载打手</van-loading>
      <van-empty v-else-if="!results.length" image="search" :description="people.length ? '没有匹配的打手' : '暂时没有可展示的打手'">
        <van-button v-if="people.length" round size="small" @click="reset">清空筛选</van-button>
      </van-empty>
      <article v-for="p in results" v-else :key="p.id" class="player-card">
        <button class="portrait" :aria-label="'查看' + p.name + '的资料'" @click="details(p)">
          <BoosterAvatar :id="p.id" :name="p.name" :avatar="p.avatar" :kook-avatar="p.kookAvatar" />
          <span class="status" :class="p.status">{{ statusLabel[p.status] }}</span>
        </button>
        <div class="intro">
          <button class="identity" @click="details(p)">
            <span class="name">{{ p.name }}</span>
            <span v-if="p.platform" class="platform">{{ p.platform }}</span>
            <span v-if="p.family" class="family">小窝</span>
          </button>
          <div v-if="p.gender || p.rank" class="meta">
            <span v-if="p.gender" :class="p.gender">
              <i :aria-label="genderLabel[p.gender]">{{ p.gender === 'male' ? '♂' : '♀' }}</i>
            </span>
            <span v-if="p.rank" class="rank">{{ p.rank }}</span>
          </div>
          <button v-if="p.bio" type="button" class="bio-preview" @click="details(p)">
            <span class="ellipsis-2">{{ p.bio }}</span>
          </button>
          <div class="tags">
            <span>三角洲行动</span>
            <span v-if="zone">{{ zoneName }}</span>
            <template v-else>
              <span v-for="z in specialties(p)" :key="z.id">{{ z.label }}</span>
            </template>
          </div>
          <div class="actions">
            <button type="button" class="tip" @click="reward(p)">我要打赏</button>
            <button type="button" class="book" :disabled="p.status !== 'available'" @click="start(p)">
              {{ p.status === 'available' ? '立即下单' : '暂不可约' }}
            </button>
          </div>
        </div>
      </article>
    </main>

    <van-action-sheet v-model:show="showZones" title="选择专区" cancel-text="取消" teleport="body">
      <div class="zone-list">
        <button v-for="z in zones" :key="z.id" :aria-pressed="zone === z.id" @click="zone = z.id; showZones = false">
          {{ z.id ? z.name : z.label }}<van-icon v-if="zone === z.id" name="success" />
        </button>
      </div>
    </van-action-sheet>
    <van-popup v-model:show="profile" position="bottom" round closeable safe-area-inset-bottom teleport="body">
      <div v-if="person" class="profile">
        <div :key="person.id" class="profile-content">
          <div class="portrait"><BoosterAvatar :id="person.id" :name="person.name" :avatar="person.avatar" :kook-avatar="person.kookAvatar" /></div>
          <h2>{{ person.name }}<small>{{ statusLabel[person.status] }}</small></h2>
          <div class="meta">
            <span v-if="person.gender" :class="person.gender">{{ genderLabel[person.gender] }}</span>
            <span v-if="person.rank" class="rank">等级 · {{ person.rank }}</span>
            <span v-if="person.platform" class="platform">{{ person.platform }}</span>
            <span v-if="person.family" class="family">小窝</span>
          </div>
          <template v-if="person.bio">
            <h3>个人介绍</h3>
            <p>{{ person.bio }}</p>
          </template>
          <h3>擅长玩法</h3>
          <div class="tags">
            <span v-for="z in specialties(person)" :key="z.id">{{ z.label }}</span>
          </div>
        </div>
        <button class="book" :disabled="person.status !== 'available'" @click="start(person)">
          {{ person.status === 'available' ? '立即下单' : '暂不可约' }}
        </button>
      </div>
    </van-popup>
    <ServicePicker v-if="picking && person" :booster="person" :modes="specialties(person)" :initial="zone" @close="picking = false" @reload="load" />
  </div>
</template>

<style scoped>
.players, .profile, .zone-list {
  --accent: #f43f59;
  --muted: #858993;
  color: #21232a;
}
.players {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #f5f5f6;
}
h1 { margin: 0; padding: 18px 0 8px; text-align: center; font-size: 20px; font-weight: 600; }
button:not(.van-button) {
  font: inherit;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  cursor: pointer;
}
nav { display: flex; }
nav button:not(.van-button) { flex: 1; font-size: 16px; color: #777c84; }
nav span { position: relative; display: inline-block; padding: 12px 0; }
nav button[aria-pressed="true"] span { color: var(--accent); font-weight: bold; }
nav button[aria-pressed="true"] span::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: 3px;
  background: var(--accent);
  border-radius: 4px;
}
.filters, .identity, .actions, .meta, .meta span, .tags, .zone-list button {
  display: flex;
  align-items: center;
}
.filters { margin: 14px 12px 10px; padding: 0 12px 0 15px; height: 42px; border-radius: 22px; background: white; color: var(--muted); }
button.zone { color: #252830; font-size: 14px; white-space: nowrap; margin-right: 13px; padding-right: 12px; border-right: 1px solid #e6e7ed; }
.zone .van-icon { margin-left: 5px; font-size: 12px; color: var(--muted); }
input { flex: 1; min-width: 0; padding: 0 5px; height: 100%; border: 0; background: transparent; outline: none; color: #222; font: inherit; font-size: 14px; }
input::-webkit-search-cancel-button { display: none; }
.filters:focus-within { box-shadow: inset 0 0 0 1px #ffb7c3; }
.clear { width: 24px; height: 100%; }
main { padding: 0 12px 4px; flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
.loading { padding: 76px 0; }
.player-card {
  display: grid;
  align-items: center;
  grid-template-columns: clamp(90px, 25vw, 112px) minmax(0, 1fr);
  gap: 13px;
  margin: 0 0 10px;
  padding: 13px;
  background: white;
  border-radius: 14px;
}
.portrait { position: relative; display: block; overflow: hidden; aspect-ratio: 1; width: 100%; border-radius: 12px; box-shadow: 0 3px 10px #271b4014; }
.status { position: absolute; top: 6px; left: 6px; display: inline-flex; align-items: center; gap: 4px; padding: 3px 6px; border-radius: 20px; background: #171c29bf; color: #eee; font-size: 10px; line-height: 1.1; }
.status::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.status.available { color: #75f6b5; }
.status.busy { color: #ffd481; }
.intro { min-width: 0; overflow-wrap: anywhere; }
button.identity { width: 100%; gap: 4px 6px; flex-wrap: wrap; text-align: left; }
.name { max-width: 100%; font-size: 16px; line-height: 21px; font-weight: 600; }
.platform, .family { font-size: 10px; font-weight: 600; padding: 1px 5px; color: #707681; border-radius: 4px; background: #f1f2f5; flex-shrink: 0; }
.family { color: #76529e; background: #f1e8fc; }
.meta { margin: 4px 0 6px; font-size: 12px; line-height: 1.4; gap: 4px 8px; color: var(--muted); flex-wrap: wrap; }
.meta span { max-width: 100%; }
.meta i { display: inline-grid; place-items: center; border-radius: 50%; color: white; font-size: 11px; font-weight: bold; font-style: normal; line-height: 14px; width: 14px; }
.male { color: #547ff1; }
.male i { background: #6993fc; }
.female { color: #ef628f; }
.female i { background: #ff80a4; }
.rank { background: linear-gradient(105deg,#ffb431,#fe8c12); color: white; padding: 1px 5px; font-size: 11px; font-weight: 600; border-radius: 4px; }
button.bio-preview { width: 100%; text-align: left; margin: 5px 0 7px; font-size: 12px; line-height: 17px; color: #646973; }
.tags { gap: 4px; flex-wrap: wrap; }
.tags span { background: #ebf7f1; color: #317860; font-size: 11px; line-height: 17px; border-radius: 6px; padding: 0 6px; max-width: 100%; }
.tags span + span { color: #607078; background: #f1f4f6; }
.actions { gap: 8px; justify-content: flex-end; margin-top: 10px; }
button.tip, button.book { padding: 0 13px; min-height: 31px; color: var(--accent); border-radius: 20px; border: 1px solid currentColor; white-space: nowrap; font-size: 13px; }
button.book { color: #fff; background: var(--accent); border-color: var(--accent); font-weight: 600; }
button.book:disabled { color: #8a9098; border-color: #f1f2f4; background: #f1f2f4; cursor: default; }
button:active:not(:disabled) { opacity: .76; }
.zone-list { padding: 0 20px 8px; }
.zone-list button { width: 100%; justify-content: space-between; line-height: 46px; font-size: 15px; }
.zone-list button[aria-pressed="true"] { color: var(--accent); font-weight: 600; }
.profile {
  display: flex;
  flex-direction: column;
  max-height: 86vh;
  max-height: 86dvh;
  padding-bottom: 18px;
  overflow-wrap: anywhere;
}
.profile-content { min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 24px 22px 8px; }
.profile .portrait { width: 90px; margin: 0 auto; }
.profile h2 { font-size: 20px; line-height: 1.4; margin: 12px 0 5px; text-align: center; }
.profile small { display: inline-block; margin-left: 7px; font-size: 12px; font-weight: normal; color: #65717a; }
.profile .meta { justify-content: center; font-size: 13px; color: #646973; }
.profile h3 { margin: 18px 0 6px; font-size: 14px; }
.profile p { font-size: 14px; margin: 0; line-height: 1.65; color: #585f66; white-space: pre-wrap; }
.profile .tags span { font-size: 12px; line-height: 22px; padding: 0 8px; }
.profile button.book { margin: 12px 22px 0; flex: none; height: 42px; font-size: 15px; }
@media (max-width: 370px) {
  .player-card { padding: 10px; gap: 10px; grid-template-columns: 84px minmax(0, 1fr); }
  main { padding-inline: 9px; }
  button.book, button.tip { padding-inline: 10px; font-size: 12px; }
  .tags span { font-size: 10px; padding-inline: 4px; }
}
</style>
