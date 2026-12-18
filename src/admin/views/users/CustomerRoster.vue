<script setup>
// 顾客名册：KOOK 等渠道整理的顾客。管理员把名册与买家账号关联后，名册等级作为该买家商城 VIP 的保底。
import { onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ArrowDown, Link, Plus, Search } from '@element-plus/icons-vue'
import { VIP_NAMES } from '@/constants/vip'
import { customersApi, usersApi } from '../../api'
import VipTag from '../../components/VipTag.vue'
import { useAdminStore } from '../../stores/admin'
import { dateTime } from '../../utils/fmt'

const admin = useAdminStore()
const LEVELS = VIP_NAMES.map((name, level) => ({ level, name: level ? name : '普通顾客' }))

const q = reactive({ keyword: '', kind: '', level: '', linked: '', page: 1, size: 20 })
const rows = ref([])
const total = ref(0)
const summary = ref({ total: 0, vip: 0, linked: 0 })
const loading = ref(false)

const filters = () => ({ keyword: q.keyword.trim(), kind: q.kind, level: q.level, linked: q.linked })
async function load() {
  loading.value = true
  try {
    const res = await customersApi.list({ ...filters(), page: q.page, size: q.size })
    rows.value = res.list
    total.value = res.total
    summary.value = res.summary
  } catch {
    /* 已提示 */
  } finally {
    loading.value = false
  }
}
function search() {
  q.page = 1
  load()
}
function reset() {
  Object.assign(q, { keyword: '', kind: '', level: '', linked: '' })
  search()
}
onMounted(load)

// ---------- 新增 / 编辑 ----------
const form = reactive({ open: false, id: null, kookName: '', kookId: '', kookTag: '', vipFloor: 0, note: '', saving: false })
function edit(row) {
  Object.assign(form, row
    ? { open: true, id: row.id, kookName: row.kookName, kookId: row.kookId || '', kookTag: row.kookTag, vipFloor: row.vipFloor, note: row.note }
    : { open: true, id: null, kookName: '', kookId: '', kookTag: '', vipFloor: 0, note: '' })
}
async function save() {
  if (form.saving) return
  form.saving = true
  try {
    await customersApi.save({
      id: form.id,
      kookName: form.kookName,
      kookId: form.kookId,
      kookTag: form.kookTag,
      vipFloor: form.vipFloor,
      note: form.note,
    })
    ElMessage.success(form.id ? '已保存' : '已加入名册')
    form.open = false
    load()
    admin.changed()
  } catch {
    /* 已提示，保留填写内容 */
  } finally {
    form.saving = false
  }
}

// ---------- 关联买家 ----------
const link = reactive({ open: false, row: null, userId: '', options: [], searching: false, saving: false })
function openLink(row) {
  Object.assign(link, { open: true, row, userId: '', options: [] })
  findBuyers(row.kookName)
}
let searchRevision = 0
async function findBuyers(keyword) {
  const id = ++searchRevision
  link.searching = true
  try {
    const res = await usersApi.list({ keyword: keyword.trim(), size: 20 })
    if (id === searchRevision) link.options = res.list
  } catch {
    /* 已提示 */
  } finally {
    if (id === searchRevision) link.searching = false
  }
}
async function saveLink() {
  if (!link.userId || link.saving) return
  link.saving = true
  try {
    await customersApi.link(link.row.id, link.userId)
    ElMessage.success('已关联，该买家的 VIP 不低于名册等级')
    link.open = false
    load()
    admin.changed()
  } catch {
    /* 已提示 */
  } finally {
    link.saving = false
  }
}
async function unlink(row) {
  const ok = await ElMessageBox.confirm(
    `解除「${row.kookName}」与买家 ${row.user?.nickname || row.userId} 的关联后，该买家的 VIP 恢复按商城消费计算。`,
    '解除关联', { type: 'warning', confirmButtonText: '解除', cancelButtonText: '再想想' },
  ).then(() => true).catch(() => false)
  if (!ok) return
  try {
    await customersApi.link(row.id, '')
    ElMessage.success('已解除关联')
    load()
    admin.changed()
  } catch {
    /* 已提示 */
  }
}
async function remove(row) {
  const tip = row.userId ? `删除后，关联买家 ${row.user?.nickname || row.userId} 的保底等级随之取消。` : '删除后可以重新新增。'
  const ok = await ElMessageBox.confirm(`从名册删除「${row.kookName}」？${tip}`, '删除顾客', {
    type: 'warning', confirmButtonText: '删除', cancelButtonText: '再想想',
  }).then(() => true).catch(() => false)
  if (!ok) return
  try {
    await customersApi.remove(row.id)
    ElMessage.success('已删除')
    load()
    admin.changed()
  } catch {
    /* 已提示 */
  }
}
function onMore(cmd, row) {
  if (cmd === 'edit') edit(row)
  else if (cmd === 'unlink') unlink(row)
  else if (cmd === 'delete') remove(row)
}
</script>

