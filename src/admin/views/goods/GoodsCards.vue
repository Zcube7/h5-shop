<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ArrowLeft, Download, Hide, MagicStick, Search, Upload, View } from '@element-plus/icons-vue'
import { USE_MOCK } from '@/config'
import { cardsApi } from '../../api'
import { useAdminStore } from '../../stores/admin'
import { dateTime, int } from '../../utils/fmt'
import { readText, saveText } from '../../utils/file'

const route = useRoute()
const router = useRouter()
const admin = useAdminStore()
const goodsId = computed(() => route.params.id)

const STATUS = {
  unused: { text: '可售', type: 'success' },
  locked: { text: '锁定中', type: 'warning' },
  sold: { text: '已售', type: 'info' },
  void: { text: '作废', type: 'danger' },
}

const q = reactive({ status: '', keyword: '', page: 1, size: 20 })
const goods = ref(null)
const stats = ref({ unused: 0, locked: 0, sold: 0, void: 0 })
const rows = ref([])
const total = ref(0)
const loading = ref(false)
const selected = ref([])
const reveal = ref(false) // 显示完整卡密
const revealed = ref(new Set()) // 单条点开的

async function load() {
  loading.value = true
  try {
    const res = await cardsApi.list({ goodsId: goodsId.value, ...q })
    goods.value = res.goods
    stats.value = res.stats
    rows.value = res.list
    total.value = res.total
  } catch {
    if (!goods.value) router.replace('/goods')
  } finally {
    loading.value = false
  }
}
onMounted(load)

function search() {
  q.page = 1
  load()
}

// 打码：每个字段只露头尾两个字
const mask = (v) => (v.length <= 4 ? '****' : `${v.slice(0, 2)}${'*'.repeat(Math.min(8, v.length - 4))}${v.slice(-2)}`)
const shown = (row) => reveal.value || revealed.value.has(row.id)
function toggleOne(row) {
  const s = new Set(revealed.value)
  s.has(row.id) ? s.delete(row.id) : s.add(row.id)
  revealed.value = s
}

async function batch(kind) {
  const ids = selected.value.map((r) => r.id)
  const text = kind === 'void' ? '作废后这些卡密不再出售（只对可售的生效）。' : '删除后无法恢复（已售和锁定中的不会被删）。'
  try {
    await ElMessageBox.confirm(`${text}确定${kind === 'void' ? '作废' : '删除'}选中的 ${ids.length} 条吗？`, kind === 'void' ? '作废卡密' : '删除卡密', {
      type: 'warning',
    })
  } catch {
    return
  }
  const { count } = await (kind === 'void' ? cardsApi.void(ids) : cardsApi.remove(ids))
  ElMessage.success(`${kind === 'void' ? '作废' : '删除'}了 ${count} 条`)
  load()
}

async function exportUnused() {
  const { filename, text } = await cardsApi.export(goodsId.value, 'unused')
  saveText(filename, text)
}

async function generate() {
  const { added } = await cardsApi.generate(goodsId.value, 20)
  ElMessage.success(`生成了 ${added} 条测试卡密`)
  load()
}

// ---------- 导入 ----------
const imp = reactive({ show: false, text: '', sep: 'auto', preview: null, busy: false })
const fileRef = ref(null)
const SEPS = [
  { value: 'auto', label: '自动识别' },
  { value: '----', label: '----' },
  { value: 'tab', label: 'Tab' },
  { value: 'comma', label: '逗号' },
  { value: 'space', label: '空格' },
]
const fieldsText = computed(() => goods.value?.fields.join(' ---- ') || '')

function openImport() {
  Object.assign(imp, { show: true, text: '', preview: null })
}

async function onFile(e) {
  const file = e.target.files?.[0]
  e.target.value = ''
  if (!file) return
  if (file.size > 2 * 1024 * 1024) return ElMessage.error('文件太大了（超过 2MB）')
  imp.text = await readText(file)
  imp.preview = null
}

async function doPreview() {
  if (!imp.text.trim()) return ElMessage.warning('先粘贴卡密，或选一个 txt 文件')
  imp.busy = true
  try {
    imp.preview = await cardsApi.preview(goodsId.value, imp.text, imp.sep)
  } finally {
    imp.busy = false
  }
}

