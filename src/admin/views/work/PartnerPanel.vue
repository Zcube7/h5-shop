<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Link, Search } from '@element-plus/icons-vue'
import BoosterAvatar from '@/components/BoosterAvatar.vue'
import { matchesBoosterName } from '@/utils/orderBoosters'
import { partnerApi } from '../../api'

const emit = defineEmits(['changed'])
const data = ref(null)
const partner = computed(() => data.value?.partner)
const open = ref(false)
const keyword = ref('')
const failed = ref(false)
const pending = ref('')

const groups = computed(() => {
  if (!open.value || !data.value) return []
  const { partner, incoming, outgoing, candidates } = data.value
  if (partner) return [{ title: '当前固排', people: [partner], actions: ['unbind'] }]
  const matches = candidates.filter((b) => matchesBoosterName(b.name, keyword.value))
  return [
    { title: '收到的邀请', people: incoming, actions: ['reject', 'accept'] },
    { title: '发出的邀请', people: outgoing, actions: ['cancel'] },
    { title: '邀请打手', people: matches, actions: ['invite'], search: true },
  ].filter((group) => group.search || group.people.length)
})

let revision = 0
let refreshAfterSave = false
async function load() {
  if (pending.value) {
    refreshAfterSave = true
    return
  }
  const request = ++revision
  failed.value = false
  try {
    const next = await partnerApi.get()
    if (request !== revision) return
    const before = partner.value
    const changed = data.value && (before?.id !== next.partner?.id || before?.online !== next.partner?.online)
    data.value = next
    if (changed) emit('changed')
  } catch {
    if (request === revision) failed.value = true
  }
}

function manage() {
  keyword.value = ''
  open.value = true
  load()
}

const actions = {
  invite: { label: '邀请', type: 'primary', send: partnerApi.invite, done: '固排邀请已发出' },
  accept: {
    label: '接受', type: 'primary', send: (id) => partnerApi.respond(id, true), done: '已成为固排',
    confirm: (name) => `确定与「${name}」成为固排吗？双方其他待处理的邀请将自动取消。`,
  },
  reject: {
    label: '拒绝', send: (id) => partnerApi.respond(id, false), done: '已拒绝邀请',
    confirm: (name) => `确定拒绝「${name}」的固排邀请吗？`,
  },
  cancel: {
    label: '撤回', send: partnerApi.cancel, done: '已撤回邀请',
    confirm: (name) => `确定撤回发给「${name}」的固排邀请吗？`,
  },
  unbind: {
    label: '解除固排', type: 'danger', send: partnerApi.unbind, done: '已解除固排',
    confirm: (name) => `确定与「${name}」解除固排吗？无需对方确认，双方尚未派单的组队报名将撤销，已派出的订单不受影响。`,
  },
}

async function act(key, person) {
  if (pending.value) return
  const action = actions[key]
  if (action.confirm) {
    const ok = await ElMessageBox.confirm(action.confirm(person.name), '固排管理', {
      type: key === 'unbind' ? 'warning' : 'info',
      confirmButtonText: action.label,
      cancelButtonText: '取消',
    }).then(() => true).catch(() => false)
    if (!ok || !open.value) return
  }
  const request = ++revision
  pending.value = key + person.id
  try {
    const next = await action.send(person.id)
    if (request !== revision) return
    data.value = next
    failed.value = false
    keyword.value = ''
    if (key === 'unbind' || key === 'accept') open.value = false
    ElMessage.success(action.done)
    emit('changed')
  } catch {
    // 邀请可能已在另一端被处理，接口提示后重新核对名单。
    refreshAfterSave = true
  } finally {
    if (request === revision) {
      pending.value = ''
      if (refreshAfterSave) {
        refreshAfterSave = false
        load()
      }
    }
  }
}

function onStorage(event) {
  if (event.key === 'h5shop:partners' || event.key === 'h5shop:staff') load()
}
let timer
onMounted(() => {
  load()
  timer = window.setInterval(() => {
    if (!document.hidden && !pending.value) load()
  }, 15000)
  window.addEventListener('storage', onStorage)
  window.addEventListener('focus', load)
})
onBeforeUnmount(() => {
  revision++
  window.clearInterval(timer)
  window.removeEventListener('storage', onStorage)
  window.removeEventListener('focus', load)
})
</script>

