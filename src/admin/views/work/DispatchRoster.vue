<script setup>
import { computed } from 'vue'
import { Link } from '@element-plus/icons-vue'
import BoosterAvatar from '@/components/BoosterAvatar.vue'
import { rosterPairs } from '../../utils/dispatchBoard'

const props = defineProps({ boosters: { type: Array, default: () => [] } })
const boosterId = defineModel({ type: String, default: '' })
const online = computed(() => props.boosters.filter((b) => b.online).length)
const pairs = computed(() => rosterPairs(props.boosters))

const states = { idle: '空闲', busy: '接单中', full: '已满', offline: '离线' }
const people = computed(() => props.boosters.map((b) => {
  const state = !b.online ? 'offline' : b.active >= b.maxActive ? 'full' : b.active ? 'busy' : 'idle'
  const games = b.gameNames?.join('、') || '暂未设置'
  const title = `${b.name} · ${b.rank || '未定级'} · ${states[state]} ${b.active}/${b.maxActive} 单\n擅长专区：${games}`
  return { ...b, state, title: b.partner ? title + '\n固排搭档：' + b.partner.name : title }
}))
</script>

<template>
  <section class="roster" aria-label="按实际或意向打手筛选订单">
    <div class="summary">
      <div>打手在线 <strong>{{ online }}</strong><span>/{{ boosters.length }}</span></div>
      <button v-if="boosterId" type="button" class="clear" @click="boosterId = ''">清除筛选</button>
      <span v-else class="hint">点击打手筛选</span>
    </div>
    <div v-if="people.length" class="people">
      <button
        v-for="b in people"
        :key="b.id"
        type="button"
        class="person"
        :class="b.state"
        :title="b.title"
        :aria-label="b.title"
        :aria-pressed="boosterId === b.id"
        @click="boosterId = boosterId === b.id ? '' : b.id"
      >
        <span class="portrait" aria-hidden="true">
          <BoosterAvatar :id="b.id" :name="b.name" :avatar="b.avatar" />
        </span>
        <span class="info">
          <span class="identity">
            <b class="name">{{ b.name }}</b>
            <span v-if="b.rank" class="rank">{{ b.rank }}</span>
          </span>
          <span class="load">
            <span class="state">{{ states[b.state] }}</span>
            <span>{{ b.active }}/{{ b.maxActive }} 单</span>
          </span>
        </span>
      </button>
    </div>
    <span v-else class="hint">暂无打手</span>
    <div v-if="boosters.length" class="partnerships" aria-label="当前固排搭档">
      <span class="pair-label">固排搭档 <b>{{ pairs.length }} 组</b></span>
      <span v-if="!pairs.length" class="hint">暂无已绑定的固排</span>
      <div v-else class="pairs">
        <span v-for="[a, b] in pairs" :key="a.id" class="pair" :title="a.name + ' 与 ' + b.name">
          <span>{{ a.name }}</span>
          <el-icon aria-hidden="true"><Link /></el-icon>
          <span>{{ b.name }}</span>
        </span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.roster {
  container: roster / inline-size;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  min-width: 0;
  width: 100%;
  padding: 12px;
  min-height: 94px;
  background: #fff;
  border: 1px solid #e5e9f0;
  border-radius: 10px;
  color: #17243c;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}
.summary {
  flex: none;
  display: grid;
  gap: 6px;
  padding: 0 13px 0 6px;
  border-right: 1px solid #e5e9f0;
  line-height: 20px;
  font-weight: 600;
  white-space: nowrap;
}
.summary strong { margin-left: 3px; font-size: 17px; }
.summary div span, .hint { color: #64748b; font-size: 12px; font-weight: 400; }
button {
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
button:focus-visible { outline: 2px solid #2563eb; outline-offset: -2px; }
.clear { color: #2563eb; font-size: 12px; font-weight: 500; }
.clear:hover { text-decoration: underline; }
.people {
  flex: 1;
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: max(138px, calc((100% - 20px) / 6));
  gap: 4px;
  min-width: 0;
  overflow-x: auto;
  scroll-snap-type: x proximity;
  scrollbar-width: thin;
  scrollbar-color: #ccd5e3 transparent;
}
.person {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  min-height: 68px;
  padding: 6px;
  border-radius: 8px;
  scroll-snap-align: start;
}
.person:hover { background: #f5f8fd; }
.person[aria-pressed="true"] { background: #eff6ff; color: #2563eb; box-shadow: inset 0 0 0 1.5px #2563eb; }
.idle { --dot: #12b981; --status: #08785a; }
.busy { --dot: #3b82f6; --status: #2563eb; }
.full { --dot: #f59e0b; --status: #b45309; }
.offline { --dot: #98a5b7; --status: #64748b; }
.portrait { position: relative; flex: none; width: 38px; height: 38px; }
.portrait :deep(.booster-avatar) { border-radius: 50%; }
.offline .portrait :deep(.booster-avatar) { opacity: .72; filter: grayscale(.55); }
.portrait::after {
  content: '';
  position: absolute;
  right: -1px;
  bottom: -1px;
  width: 8px;
  height: 8px;
  background: var(--dot);
  border: 2px solid white;
  border-radius: 50%;
}
.info { min-width: 0; white-space: nowrap; }
.identity, .load { display: flex; align-items: center; gap: 5px; }
.name { overflow: hidden; text-overflow: ellipsis; font-weight: 600; line-height: 20px; }
.rank { padding: 0 4px; border-radius: 4px; color: #516077; background: #eef2f7; font-size: 11px; line-height: 17px; }
.load { margin-top: 4px; color: #57677f; font-size: 12px; line-height: 17px; gap: 4px; }
.state { color: var(--status); font-weight: 500; }
.partnerships, .pairs, .pair, .pair-label { display: flex; align-items: center; }
.partnerships {
  flex: 0 0 100%;
  min-width: 0;
  gap: 14px;
  padding: 9px 6px 0;
  border-top: 1px solid #edf0f5;
  font-size: 13px;
}
.pair-label { flex: none; gap: 6px; font-weight: 600; }
.pair-label b { color: #6342ae; font-size: 12px; }
.pairs { flex-wrap: wrap; min-width: 0; max-height: 92px; gap: 6px; overflow-y: auto; }
.pair { gap: 7px; max-width: 100%; padding: 4px 9px; line-height: 18px; color: #5938a6; background: #f1edff; border-radius: 6px; font-weight: 500; }
.pair span { overflow-wrap: anywhere; min-width: 0; }
.pair .el-icon { flex: none; }
@container roster (max-width: 1010px) {
  .person { gap: 7px; padding: 4px; }
  .portrait { width: 34px; height: 34px; }
}
@container roster (max-width: 650px) {
  .partnerships { padding-inline: 0; gap: 10px; }
  .summary { padding: 0 10px 0 0; font-size: 13px; }
  .summary strong { margin-left: 0; }
  .people { grid-auto-columns: max(134px, calc((100% - 8px) / 3)); }
}
</style>
