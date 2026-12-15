<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { showImagePreview } from 'vant'
import { DEFAULT_VIP_THRESHOLDS, FAMILY_SIZES, VIP_NAMES } from '@/constants/vip'
import { useUserStore } from '@/stores/user'
import { loginFor } from '@/router/buyer'
import { useLiveRefresh } from '@/composables/useLiveRefresh'
import { formatPrice } from '@/utils/format'
import { goBack } from '@/utils/nav'
import VipFamily from './VipFamily.vue'

const router = useRouter()
const user = useUserStore()
const vip = computed(() => user.profile?.vip)
const loading = ref(true)
const family = ref(null)
const selected = ref(null)
const level = computed(() => selected.value ?? (vip.value?.level || 1))
const thresholds = computed(() => vip.value?.thresholds || DEFAULT_VIP_THRESHOLDS)
const poster = `${import.meta.env.BASE_URL}vip/benefits.jpg`

async function refresh(silent = false) {
  if (user.guest) return
  loading.value = true
  try {
    await user.fetch({ silent })
  } catch {
    // 个人进度加载失败时仍可查看权益和原图。
  } finally {
    loading.value = false
  }
}
function onStorage(event) {
  if (['h5shop:orders', 'h5shop:users', 'h5shop:settings'].includes(event.key)) refresh()
}
onMounted(() => {
  refresh()
  window.addEventListener('storage', onStorage)
})
onUnmounted(() => window.removeEventListener('storage', onStorage))
useLiveRefresh(() => refresh(true))

const progress = computed(() => {
  const v = vip.value
  if (!v?.nextLevel) return 100
  const start = v.level ? v.thresholds[v.level - 1] : 0
  const span = v.thresholds[v.level] - start
  return span > 0 ? Math.max(0, Math.min(100, ((v.spent - start) / span) * 100)) : 0
})
const money = (cents) => formatPrice(cents).replace(/\.00$/, '')
const preview = () => showImagePreview({ images: [poster], showIndex: false, closeable: true, maxZoom: 6 })

// 按海报的六列编排，切换预览等级只影响权益明细。
const titles = ['玩乐', '玩小酱', '玩小帅', '玩大仙', '玩神魔', '玩神']
const benefits = computed(() => {
  const n = level.value
  const trial = n <= 3
    ? `118 元绝密体验，重置 ${[1, 2, 4][n - 1]} 次`
    : `268 元绝密周体验，每周${n === 4 ? '重置 1 次' : '无限重置'}`
  const weekly = n <= 2 ? '绝密趣味单 9.7 折' : n <= 4 ? '绝密趣味单 9.5 折' : '机密趣味单 9.7 折'
  const order = ['', '小窝打手绝密陪玩 9.7 折', '小窝打手绝密陪玩 9.5 折', '小窝打手机密陪玩 9.7 折', '绝密全价单 9.7 折', '绝密全价单 9.5 折']
  const custom = ['', '', '1 次', '2 次', '冠名定制单', '冠名定制单 2 次']
  const birthday = n <= 2 ? `绝密全价单 ${n === 1 ? '9.5' : '9.3'} 折` : `${titles[n - 1]}生日福利`
  const season = ['', '', '', '赛季 33 娱乐单陪 1 小时', '赛季 33 娱乐双陪 1 小时', '每赛季永久免费帮做']
  return [
    ['每周一次', weekly],
    ['点单福利', order[n - 1]],
    ['体验福利', trial],
    ['优先派单', '无限期'],
    ['定制趣味玩法', custom[n - 1]],
    ['VIP 小家庭', `${FAMILY_SIZES[n]} 名`],
    ['KOOK 专属频道', '玩神大别野'],
    ['指定陪玩微信', n >= 3 && `${[1, 2, 4, 6][n - 3]} 名`],
    ['店长微信对接', n >= 4 && '支持'],
    ['生日福利', birthday],
    ['赛季礼遇', season[n - 1]],
  ].filter(([, value]) => value)
})
</script>

