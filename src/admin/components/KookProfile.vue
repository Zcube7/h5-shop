<script setup>
// 顾客和员工共用，只展示已同步的快照。绑定、档案编辑与资料同步由各自入口处理。
import { computed } from 'vue'
import { dateTime } from '../utils/fmt'

const props = defineProps({
  profile: { type: Object, required: true },
  kookId: [String, Number],
  compact: Boolean,
})

const nickname = computed(() => props.profile.nickname || props.profile.username || '暂无昵称')
const account = computed(() => {
  const { username, identifyNum } = props.profile
  return username ? username + (identifyNum ? '#' + identifyNum : '') : ''
})
const state = computed(() => {
  const { inGuild, online } = props.profile
  if (inGuild === false) return { text: '不在服', tone: 'warn' }
  if (online == null) return { text: '状态未知', tone: '' }
  return online ? { text: '在线', tone: 'good' } : { text: '离线', tone: '' }
})
const summary = computed(() => {
  const { roles, aliases, activeAt, syncedAt } = props.profile
  return [
    [nickname.value, account.value, state.value.text].filter(Boolean).join(' · '),
    props.kookId && 'KOOK ID ' + props.kookId,
    activeAt && '最近活跃 ' + dateTime(activeAt),
    roles?.length && '身份组 ' + roles.join('、'),
    aliases?.length && '曾用名 ' + aliases.join('、'),
    syncedAt && '同步于 ' + dateTime(syncedAt),
  ].filter(Boolean).join('\n')
})
</script>

<template>
  <span v-if="compact" class="compact" :title="summary">
    <span class="line">
      <span class="ellipsis">{{ nickname }}</span>
      <span class="pill dot" :class="state.tone">{{ state.text }}</span>
    </span>
    <span class="line muted small">
      <span v-if="account" class="ellipsis">{{ account }}</span>
      <span v-if="kookId" class="num">ID {{ kookId }}</span>
    </span>
  </span>
  <dl v-else class="kv-grid">
    <dt>最新昵称</dt>
    <dd class="line wrap">
      <b>{{ nickname }}</b>
      <span class="pill dot" :class="state.tone">{{ state.text }}</span>
      <span v-if="profile.inGuild !== false" class="muted small">{{ profile.inGuild ? '在服' : '在服情况未知' }}</span>
    </dd>
    <dt>用户名</dt>
    <dd class="line wrap">
      <span>{{ account || '—' }}</span>
      <span v-if="kookId" class="muted num">KOOK ID {{ kookId }}</span>
    </dd>
    <dt>最近活跃</dt>
    <dd class="line wrap">
      <span>{{ profile.activeAt ? dateTime(profile.activeAt) : '暂无记录' }}</span>
      <span v-if="profile.syncedAt" class="muted small">同步于 {{ dateTime(profile.syncedAt) }}</span>
    </dd>
    <dt>身份组</dt>
    <dd class="line wrap">
      <template v-if="profile.roles?.length">
        <span v-for="role in profile.roles" :key="role" class="pill role">{{ role }}</span>
      </template>
      <span v-else class="muted">暂无记录</span>
    </dd>
    <dt>曾用名</dt>
    <dd>{{ profile.aliases?.join('、') || '暂无记录' }}</dd>
  </dl>
</template>

<style scoped>
.compact { display: block; min-width: 0; line-height: 1.5; }
.line { display: flex; align-items: center; gap: 6px; min-width: 0; }
.line .pill, .compact .num { flex: none; }
.compact .pill { font-size: 11px; font-weight: 500; padding: 0 6px; }
.compact .small { margin-top: 2px; }
.small { font-size: 12px; }
.wrap { flex-wrap: wrap; gap: 4px 10px; }
.wrap .role { max-width: 100%; white-space: normal; font-weight: 500; }
</style>
