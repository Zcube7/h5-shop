<script setup>
import { onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Bottom, Plus, Top, WarningFilled } from '@element-plus/icons-vue'
import ImagePicker from '../components/ImagePicker.vue'
import { bannersApi, categoriesApi, goodsApi } from '../api'

const rows = ref([])
const loading = ref(false)
const categories = ref([])

async function load() {
  loading.value = true
  try {
    rows.value = await bannersApi.list()
  } finally {
    loading.value = false
  }
}
onMounted(async () => {
  load()
  categories.value = await categoriesApi.list().catch(() => [])
})

async function move(row, dir) {
  await bannersApi.move(row.id, dir)
  load()
}

const slim = (img) => (img?.ph ? { ph: img.ph, w: img.w, h: img.h } : img)

async function toggle(row, visible) {
  await bannersApi.save({ id: row.id, title: row.title, image: slim(row.image), link: row.link, visible })
  row.visible = visible
  ElMessage.success(visible ? '已显示' : '已隐藏')
}

async function remove(row) {
  try {
    await ElMessageBox.confirm(`确定删除 Banner「${row.title}」吗？`, '删除 Banner', { type: 'warning' })
  } catch {
    return
  }
  await bannersApi.remove(row.id)
  ElMessage.success('已删除')
  load()
}

// ---------- 新增 / 编辑 ----------
const dlg = reactive({ show: false, id: '', title: '', image: null, type: 'none', linkId: '', visible: true, busy: false })
const goodsOptions = ref([])
const goodsLoading = ref(false)

async function searchGoods(keyword) {
  goodsLoading.value = true
  try {
    goodsOptions.value = (await goodsApi.list({ keyword, size: 20 })).list
  } finally {
    goodsLoading.value = false
  }
}

function open(row) {
  Object.assign(dlg, {
    show: true,
    id: row?.id || '',
    title: row?.title || '',
    image: row?.image || null,
    type: row?.link?.type || 'none',
    linkId: row?.link?.id || '',
    visible: row ? row.visible : true,
  })
  // 编辑时把当前跳转的商品放进下拉选项，显示得出名字
  goodsOptions.value = []
  if (dlg.type === 'goods') searchGoods(dlg.linkId)
}

async function submit() {
  if (!dlg.title.trim()) return ElMessage.warning('请填写标题')
  if (!dlg.image) return ElMessage.warning('请上传图片或生成占位图')
  if (dlg.type !== 'none' && !dlg.linkId) return ElMessage.warning(dlg.type === 'goods' ? '请选择要跳转的商品' : '请选择要跳转的分类')
  dlg.busy = true
  try {
    await bannersApi.save({
      id: dlg.id || undefined,
      title: dlg.title,
      image: slim(dlg.image),
      link: dlg.type === 'none' ? { type: 'none', id: '' } : { type: dlg.type, id: dlg.linkId },
      visible: dlg.visible,
    })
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
      <span class="muted">商城首页轮播，按这里的顺序播放；建议尺寸 750 × 320。</span>
      <span class="spacer" />
      <el-button type="primary" :icon="Plus" @click="open()">新增 Banner</el-button>
    </div>
    <el-table v-loading="loading" :data="rows" row-key="id">
      <el-table-column label="图片" width="230">
        <template #default="{ row }">
          <img class="thumb" :src="row.image.url" alt="" />
        </template>
      </el-table-column>
      <el-table-column label="标题" prop="title" min-width="140" />
      <el-table-column label="点击跳转" min-width="220">
        <template #default="{ row }">
          <div>{{ row.linkText }}</div>
          <div v-if="row.linkWarn" class="warn">
            <el-icon><WarningFilled /></el-icon>{{ row.linkWarn }}，买家点进去看不到
          </div>
        </template>
      </el-table-column>
      <el-table-column label="显示" width="80">
        <template #default="{ row }">
          <el-switch :model-value="row.visible" size="small" @change="toggle(row, $event)" />
        </template>
      </el-table-column>
      <el-table-column label="操作" width="240">
        <template #default="{ row, $index }">
          <el-button link :icon="Top" :disabled="$index === 0" @click="move(row, -1)">上移</el-button>
          <el-button link :icon="Bottom" :disabled="$index === rows.length - 1" @click="move(row, 1)">下移</el-button>
          <el-button link type="primary" @click="open(row)">编辑</el-button>
          <el-button link type="danger" @click="remove(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="dlg.show" :title="dlg.id ? '编辑 Banner' : '新增 Banner'" width="560px" :close-on-click-modal="false">
      <el-form label-width="80px">
        <el-form-item label="标题">
          <el-input v-model="dlg.title" maxlength="20" show-word-limit placeholder="也用作图片的替代文字" />
        </el-form-item>
        <el-form-item label="图片">
          <ImagePicker v-model="dlg.image" :title="dlg.title || 'Banner'" :size="[750, 320]" layout="banner" :width="375" />
        </el-form-item>
        <el-form-item label="点击跳转">
          <el-radio-group v-model="dlg.type" @change="dlg.linkId = ''">
            <el-radio value="none">不跳转</el-radio>
            <el-radio value="goods">商品</el-radio>
            <el-radio value="category">分类</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="dlg.type === 'goods'" label="商品">
          <el-select
            v-model="dlg.linkId"
            filterable
            remote
            :remote-method="searchGoods"
            :loading="goodsLoading"
            placeholder="输入商品名搜索"
            style="width: 100%"
            @focus="!goodsOptions.length && searchGoods('')"
          >
            <el-option v-for="g in goodsOptions" :key="g.id" :label="`${g.title}（${g.id}）`" :value="g.id">
              <span>{{ g.title }}</span>
              <span class="muted opt-extra">{{ g.id }}{{ g.status === 'off' ? ' · 已下架' : '' }}</span>
            </el-option>
          </el-select>
        </el-form-item>
        <el-form-item v-if="dlg.type === 'category'" label="分类">
          <el-select v-model="dlg.linkId" placeholder="选择玩法分类" style="width: 270px">
            <el-option v-for="c in categories" :key="c.id" :label="c.visible ? c.name : `${c.name}（已隐藏）`" :value="c.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="显示">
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

<style scoped>
.thumb {
  display: block;
  width: 200px;
  aspect-ratio: 750 / 320;
  object-fit: cover;
  border-radius: 6px;
}
.warn {
  display: flex;
  gap: 4px;
  align-items: center;
  margin-top: 2px;
  font-size: 12px;
  color: var(--price);
}
.opt-extra {
  float: right;
  margin-left: 12px;
  font-size: 12px;
}
</style>
