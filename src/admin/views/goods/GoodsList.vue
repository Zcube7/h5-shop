<script setup>
import { REAL_BACKEND } from '@/config'
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ArrowDown, Plus, Search } from '@element-plus/icons-vue'
import { DELIVER_MODE_TEXT } from '@/constants/order'
import { goodsApi } from '../../api'
import { useAdminStore } from '../../stores/admin'
import { useAuthStore } from '../../stores/auth'
import { int, yuan } from '../../utils/fmt'

const route = useRoute()
const router = useRouter()
const admin = useAdminStore()
const auth = useAuthStore()
const isAdmin = computed(() => auth.role === 'admin')
const saving = reactive(new Set())

// 筛选条件放在模块里：去编辑页再回来，筛选和页码还在
const saved = { keyword: '', categoryId: '', status: '', mode: '', orderBy: '', order: '', page: 1, size: 20 }
const q = reactive(saved)

const rows = ref([])
const total = ref(0)
const loading = ref(false)
const categories = ref([])
const selected = ref([])

async function load() {
  loading.value = true
  try {
    const res = await goodsApi.list({ ...q, mode: REAL_BACKEND ? 'service' : q.mode })
    rows.value = res.list
    total.value = res.total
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

onMounted(async () => {
  // 从别的页面带筛选条件跳过来（分类页的商品数、概览的库存告急）
  const keys = ['categoryId', 'status', 'mode', 'orderBy', 'order']
  if (keys.some((k) => route.query[k])) {
    q.keyword = ''
    for (const k of keys) q[k] = String(route.query[k] || '')
    q.page = 1
    router.replace({ query: {} })
  }
  categories.value = await goodsApi.config().then((r) => r.categories).catch(() => [])
  load()
})

function onSort({ prop, order }) {
  q.orderBy = order ? prop : ''
  q.order = order === 'ascending' ? 'asc' : order === 'descending' ? 'desc' : ''
  search()
}

async function toggle(row, on) {
  saving.add(row.id)
  try {
    await goodsApi.setStatus([row.id], on ? 'on' : 'off')
    row.status = on ? 'on' : 'off'
    ElMessage.success(on ? '已上架' : '已下架')
  } catch {
    /* 已提示 */
  } finally {
    saving.delete(row.id)
  }
}

async function changeSort(row, value) {
  if (row.sort === value) return
  saving.add(row.id)
  try {
    const { sort } = await goodsApi.setSort(row.id, value)
    row.sort = sort
    ElMessage.success('排序已保存')
    if (!q.orderBy || q.orderBy === 'sort') await load()
  } catch {
    await load()
  } finally {
    saving.delete(row.id)
  }
}

async function batchStatus(status) {
  const ids = selected.value.map((r) => r.id)
  const { count } = await goodsApi.setStatus(ids, status)
  ElMessage.success(`${status === 'on' ? '上架' : '下架'}了 ${count} 件`)
  load()
}

async function remove(list) {
  const ids = list.map((r) => r.id)
  try {
    await ElMessageBox.confirm(
      `删除后商城不再显示${ids.length > 1 ? `这 ${ids.length} 件商品` : '这件商品'}，已有订单不受影响。确定删除吗？`,
      '删除商品',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  const { count } = await goodsApi.remove(ids)
  ElMessage.success(`已删除 ${count} 件`)
  load()
}

const viewInShop = (id) => window.open(`./index.html#/goods/${id}`, '_blank')
// 「更多」里的操作：商城查看、删除（删除放进下拉里，也不容易误点）
function onMore(cmd, row) {
  if (cmd === 'view') viewInShop(row.id)
  else if (cmd === 'delete') remove([row])
}
const stockClass = (row) => (row.stock === null ? '' : row.stock === 0 ? 'out' : row.stock <= admin.lowStock ? 'low' : '')
</script>

<template>
  <div class="panel">
    <div class="toolbar">
      <el-input v-model="q.keyword" placeholder="商品名 / 编号" clearable :prefix-icon="Search" style="width: 200px" @keyup.enter="search" @clear="search" />
      <el-select v-model="q.categoryId" placeholder="全部玩法" clearable style="width: 210px" @change="search">
        <el-option v-for="c in categories" :key="c.id" :label="c.name" :value="c.id" />
      </el-select>
      <el-select v-model="q.status" placeholder="全部状态" clearable style="width: 120px" @change="search">
        <el-option label="在售" value="on" />
        <el-option label="已下架" value="off" />
        <el-option v-if="!REAL_BACKEND" label="售罄" value="soldout" />
      </el-select>
      <el-select v-if="!REAL_BACKEND" v-model="q.mode" placeholder="交付方式" clearable style="width: 120px" @change="search">
        <el-option v-for="(t, k) in DELIVER_MODE_TEXT" :key="k" :label="t" :value="k" />
      </el-select>
      <el-button type="primary" plain @click="search">查询</el-button>
      <span class="spacer" />
      <template v-if="selected.length">
        <span class="pill accent">已选 {{ selected.length }} 件</span>
        <el-button @click="batchStatus('on')">上架</el-button>
        <el-button @click="batchStatus('off')">下架</el-button>
        <el-button v-if="isAdmin" type="danger" plain @click="remove(selected)">删除</el-button>
      </template>
      <el-button type="primary" :icon="Plus" @click="router.push({ path: '/goods/new', query: { categoryId: q.categoryId || undefined } })">新增商品</el-button>
    </div>

    <el-table
      v-loading="loading"
      :data="rows"
      row-key="id"
      :default-sort="q.orderBy ? { prop: q.orderBy, order: q.order === 'asc' ? 'ascending' : 'descending' } : undefined"
      :row-class-name="({ row }) => (row.status === 'on' ? '' : 'is-off')"
      @selection-change="selected = $event"
      @sort-change="onSort"
    >
      <el-table-column type="selection" width="42" />
      <el-table-column label="商品" min-width="200">
        <template #default="{ row }">
          <div class="goods-cell">
            <img :src="row.image.url" alt="" />
            <div class="t">
              <div class="ellipsis">{{ row.title }}</div>
              <div class="muted">{{ row.id }}<template v-if="row.subtitle"> · {{ row.subtitle }}</template></div>
            </div>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="玩法分类" prop="categoryName" width="174" />
      <el-table-column label="售价" prop="price" width="122" sortable="custom">
        <template #default="{ row }">
          <template v-if="row.optionCount">
            <div class="money price-v">{{ yuan(row.minPrice) }} <small>起</small></div>
            <div class="muted small">{{ row.optionCount }} 档价位</div>
          </template>
          <span v-else-if="row.price == null" class="muted">价格见图</span>
          <template v-else>
            <div class="money price-v">{{ yuan(row.price) }}</div>
            <div v-if="row.originPrice" class="muted money strike">{{ yuan(row.originPrice) }}</div>
          </template>
        </template>
      </el-table-column>
      <el-table-column v-if="!REAL_BACKEND" label="库存" prop="stock" width="80" sortable="custom">
        <template #default="{ row }">
          <span v-if="row.stock === null" class="muted">不限</span>
          <span v-else :class="['stock', stockClass(row), { pill: stockClass(row) }, stockClass(row) === 'out' ? 'bad' : stockClass(row) === 'low' ? 'warn' : '']">{{ row.stock === 0 ? '售罄' : int(row.stock) }}</span>
          <div v-if="row.locked" class="muted small">锁定 {{ row.locked }}</div>
        </template>
      </el-table-column>
      <el-table-column label="销量" prop="sales" width="80" sortable="custom">
        <template #default="{ row }"><span class="num">{{ int(row.sales) }}</span></template>
      </el-table-column>
      <el-table-column label="排序" prop="sort" width="124" sortable="custom">
        <template #default="{ row }">
          <el-input-number
            :model-value="row.sort"
            :aria-label="`${row.title}排序，数字越大越靠前`"
            title="数字越大越靠前，修改后自动保存"
            :min="-99999"
            :max="99999"
            size="small"
            controls-position="right"
            style="width: 98px"
            :disabled="saving.has(row.id)"
            @change="changeSort(row, $event)"
          />
        </template>
      </el-table-column>
      <el-table-column v-if="!REAL_BACKEND" label="交付" width="90">
        <template #default="{ row }">
          <span class="pill" :class="row.deliverMode === 'manual' ? 'warn' : row.deliverMode === 'fixed' ? 'good' : 'accent'">{{ DELIVER_MODE_TEXT[row.deliverMode] }}</span>
        </template>
      </el-table-column>
      <el-table-column label="上架" width="64" fixed="right">
        <template #default="{ row }">
          <el-switch :model-value="row.status === 'on'" :disabled="saving.has(row.id)" :aria-label="`上架${row.title}`" @change="toggle(row, $event)" />
        </template>
      </el-table-column>
      <el-table-column label="操作" :width="isAdmin ? 160 : 112" fixed="right">
        <template #default="{ row }">
          <div class="ops">
            <el-button link type="primary" @click="router.push(`/goods/${row.id}/edit`)">编辑</el-button>
            <el-button v-if="!REAL_BACKEND && isAdmin && row.deliverMode === 'card'" link type="primary" @click="router.push(`/goods/${row.id}/cards`)">卡密</el-button>
            <el-button v-if="!isAdmin" link type="primary" @click="viewInShop(row.id)">预览</el-button>
            <el-dropdown v-else trigger="click" @command="(cmd) => onMore(cmd, row)">
              <el-button link type="primary">更多<el-icon class="el-icon--right"><ArrowDown /></el-icon></el-button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item command="view">商城查看</el-dropdown-item>
                  <el-dropdown-item command="delete" class="danger-item">删除</el-dropdown-item>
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
  </div>
</template>

<style scoped>
.goods-cell img {
  object-position: center top;
}
.strike {
  font-size: 12px;
  text-decoration: line-through;
}
.price-v {
  font-weight: 650;
  color: var(--text-1);
}
.price-v small {
  font-size: 12px;
  font-weight: normal;
  color: var(--text-3);
}
.stock {
  font-variant-numeric: tabular-nums;
}
/* 已下架的商品整行变淡，开关仍可直接操作 */
:deep(.is-off) .goods-cell,
:deep(.is-off) .price-v {
  opacity: 0.55;
}
.small {
  font-size: 12px;
}
.ops {
  display: flex;
  gap: 12px;
  align-items: center;
}
.ops .el-button + .el-button {
  margin-left: 0;
}
</style>