async function doImport() {
  imp.busy = true
  try {
    const r = await cardsApi.import(goodsId.value, imp.text, imp.sep)
    ElMessage.success(`导入 ${r.added} 条${r.duplicateCount ? `，跳过重复 ${r.duplicateCount} 条` : ''}${r.errorCount ? `，格式错误 ${r.errorCount} 条` : ''}`)
    imp.show = false
    q.status = ''
    search()
  } catch {
    /* 已提示 */
  } finally {
    imp.busy = false
  }
}
</script>

<template>
  <div>
    <div class="panel">
      <div class="head">
        <el-button :icon="ArrowLeft" link @click="router.push('/goods')">商品列表</el-button>
        <span class="title ellipsis">{{ goods?.title }}</span>
        <el-tag v-if="goods && goods.status !== 'on'" type="info" size="small">已下架</el-tag>
        <el-button v-if="goods" link type="primary" @click="router.push(`/goods/${goodsId}/edit`)">编辑商品</el-button>
      </div>
      <div class="tiles">
        <div v-for="(m, k) in STATUS" :key="k" class="tile" :class="{ on: q.status === k }" @click="q.status = q.status === k ? '' : k; search()">
          <div class="label">{{ m.text }}</div>
          <div class="num" :class="k">{{ int(stats[k]) }}</div>
        </div>
      </div>
      <el-alert v-if="goods && stats.unused <= admin.lowStock" type="warning" :closable="false" show-icon class="alert">
        {{ stats.unused === 0 ? '卡密已经卖完，商城显示「已售罄」。' : `可售只剩 ${stats.unused} 条，快去补货。` }}
      </el-alert>
    </div>

    <div class="panel">
      <div class="toolbar">
        <el-radio-group v-model="q.status" @change="search">
          <el-radio-button value="">全部</el-radio-button>
          <el-radio-button v-for="(m, k) in STATUS" :key="k" :value="k">{{ m.text }}</el-radio-button>
        </el-radio-group>
        <el-input v-model="q.keyword" placeholder="卡密内容 / 订单号" clearable :prefix-icon="Search" style="width: 200px" @keyup.enter="search" @clear="search" />
        <span class="spacer" />
        <template v-if="selected.length">
          <span class="muted">已选 {{ selected.length }} 条</span>
          <el-button @click="batch('void')">作废</el-button>
          <el-button type="danger" plain @click="batch('delete')">删除</el-button>
        </template>
        <el-button :icon="reveal ? Hide : View" @click="reveal = !reveal">{{ reveal ? '打码' : '显示全部' }}</el-button>
        <el-button :icon="Download" @click="exportUnused">导出可售</el-button>
        <el-button v-if="USE_MOCK" :icon="MagicStick" @click="generate">生成 20 条测试卡密</el-button>
        <el-button type="primary" :icon="Upload" @click="openImport">导入卡密</el-button>
      </div>

      <el-table v-loading="loading" :data="rows" row-key="id" @selection-change="selected = $event">
        <el-table-column type="selection" width="42" :selectable="(r) => r.status === 'unused' || r.status === 'void'" />
        <el-table-column v-for="(f, i) in goods?.fields || []" :key="f" :label="f" min-width="180">
          <template #default="{ row }">
            <span class="code">
              <span class="mono">{{ shown(row) ? row.values[i] : mask(row.values[i]) }}</span>
              <!-- 单条查看的小眼睛紧跟在最后一个字段后面，不单占一列（单占一列时离卡密太远） -->
              <el-tooltip v-if="!reveal && i === goods.fields.length - 1" :content="revealed.has(row.id) ? '打码' : '查看'" placement="top">
                <el-button
                  link
                  :icon="revealed.has(row.id) ? Hide : View"
                  :aria-label="revealed.has(row.id) ? '打码' : '查看'"
                  @click="toggleOne(row)"
                />
              </el-tooltip>
            </span>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="STATUS[row.status].type" effect="plain">{{ STATUS[row.status].text }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="关联订单" min-width="170">
          <template #default="{ row }">
            <el-button v-if="row.orderId" link type="primary" class="mono" @click="admin.openOrder(row.orderId)">{{ row.orderId }}</el-button>
            <span v-else class="muted">—</span>
          </template>
        </el-table-column>
        <el-table-column label="导入时间" width="150">
          <template #default="{ row }">{{ dateTime(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column label="售出时间" width="150">
          <template #default="{ row }">{{ dateTime(row.soldAt) }}</template>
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

    <el-dialog v-model="imp.show" title="导入卡密" width="640px" :close-on-click-modal="false">
      <p class="muted desc">
        一行一条。这件商品的卡密有 {{ goods?.fields.length }} 个字段（{{ goods?.fields.join('、') }}）<template v-if="(goods?.fields.length || 0) > 1">，
        字段之间用 ---- 、Tab、逗号或空格分隔，例如：<span class="mono">{{ fieldsText }}</span></template>。
        和已有卡密重复的会自动跳过。
      </p>
      <el-input v-model="imp.text" type="textarea" :rows="9" placeholder="把卡密粘贴到这里" @input="imp.preview = null" />
      <div class="imp-ops">
        <el-button :icon="Upload" @click="fileRef.click()">选择 txt 文件</el-button>
        <template v-if="(goods?.fields.length || 0) > 1">
          <span class="muted">分隔符</span>
          <el-select v-model="imp.sep" style="width: 120px" @change="imp.preview = null">
            <el-option v-for="s in SEPS" :key="s.value" :label="s.label" :value="s.value" />
          </el-select>
        </template>
        <input ref="fileRef" type="file" accept=".txt,.csv,text/plain" hidden @change="onFile" />
      </div>

      <div v-if="imp.preview" class="preview">
        <div class="counts">
          <span>可导入 <b class="ok">{{ imp.preview.validCount }}</b> 条</span>
          <span>重复 <b>{{ imp.preview.duplicateCount }}</b> 条</span>
          <span>格式错误 <b :class="{ bad: imp.preview.errorCount }">{{ imp.preview.errorCount }}</b> 条</span>
        </div>
        <el-table v-if="imp.preview.sample.length" :data="imp.preview.sample" size="small" class="sample">
          <el-table-column v-for="(f, i) in goods.fields" :key="f" :label="`${f}（前 5 条）`">
            <template #default="{ row }"><span class="mono">{{ row[i] }}</span></template>
          </el-table-column>
        </el-table>
        <div v-if="imp.preview.errors.length" class="errors">
          <div v-for="e in imp.preview.errors.slice(0, 8)" :key="e.line">第 {{ e.line }} 行：{{ e.reason }}<span class="mono muted"> {{ e.text }}</span></div>
          <div v-if="imp.preview.errorCount > 8" class="muted">……还有 {{ imp.preview.errorCount - 8 }} 行</div>
        </div>
      </div>

      <template #footer>
        <el-button @click="imp.show = false">取消</el-button>
        <el-button :loading="imp.busy" @click="doPreview">预览</el-button>
        <el-button type="primary" :loading="imp.busy" :disabled="!imp.preview?.validCount" @click="doImport">
          确认导入{{ imp.preview?.validCount ? ` ${imp.preview.validCount} 条` : '' }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.head {
  display: flex;
  gap: 10px;
  align-items: center;
  margin-bottom: 14px;
}
.head .title {
  font-size: 16px;
  font-weight: 600;
}
.tiles {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
}
.tile {
  padding: 12px 16px;
  cursor: pointer;
  background: #f7f8fa;
  border: 1px solid transparent;
  border-radius: 8px;
}
.tile.on {
  border-color: var(--el-color-primary);
}
.tile .label {
  font-size: 13px;
  color: var(--text-2);
}
.tile .num {
  margin-top: 4px;
  font-size: 24px;
  font-weight: 600;
}
.num.unused {
  color: #00b42a;
}
.num.locked {
  color: #ff7d00;
}
.alert {
  margin-top: 12px;
}
.code {
  display: inline-flex;
  gap: 8px;
  align-items: center;
}
.desc {
  margin: 0 0 10px;
  line-height: 1.7;
}
.imp-ops {
  display: flex;
  gap: 10px;
  align-items: center;
  margin-top: 10px;
}
.preview {
  margin-top: 14px;
  padding: 12px;
  background: #f7f8fa;
  border-radius: 6px;
}
.counts {
  display: flex;
  gap: 20px;
}
.ok {
  color: #00b42a;
}
.bad {
  color: var(--price);
}
.sample {
  margin-top: 10px;
}
.errors {
  margin-top: 10px;
  font-size: 12px;
  line-height: 1.8;
  color: var(--price);
}
</style>