<template>
  <div class="panel">
    <div class="summary">
      <div class="chip"><span class="muted">名册人数</span><b class="num">{{ summary.total }}</b></div>
      <div class="chip"><span class="muted">VIP 顾客</span><b class="num">{{ summary.vip }}</b></div>
      <div class="chip"><span class="muted">已关联买家</span><b class="num">{{ summary.linked }}</b></div>
      <p class="tip">顾客本人在商城注册后，点「关联买家」把名册和账号对上。关联后，该买家的商城 VIP 不低于名册等级；未关联的名册不影响任何买家。</p>
    </div>

    <div class="toolbar">
      <el-input v-model="q.keyword" placeholder="KOOK 昵称 / 标签 / 备注 / 买家" clearable :prefix-icon="Search" style="width: 220px" @keyup.enter="search" @clear="search" />
      <el-select v-model="q.kind" placeholder="类型" clearable style="width: 120px" @change="search">
        <el-option label="VIP 顾客" value="vip" />
        <el-option label="普通顾客" value="regular" />
      </el-select>
      <el-select v-model="q.level" placeholder="等级" clearable style="width: 120px" @change="search">
        <el-option v-for="l in LEVELS" :key="l.level" :label="l.name" :value="l.level" />
      </el-select>
      <el-select v-model="q.linked" placeholder="关联状态" clearable style="width: 120px" @change="search">
        <el-option label="已关联买家" value="yes" />
        <el-option label="未关联" value="no" />
      </el-select>
      <el-button type="primary" plain @click="search">查询</el-button>
      <el-button @click="reset">重置</el-button>
      <span class="spacer" />
      <el-button type="primary" :icon="Plus" @click="edit(null)">新增顾客</el-button>
    </div>

    <el-table v-loading="loading" :data="rows" row-key="id" empty-text="名册里还没有顾客">
      <el-table-column label="KOOK 昵称" min-width="200">
        <template #default="{ row }">
          <div class="name">
            {{ row.kookName }}
            <span v-if="row.kookId" class="pill good kook" :title="'KOOK 用户 ID ' + row.kookId">已对上 KOOK</span>
          </div>
          <div v-if="row.source" class="muted small">{{ row.source }}</div>
        </template>
      </el-table-column>
      <el-table-column label="KOOK 标签" min-width="140">
        <template #default="{ row }"><span class="muted">{{ row.kookTag || '—' }}</span></template>
      </el-table-column>
      <el-table-column label="等级" width="100">
        <template #default="{ row }">
          <VipTag v-if="row.vipFloor" :level="row.vipFloor" />
          <span v-else class="pill">普通</span>
        </template>
      </el-table-column>
      <el-table-column label="关联买家" min-width="170">
        <template #default="{ row }">
          <button v-if="row.user" type="button" class="buyer" title="查看买家详情" @click="admin.openUser(row.user.id)">
            {{ row.user.nickname }} <span class="muted small">ID {{ row.user.id }}</span>
          </button>
          <span v-else class="muted small">未关联</span>
        </template>
      </el-table-column>
      <el-table-column label="备注" min-width="160">
        <template #default="{ row }"><span class="ellipsis small" :title="row.note">{{ row.note || '—' }}</span></template>
      </el-table-column>
      <el-table-column label="更新" width="140">
        <template #default="{ row }"><span class="muted small">{{ dateTime(row.updatedAt) }}</span></template>
      </el-table-column>
      <el-table-column label="操作" width="176" align="right" fixed="right">
        <template #default="{ row }">
          <div class="actions">
            <el-button v-if="!row.userId" size="small" :icon="Link" @click="openLink(row)">关联买家</el-button>
            <el-dropdown trigger="click" @command="(cmd) => onMore(cmd, row)">
              <el-button size="small" text>更多<el-icon class="el-icon--right"><ArrowDown /></el-icon></el-button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item command="edit">编辑</el-dropdown-item>
                  <el-dropdown-item v-if="row.userId" command="unlink">解除关联</el-dropdown-item>
                  <el-dropdown-item command="delete" divided class="danger-item">删除</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </div>
        </template>
      </el-table-column>
    </el-table>

    <div class="pager">
      <el-pagination
        v-model:current-page="q.page"
        v-model:page-size="q.size"
        :total="total"
        :page-sizes="[20, 50, 100]"
        layout="total, sizes, prev, pager, next"
        background
        @current-change="load"
        @size-change="search"
      />
    </div>

    <el-dialog v-model="form.open" :title="form.id ? '编辑顾客' : '新增顾客'" width="min(480px, 94vw)" append-to-body>
      <el-form label-width="86px" @submit.prevent="save">
        <el-form-item label="KOOK 昵称" required>
          <el-input v-model="form.kookName" maxlength="32" placeholder="和 KOOK 里显示的一致" />
        </el-form-item>
        <el-form-item label="KOOK ID">
          <el-input v-model="form.kookId" maxlength="20" placeholder="选填，1～20 位数字（用于消费升 VIP 自动授衔与发贺卡）" />
        </el-form-item>
        <el-form-item label="KOOK 标签">
          <el-input v-model="form.kookTag" maxlength="40" placeholder="选填，如 𝒗3 ⋆ 玩小帅" />
        </el-form-item>
        <el-form-item label="等级">
          <el-select v-model="form.vipFloor" style="width: 160px">
            <el-option v-for="l in LEVELS" :key="l.level" :label="l.name" :value="l.level" />
          </el-select>
          <div class="muted small hint">关联买家后作为商城 VIP 的保底。</div>
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="form.note" type="textarea" :rows="2" maxlength="200" show-word-limit />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="form.open = false">取消</el-button>
        <el-button type="primary" :loading="form.saving" @click="save">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="link.open" title="关联买家" width="min(480px, 94vw)" append-to-body>
      <template v-if="link.row">
        <p class="link-tip">
          把「<b>{{ link.row.kookName }}</b>」关联到商城买家账号。关联后该买家的 VIP 不低于
          {{ link.row.vipFloor ? VIP_NAMES[link.row.vipFloor] : '普通' }}。
        </p>
        <el-select
          v-model="link.userId"
          filterable
          remote
          :remote-method="findBuyers"
          :loading="link.searching"
          placeholder="输入买家昵称或 ID 搜索"
          style="width: 100%"
        >
          <el-option v-for="u in link.options" :key="u.id" :label="`${u.nickname}（ID ${u.id}）`" :value="u.id">
            <span>{{ u.nickname }}</span>
            <span class="muted small opt">ID {{ u.id }} · {{ VIP_NAMES[u.vipLevel] }}</span>
          </el-option>
        </el-select>
      </template>
      <template #footer>
        <el-button @click="link.open = false">取消</el-button>
        <el-button type="primary" :disabled="!link.userId" :loading="link.saving" @click="saveLink">关联</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.summary {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  margin-bottom: 16px;
}
.chip {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 110px;
  padding: 8px 14px;
  font-size: 12px;
  background: var(--fill);
  border-radius: 8px;
}
.chip b {
  font-size: 20px;
  font-weight: 650;
}
.tip {
  flex: 1;
  min-width: 260px;
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-3);
}
.name {
  font-weight: 600;
  overflow-wrap: anywhere;
}
.kook {
  margin-left: 4px;
  font-weight: 500;
}
.small {
  font-size: 12px;
}
.buyer {
  padding: 0;
  font: inherit;
  color: var(--accent);
  text-align: left;
  cursor: pointer;
  background: none;
  border: 0;
}
.actions {
  display: flex;
  gap: 6px;
  align-items: center;
  justify-content: flex-end;
}
.actions .el-button {
  margin: 0;
}
.hint {
  width: 100%;
  margin-top: 4px;
}
.link-tip {
  margin: 0 0 12px;
  line-height: 1.6;
}
.opt {
  float: right;
  margin-left: 12px;
}
</style>