<template>
  <section class="partner-panel" aria-label="我的固排">
    <span class="portrait">
      <BoosterAvatar v-if="partner" :id="partner.id" :name="partner.name" :avatar="partner.avatar" :kook-avatar="partner.kookAvatar" />
      <el-icon v-else :size="19"><Link /></el-icon>
    </span>
    <div class="profile" aria-live="polite">
      <template v-if="partner">
        <strong class="ellipsis" :title="partner.name">{{ partner.name }}</strong>
        <div class="meta">
          我的固排 · {{ partner.rank || '未定级' }}
          <span class="status" :class="{ online: partner.online }">{{ partner.online ? '在线' : '离线' }}</span>
        </div>
      </template>
      <template v-else-if="data">
        <strong>暂无固排</strong>
        <div v-if="data.incoming.length" class="meta highlight">{{ data.incoming.length }} 条邀请待处理</div>
        <div v-else-if="data.outgoing.length" class="meta">已发出 {{ data.outgoing.length }} 条邀请</div>
        <div v-else class="meta">邀请一名打手成为固排</div>
      </template>
      <span v-else>{{ failed ? '固排加载失败' : '正在加载固排…' }}</span>
    </div>
    <el-button v-if="failed && !data" link type="primary" @click="load">重试</el-button>
    <el-button v-else-if="data" type="primary" :plain="!data.incoming.length" @click="manage">
      {{ partner ? '管理固排' : data.incoming.length ? '查看邀请' : data.outgoing.length ? '管理邀请' : '邀请打手' }}
    </el-button>

    <el-dialog
      v-model="open"
      title="固排管理"
      width="min(460px, 94vw)"
      align-center
      append-to-body
      destroy-on-close
      :close-on-click-modal="!pending"
      :close-on-press-escape="!pending"
      :show-close="!pending"
    >
      <div class="manager">
        <div v-if="failed" class="retry">
          名单刷新失败 <el-button link type="primary" @click="load">重试</el-button>
        </div>
        <section v-for="group in groups" :key="group.title" class="group">
          <h4>{{ group.title }} <span v-if="!partner">{{ group.people.length }}</span></h4>
          <el-input v-if="group.search" v-model="keyword" :prefix-icon="Search" placeholder="搜索打手昵称" aria-label="搜索打手昵称" clearable />
          <div v-for="b in group.people" :key="b.id" class="person">
            <span class="portrait">
              <BoosterAvatar :id="b.id" :name="b.name" :avatar="b.avatar" :kook-avatar="b.kookAvatar" />
            </span>
            <div class="profile">
              <strong>{{ b.name }}</strong>
              <div class="meta">
                {{ b.rank || '未定级' }}
                <span class="status" :class="{ online: b.online }">{{ b.online ? '在线' : '离线' }}</span>
              </div>
            </div>
            <div class="actions">
              <el-button
                v-for="key in group.actions"
                :key="key"
                :type="actions[key].type"
                :plain="key !== 'accept'"
                :disabled="!!pending"
                :loading="pending === key + b.id"
                @click="act(key, b)"
              >{{ actions[key].label }}</el-button>
            </div>
          </div>
          <div v-if="!group.people.length" class="empty">
            {{ keyword.trim() ? '没有匹配的打手' : '暂无可邀请的打手' }}
          </div>
        </section>
      </div>
    </el-dialog>
  </section>
</template>

<style scoped>
.partner-panel, .person { display: flex; align-items: center; gap: 10px; min-width: 0; }
.partner-panel {
  padding: 12px 16px;
  border: 1px solid #e5e9f0;
  border-radius: 10px;
  background: #fff;
  font-size: 14px;
}
.portrait {
  display: grid;
  place-items: center;
  flex: none;
  width: 38px;
  height: 38px;
  overflow: hidden;
  border-radius: 50%;
  background: #eff6ff;
  color: #2563eb;
}
.profile { flex: 1; min-width: 0; color: #17243c; line-height: 20px; overflow-wrap: anywhere; }
.profile strong { display: block; font-weight: 600; }
.meta { display: flex; align-items: center; flex-wrap: wrap; gap: 0 8px; font-size: 12px; color: #64748b; line-height: 18px; }
.status { white-space: nowrap; }
.status::before { content: ''; display: inline-block; width: 6px; height: 6px; margin: 0 4px 2px 0; background: #98a5b7; border-radius: 50%; }
.online { color: #08785a; }
.online::before { background: #12b981; }
.highlight { color: #2563eb; }
.manager { max-height: 70vh; max-height: 70dvh; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; }
.group + .group { margin-top: 14px; }
.group h4 { margin: 0 0 8px; color: #334155; font-size: 14px; }
.group h4 span { margin-left: 4px; font-size: 12px; color: #2563eb; }
.person { padding: 9px 0; }
.person + .person { border-top: 1px solid #f1f5f9; }
.actions { display: flex; flex: none; }
.actions .el-button + .el-button { margin-left: 6px; }
.empty, .retry { padding: 14px 0; text-align: center; color: #64748b; font-size: 13px; }
@media (max-width: 480px) {
  .partner-panel { padding: 10px; gap: 8px; }
  .person { gap: 8px; }
  .portrait { width: 34px; height: 34px; }
  .partner-panel .el-button, .actions .el-button { padding-inline: 10px; }
}
</style>
