<script setup>
import { onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { categoriesApi } from '../api'

const router = useRouter()
const rows = ref([])
const loading = ref(false)
const saving = reactive(new Set())

async function load() {
  loading.value = true
  try {
    rows.value = await categoriesApi.list()
  } finally {
    loading.value = false
  }
}
onMounted(load)

// 分类按固定顺序返回。同一板块只显示一次名称，未细分的板块横跨两列。
function mergeSection({ row, rowIndex, columnIndex }) {
  if (columnIndex > 1) return
  if (row.label === row.sectionName) return columnIndex === 0 ? [1, 2] : [0, 0]
  if (columnIndex === 0) {
    if (rows.value[rowIndex - 1]?.sectionId === row.sectionId) return [0, 0]
    return [rows.value.filter((c) => c.sectionId === row.sectionId).length, 1]
  }
}

async function toggle(row, visible) {
  saving.add(row.id)
  try {
    await categoriesApi.save({ id: row.id, name: row.name, visible })
    row.visible = visible
    ElMessage.success(`已${visible ? '显示' : '隐藏'}「${row.name}」`)
  } catch {
    /* 请求失败时保留原状态，接口层已提示 */
  } finally {
    saving.delete(row.id)
  }
}
</script>

<template>
  <div class="panel">
    <h3 class="panel-title">三角洲行动</h3>
    <div class="toolbar muted">隐藏玩法后，商城将同时隐藏对应的商品和轮播图。买家仍可查看已有订单。</div>
    <el-table v-loading="loading" :data="rows" row-key="id" :span-method="mergeSection" border>
      <el-table-column label="板块" prop="sectionName" min-width="140" />
      <el-table-column label="玩法" prop="label" min-width="160" />
      <el-table-column label="商品数" width="160">
        <template #default="{ row }">
          <el-button link type="primary" @click="router.push({ path: '/goods', query: { categoryId: row.id } })">{{ row.goodsCount }}</el-button>
          <span class="muted">（已上架 {{ row.onSaleCount }}）</span>
        </template>
      </el-table-column>
      <el-table-column label="商城显示" width="120" align="center">
        <template #default="{ row }">
          <el-switch
            :model-value="row.visible"
            :loading="saving.has(row.id)"
            :aria-label="`在商城显示${row.name}`"
            inline-prompt
            active-text="显示"
            inactive-text="隐藏"
            :width="56"
            @change="toggle(row, $event)"
          />
        </template>
      </el-table-column>
    </el-table>
  </div>
</template>
