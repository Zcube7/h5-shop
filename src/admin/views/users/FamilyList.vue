<script setup>
import { onMounted, onUnmounted, ref } from 'vue'
import { Refresh, Search } from '@element-plus/icons-vue'
import BoosterAvatar from '@/components/BoosterAvatar.vue'
import { REAL_BACKEND } from '@/config'
import { FAMILY_SIZES } from '@/constants/vip'
import { familiesApi } from '../../api'
import VipTag from '../../components/VipTag.vue'
import { dateTime } from '../../utils/fmt'

const input = ref('')
const keyword = ref('')
const page = ref(1)
const size = ref(20)
const rows = ref([])
const total = ref(0)
const loading = ref(false)
const failed = ref(false)
const expandedId = ref(null)
let revision = 0

const capacity = (row) => FAMILY_SIZES[row.vipLevel] ?? 0
const matches = (member) => !!keyword.value && member.name.toLowerCase().includes(keyword.value.toLowerCase())

function shownMembers(row) {
  if (row.id === expandedId.value || row.members.length <= 2) return row.members
  // 搜索时将命中的打手放在摘要里，展开后仍按用户确认顺序展示完整名单。
  if (keyword.value) return [...row.members].sort((a, b) => Number(matches(b)) - Number(matches(a))).slice(0, 2)
  return row.members.slice(0, 2)
}

async function load() {
  const request = ++revision
  loading.value = true
  try {
    const result = await familiesApi.list({ keyword: keyword.value, page: page.value, size: size.value })
    if (request !== revision) return
    total.value = result.total
    rows.value = result.list
    if (!rows.value.some((row) => row.id === expandedId.value)) expandedId.value = null
    failed.value = false
  } catch {
    // 请求层已提示。不要把上次查询的结果显示成当前名单。
    if (request !== revision) return
    failed.value = true
    total.value = 0
    rows.value = []
  } finally {
    if (request === revision) loading.value = false
  }
}

function search() {
  expandedId.value = null
  keyword.value = input.value.trim()
  page.value = 1
  load()
}

const syncKeys = new Set(['h5shop:users', 'h5shop:staff', 'h5shop:orders', 'h5shop:settings'])
let timer
function onStorage(event) {
  if (!syncKeys.has(event.key)) return
  clearTimeout(timer)
  timer = setTimeout(load, 100)
}

onMounted(() => {
  load()
  window.addEventListener('storage', onStorage)
  if (REAL_BACKEND) window.addEventListener('focus', load)
})
onUnmounted(() => {
  revision++
  clearTimeout(timer)
  window.removeEventListener('storage', onStorage)
  window.removeEventListener('focus', load)
})
</script>

<template>
  <div class="panel">
    <div class="toolbar">
      <el-input
        v-model="input"
        clearable
        placeholder="用户 ID / 用户昵称 / 打手昵称"
        aria-label="查找用户或打手"
        :prefix-icon="Search"
        style="width: 300px"
        @keyup.enter="search"
        @clear="search"
      />
      <el-button type="primary" @click="search">查询</el-button>
      <span class="spacer" />
      <el-button :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
    </div>
    <p class="note">用户升级后可追加打手，已确认的成员保留在名单中。此处仅供查看，按最近确认时间排序。</p>

    <el-table v-loading="loading" :data="rows" row-key="id">
      <el-table-column label="用户" min-width="148">
        <template #default="{ row }">
          <div class="ellipsis" :title="row.nickname">{{ row.nickname }}</div>
          <div class="muted small">ID {{ row.id }}</div>
        </template>
      </el-table-column>
      <el-table-column label="当前 VIP" width="94">
        <template #default="{ row }"><VipTag :level="row.vipLevel" /></template>
      </el-table-column>
      <el-table-column label="已固定 / 当前名额" width="148">
        <template #default="{ row }">
          <div><b>{{ row.members.length }}</b> / {{ capacity(row) }} 人</div>
          <div v-if="row.members.length > capacity(row)" class="small over">超过当前名额</div>
          <div v-else-if="row.members.length < capacity(row)" class="small muted">可追加 {{ capacity(row) - row.members.length }} 人</div>
        </template>
      </el-table-column>
      <el-table-column label="固定打手" min-width="360">
        <template #default="{ row }">
          <el-button
            v-if="row.members.length > 2"
            class="expand"
            link
            type="primary"
            :aria-expanded="expandedId === row.id"
            @click="expandedId = expandedId === row.id ? null : row.id"
          >
            {{ expandedId === row.id ? '收起名单' : `查看全部 ${row.members.length} 人` }}
          </el-button>
          <div class="members">
            <div v-for="member in shownMembers(row)" :key="member.id" class="member">
              <div class="portrait">
                <BoosterAvatar :id="member.id" :name="member.name" :avatar="member.avatar" :kook-avatar="member.kookAvatar" />
              </div>
              <div class="details">
                <div :class="{ ellipsis: expandedId !== row.id && row.members.length > 2, match: matches(member) }" :title="member.name">{{ member.name }}</div>
                <div class="meta small">
                  <span>{{ member.rank || '未定级' }}</span>
                  <span v-if="!member.active" class="pill bad">已停用</span>
                </div>
              </div>
            </div>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="最近确认时间" width="172">
        <template #default="{ row }">{{ dateTime(row.lockedAt) }}</template>
      </el-table-column>
      <template #empty>
        <span v-if="!loading">{{ failed ? '加载失败，请刷新重试' : keyword ? '没有匹配的用户或打手' : '还没有用户确认 VIP 小家庭' }}</span>
      </template>
    </el-table>

    <div class="pager">
      <el-pagination
        v-model:current-page="page"
        v-model:page-size="size"
        :page-sizes="[10, 20, 50]"
        :total="total"
        layout="total, sizes, prev, pager, next"
        background
        @current-change="load"
        @size-change="page = 1; load()"
      />
    </div>
  </div>
</template>

<style scoped>
.note {
  margin: 0 0 14px;
  font-size: 13px;
  color: var(--text-2);
}
.members {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(155px, 1fr));
  gap: 12px 16px;
}
.expand {
  margin-bottom: 8px;
}
.over {
  color: var(--el-color-warning-dark-2);
}
.match {
  color: var(--el-color-primary);
  font-weight: 600;
}
.member, .meta {
  display: flex;
  align-items: center;
  gap: 8px;
}
.portrait {
  flex: none;
  width: 42px;
  height: 42px;
  overflow: hidden;
  border-radius: 10px;
}
.details {
  min-width: 0;
  overflow-wrap: anywhere;
}
.meta {
  flex-wrap: wrap;
  color: var(--text-2);
}
.small {
  font-size: 12px;
}
</style>