<template>
  <div class="vip-page">
    <van-nav-bar title="VIP 权益" left-arrow fixed placeholder @click-left="goBack(router, '/mine')" />

    <section v-if="vip" class="card membership" aria-label="我的会员等级">
      <img :src="poster" alt="" class="hero-art" />
      <div class="rank">
        <van-icon name="gem-o" />
        {{ vip.name }}<span v-if="vip.level">{{ titles[vip.level - 1] }}</span>
      </div>
      <div class="spent">累计消费 <strong>¥{{ money(vip.spent) }}</strong></div>
      <div class="track">
        <van-progress :percentage="progress" color="#d4c9ff" track-color="#ffffff40" :show-pivot="false" stroke-width="5" />
        <span v-if="vip.nextLevel">再消费 ¥{{ money(vip.need) }} 升至 {{ vip.nextName }}</span>
        <span v-else>已是最高等级</span>
      </div>
      <div v-if="vip.level" class="status">
        <span>趣味折扣 · {{ vip.weeklyUsed ? '本周已使用' : '本周未使用' }}</span>
        <span v-if="vip.level >= 3">VIP · {{ vip.active ? '已活跃' : '未活跃' }}</span>
      </div>
    </section>
    <van-cell v-else-if="user.guest" title="登录后查看会员等级与小家庭" value="去登录" is-link :to="loginFor('/mine/vip')" />
    <van-loading v-else-if="loading" class="loading" color="#6356aa" size="20">正在获取会员等级</van-loading>
    <van-cell v-else title="会员等级加载失败" value="重新加载" is-link @click="refresh()" />

    <VipFamily v-if="!user.guest" ref="family" />

    <section class="card details">
      <h2>等级权益</h2>
      <div class="levels" role="group" aria-label="选择要查看的等级">
        <button
          v-for="(name, i) in VIP_NAMES.slice(1)"
          :key="name"
          type="button"
          :aria-pressed="level === i + 1"
          @click="selected = i + 1"
        >{{ name }}</button>
      </div>
      <div class="threshold" aria-live="polite">
        <strong>{{ VIP_NAMES[level] }} · {{ titles[level - 1] }}</strong>
        <span>累计消费满 ¥{{ money(thresholds[level - 1]) }}</span>
      </div>
      <dl>
        <div v-for="[label, value] in benefits" :key="label" class="row">
          <dt>{{ label }}</dt>
          <dd v-if="label === 'VIP 小家庭'">
            <button class="family-link" type="button" @click="user.guest ? router.push(loginFor('/mine/vip')) : family.open()">
              {{ value }} · 查看小家庭 <van-icon name="arrow" />
            </button>
          </dd>
          <dd v-else>{{ value }}</dd>
        </div>
      </dl>
      <p v-if="level >= 3" class="rule">
        VIP3 及以上的生日福利和赛季礼遇需保持活跃。上月或本月任一月消费满 500 元即为活跃。
      </p>
    </section>

    <section class="poster">
      <h2>完整权益与活动说明</h2>
      <button type="button" aria-label="放大查看 VIP 权益海报" @click="preview">
        <span><van-icon name="expand-o" /> 点击放大</span>
        <img :src="poster" width="1500" height="4183" alt="玩神电竞三角洲 VIP 权益对照表、一次性预充和活动说明" />
      </button>
    </section>
  </div>
</template>

<style scoped>
.vip-page {
  --accent: #584ca4;
  --van-nav-bar-icon-color: var(--accent);
  min-height: 100vh;
  padding-bottom: env(safe-area-inset-bottom);
  background: #f2f1fa;
  color: #26243c;
  font-size: 14px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.loading {
  padding: 26px;
  text-align: center;
}
.membership {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  padding: 18px 16px 14px;
  background: #312e5b;
  color: white;
}
.hero-art {
  position: absolute;
  z-index: -2;
  top: -10%;
  left: 42%;
  width: 120%;
  max-width: none;
}
.membership::before {
  content: '';
  position: absolute;
  z-index: -1;
  inset: 0;
  background: linear-gradient(0deg, #312e5b 0%, #312e5bf5 28%, transparent 65%),
              linear-gradient(106deg, #272343 12%, #5850a0 47%, #5850a000 78%);
}
.rank, .status, .threshold, .row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.rank {
  font-size: 24px;
  font-weight: 800;
}
.rank span {
  font-size: 15px;
  font-weight: 500;
}
.spent {
  margin: 6px 0 24px;
  font-size: 13px;
}
.spent strong {
  margin-left: 4px;
  font-size: 17px;
}
.track {
  font-size: 13px;
  color: #efecff;
}
.track span {
  display: block;
  margin-top: 6px;
}
.status {
  flex-wrap: wrap;
  gap: 4px 14px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid #ffffff33;
  color: #e0dbff;
  font-size: 12px;
}
h2 {
  margin: 0 0 10px;
  font-size: 16px;
}
button {
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}
.levels {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 3px;
}
.levels button {
  min-height: 42px;
  border-radius: 6px;
  color: #4e4877;
  background: #f3f2fb;
  font-size: 13px;
  font-weight: 700;
}
.levels button[aria-pressed="true"] {
  color: white;
  background: var(--accent);
}
.threshold {
  justify-content: space-between;
  flex-wrap: wrap;
  margin-top: 14px;
  color: var(--accent);
}
.threshold span {
  font-size: 12px;
}
dl {
  margin: 6px 0 0;
}
.row {
  justify-content: space-between;
  padding: 10px 0;
  font-size: 13px;
}
.row + .row {
  border-top: 1px solid #efedf6;
}
dt {
  flex: none;
  color: #69677f;
}
dd {
  margin: 0;
  text-align: right;
}
.family-link { color: var(--accent); font-weight: 600; }
.rule {
  margin: 6px 0 0;
  padding: 10px;
  color: #554d80;
  background: #f4f3fb;
  border-radius: 6px;
  font-size: 12px;
}
.poster {
  position: relative;
  padding-top: 6px;
}
.poster h2 {
  padding: 0 16px;
}
.poster button, .poster img {
  display: block;
  width: 100%;
  height: auto;
  cursor: zoom-in;
}
.poster span {
  position: absolute;
  right: 16px;
  top: 6px;
  line-height: 24px;
  font-size: 13px;
  color: var(--accent);
}
</style>
