<script setup>
import { onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Bottom, Plus, Top } from '@element-plus/icons-vue'
import { categoriesApi } from '../api'

const router = useRouter()
const rows = ref([])
const loading = ref(false)

async function load() {
  loading.value = true
  try {
    rows.value = await categoriesApi.list()
  } finally {
    loading.value = false
  }
}
onMounted(load)

async function move(row, dir) {
  await categoriesApi.move(row.id, dir)
  load()
}

async function toggle(row, visible) {
  await categoriesApi.save({ id: row.id, name: row.name, visible })
  row.visible = visible
  ElMessage.success(visible ? '商城里显示这个分类了' : '已隐藏，商城分类页不再显示')
}

async function remove(row) {
  if (row.goodsCount) {
    ElMessage.warning(`「${row.name}」下还有 ${row.goodsCount} 件商品，先把它们移到别的分类或删除`)
    return
  }
  try {
    await ElMessageBox.confirm(`确定删除分类「${row.name}」吗？`, '删除分类', { type: 'warning' })
  } catch {
    return
  }
  await categoriesApi.remove(row.id)
  ElMessage.success('已删除')
  load()
}

// ---------- 新增 / 改名 ----------
const dlg = reactive({ show: false, id: '', name: '', visible: true, busy: false })
const open = (row) => Object.assign(dlg, { show: true, id: row?.id || '', name: row?.name || '', visible: row ? row.visible : true })

async function submit() {
  if (!dlg.name.trim()) return ElMessage.warning('请填写分类名称')
  dlg.busy = true
  try {
    await categoriesApi.save({ id: dlg.id || undefined, name: dlg.name, visible: dlg.visible })
    ElMessage.success('已保存')
    dlg.show = false
    load()
  } finally {
    dlg.busy = false
  }
}
</script>

<template>
  <div class="panel">
    <div class="toolbar">
      <span class="muted">商城「分类」页按这里的顺序显示；隐藏的分类不显示，但商品仍会出现在首页推荐里。</span>
      <span class="spacer" />
      <el-button type="primary" :icon="Plus" @click="open()">新增分类</el-button>
    </div>
    <el-table v-loading="loading" :data="rows" row-key="id">
      <el-table-column label="顺序" width="70">
        <template #default="{ $index }">{{ $index + 1 }}</template>
      </el-table-column>
      <el-table-column label="名称" prop="name" min-width="160" />
      <el-table-column label="商品数" width="160">
        <template #default="{ row }">
          <el-button link type="primary" @click="router.push({ path: '/goods', query: { categoryId: row.id } })">{{ row.goodsCount }}</el-button>
          <span class="muted">（在售 {{ row.onSaleCount }}）</span>
        </template>
      </el-table-column>
      <el-table-column label="商城显示" width="100">
        <template #default="{ row }">
          <el-switch :model-value="row.visible" size="small" @change="toggle(row, $event)" />
        </template>
      </el-table-column>
      <el-table-column label="操作" width="240">
        <template #default="{ row, $index }">
          <el-button link :icon="Top" :disabled="$index === 0" @click="move(row, -1)">上移</el-button>
          <el-button link :icon="Bottom" :disabled="$index === rows.length - 1" @click="move(row, 1)">下移</el-button>
          <el-button link type="primary" @click="open(row)">改名</el-button>
          <el-button link type="danger" @click="remove(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="dlg.show" :title="dlg.id ? '修改分类' : '新增分类'" width="420px">
      <el-form label-width="80px" @submit.prevent="submit">
        <el-form-item label="名称">
          <el-input v-model="dlg.name" maxlength="8" show-word-limit placeholder="最多 8 个字" />
        </el-form-item>
        <el-form-item label="商城显示">
          <el-switch v-model="dlg.visible" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dlg.show = false">取消</el-button>
        <el-button type="primary" :loading="dlg.busy" @click="submit">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>
