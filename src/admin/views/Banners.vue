<script setup>
import { onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Bottom, Plus, Top, WarningFilled } from '@element-plus/icons-vue'
import EmptyState from '../components/EmptyState.vue'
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
    <div v-loading="loading" class="banner-grid">
      <article v-for="(row, $index) in rows" :key="row.id" class="banner-card" :class="{ hidden: !row.visible }">
        <div class="pic">
          <img class="thumb" :src="row.image.url" alt="" />
          <span class="order">第 {{ $index + 1 }} 张</span>
          <span v-if="!row.visible" class="pill hidden-tag">已隐藏</span>
        </div>
        <div class="info">
          <div class="title ellipsis" :title="row.title">{{ row.title }}</div>
          <div class="link muted ellipsis" :title="row.linkText">点击跳转：{{ row.linkText }}</div>
          <div v-if="row.linkWarn" class="warn">
            <el-icon><WarningFilled /></el-icon>{{ row.linkWarn }}，买家点进去看不到
          </div>
        </div>
        <div class="foot">
          <label class="show"><el-switch :model-value="row.visible" size="small" @change="toggle(row, $event)" />显示</label>
          <span class="spacer" />
          <el-button link :icon="Top" :disabled="$index === 0" title="上移" @click="move(row, -1)">上移</el-button>
          <el-button link :icon="Bottom" :disabled="$index === rows.length - 1" title="下移" @click="move(row, 1)">下移</el-button>
          <el-button link type="primary" @click="open(row)">编辑</el-button>
          <el-button link type="danger" @click="remove(row)">删除</el-button>
        </div>
      </article>
      <EmptyState v-if="!loading && !rows.length" class="grid-empty" text="还没有 Banner，点击「新增 Banner」添加" />
    </div>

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
.banner-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 16px;
  min-height: 120px;
}
.grid-empty {
  grid-column: 1 / -1;
}
.banner-card {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
  transition: box-shadow 0.15s;
}
.banner-card:hover {
  box-shadow: var(--shadow-hover);
}
.pic {
  position: relative;
  background: var(--fill);
}
.thumb {
  display: block;
  width: 100%;
  aspect-ratio: 750 / 320;
  object-fit: cover;
}
.banner-card.hidden .thumb {
  opacity: 0.45;
  filter: grayscale(0.6);
}
.order {
  position: absolute;
  top: 8px;
  left: 8px;
  padding: 1px 8px;
  font-size: 12px;
  font-weight: 600;
  color: #fff;
  background: rgba(15, 23, 42, 0.6);
  border-radius: 999px;
}
.hidden-tag {
  position: absolute;
  top: 8px;
  right: 8px;
}
.info {
  flex: 1;
  min-width: 0;
  padding: 12px 14px 4px;
}
.title {
  font-weight: 650;
}
.link {
  margin-top: 2px;
  font-size: 12px;
}
.foot {
  display: flex;
  gap: 4px;
  align-items: center;
  padding: 8px 14px 10px;
}
.foot .el-button {
  margin-left: 6px;
}
.show {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  font-size: 13px;
  color: var(--text-2);
  cursor: pointer;
}
.spacer {
  flex: 1;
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
