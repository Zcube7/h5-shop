<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Delete, Plus } from '@element-plus/icons-vue'
import ImagePicker from '../../components/ImagePicker.vue'
import MoneyInput from '../../components/MoneyInput.vue'
import { FORM_VISIBLE_TEXT, SERVICE_UNITS } from '@/constants/order'
import { categoriesApi, goodsApi, settingsApi } from '../../api'

const route = useRoute()
const router = useRouter()

const id = computed(() => route.params.id || '')
const loading = ref(false)
const saving = ref(false)
const formRef = ref(null)
const categories = ref([])
const cardStats = ref(null) // 编辑卡密商品时的库存情况

const MODES = [
  { value: 'card', label: '卡密', desc: '后台导入，一条只卖一次，付款后自动发给买家' },
  { value: 'fixed', label: '固定内容', desc: '所有买家拿到同一份内容（比如网盘链接 + 提取码），不限库存' },
  { value: 'manual', label: '人工发货', desc: '付款后订单进入「待发货」，由你在订单里填写交付内容' },
  { value: 'service', label: '陪玩服务', desc: '付款后客服派单给打手，打手服务完报单，客服确认后完成' },
]
const DEFAULT_FORM = [
  { label: '游戏区服', required: true, visible: 'booster' },
  { label: '游戏昵称', required: true, visible: 'booster' },
  { label: 'QQ / 微信', required: true, visible: 'staff' },
]
const orderTypes = ref([])
settingsApi
  .get()
  .then((st) => (orderTypes.value = st.orderTypes))
  .catch(() => {})

const form = reactive({
  title: '',
  subtitle: '',
  categoryId: '',
  tags: [],
  price: null,
  originPrice: null,
  limit: 5,
  sort: 0,
  status: 'on',
  image: null,
  images: [],
  descText: '',
  noticeText: '付款成功后，可在「我的 - 订单」里查看交付内容。\n如有问题请联系客服。',
  deliver: { mode: 'card', fields: ['兑换码'], content: [{ label: '下载链接', value: '' }, { label: '提取码', value: '' }], tip: '', unit: '小时', min: 1, orderType: 't1', form: [] },
})

const rules = {
  title: [{ required: true, message: '请填写商品标题', trigger: 'blur' }],
  categoryId: [{ required: true, message: '请选择分类', trigger: 'change' }],
  price: [
    {
      validator: (r, v, cb) => (v === null || v <= 0 ? cb(new Error('请填写售价，最多两位小数')) : cb()),
      trigger: 'blur',
    },
  ],
  originPrice: [
    {
      validator: (r, v, cb) => (!v || (form.price && v > form.price) ? cb() : cb(new Error('划线价要高于售价；不需要可以留空'))),
      trigger: 'blur',
    },
  ],
  image: [{ validator: (r, v, cb) => (v ? cb() : cb(new Error('请上传封面图，或生成占位图'))), trigger: 'change' }],
}

const categoryName = computed(() => categories.value.find((c) => c.id === form.categoryId)?.name || '')

onMounted(async () => {
  loading.value = true
  try {
    categories.value = await categoriesApi.list()
    if (id.value) fill(await goodsApi.detail(id.value))
    else if (route.query.categoryId) form.categoryId = String(route.query.categoryId)
  } catch {
    if (id.value) router.replace('/goods')
  } finally {
    loading.value = false
  }
})

function fill(g) {
  Object.assign(form, {
    title: g.title,
    subtitle: g.subtitle,
    categoryId: g.categoryId,
    tags: [...g.tags],
    price: g.price,
    originPrice: g.originPrice || null,
    limit: g.limit,
    sort: g.sort,
    status: g.status,
    image: g.image,
    images: g.images.slice(),
    descText: g.description.join('\n'),
    noticeText: g.notice.join('\n'),
    deliver: {
      mode: g.deliver.mode,
      fields: [...g.deliver.fields],
      content: g.deliver.content.length ? g.deliver.content.map((f) => ({ ...f })) : [{ label: '下载链接', value: '' }],
      tip: g.deliver.tip,
      unit: g.deliver.unit || '小时',
      min: g.deliver.min || 1,
      orderType: g.deliver.orderType || 't1',
      form: (g.deliver.form || []).map((f) => ({ ...f })),
    },
  })
  cardStats.value = g.cardStats
}

// 换交付方式时给个合适的默认字段
function onModeChange(mode) {
  const d = form.deliver
  if (mode === 'card' && !d.fields.length) d.fields = ['兑换码']
  if (mode === 'fixed' && !d.content.length) d.content = [{ label: '下载链接', value: '' }]
  if (mode === 'fixed' && form.limit > 1) form.limit = 1 // 人人拿同一份，买多件没有意义
  if (mode === 'service' && !d.form.length) d.form = DEFAULT_FORM.map((f) => ({ ...f }))
}

const addImage = () => form.images.push(null)
const addContent = () => form.deliver.content.push({ label: '', value: '' })

// 占位图只存参数（色相、文字、宽高），不存生成的图片地址，省存储空间
const slim = (img) => (img?.ph ? { ph: img.ph, w: img.w, h: img.h } : img)
const lines = (text) =>
  String(text)
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)

function payload() {
  const d = form.deliver
  return {
    id: id.value || undefined,
    title: form.title,
    subtitle: form.subtitle,
    categoryId: form.categoryId,
    tags: form.tags,
    price: form.price,
    originPrice: form.originPrice || 0,
    limit: form.limit,
    sort: form.sort,
    status: form.status,
    image: slim(form.image),
    images: form.images.filter(Boolean).map(slim),
    description: lines(form.descText),
    notice: lines(form.noticeText),
    deliver:
      d.mode === 'service'
        ? { mode: 'service', unit: d.unit, min: d.min, orderType: d.orderType, form: d.form, fields: [], content: [], tip: d.tip }
        : {
            mode: d.mode,
            fields: d.mode === 'fixed' ? [] : d.fields,
            content: d.mode === 'fixed' ? d.content : [],
            tip: d.mode === 'manual' ? d.tip : '',
            ...(d.mode === 'manual' && d.form.length ? { form: d.form } : {}),
          },
  }
}

async function save() {
  if (!(await formRef.value.validate().catch(() => false))) {
    ElMessage.warning('有几项没填好，请看标红的地方')
    return
  }
  saving.value = true
  try {
    const g = await goodsApi.save(payload())
    ElMessage.success('已保存')
    if (!id.value) {
      await router.replace(`/goods/${g.id}/edit`)
      fill(g)
      if (g.deliver.mode === 'card') {
        await ElMessageBox.confirm('卡密商品要先导入卡密才能卖。现在去导入吗？', '导入卡密', {
          confirmButtonText: '去导入',
          cancelButtonText: '稍后',
        })
          .then(() => router.push(`/goods/${g.id}/cards`))
          .catch(() => {})
      }
    } else fill(g)
  } catch {
    /* 已提示 */
  } finally {
    saving.value = false
  }
}

const viewInShop = () => window.open(`./index.html#/goods/${id.value}`, '_blank')
</script>

<template>
  <div v-loading="loading" class="edit">
    <el-form ref="formRef" :model="form" :rules="rules" label-width="96px">
      <div class="panel">
        <h3 class="panel-title">基本信息</h3>
        <el-form-item label="标题" prop="title">
          <el-input v-model="form.title" maxlength="30" show-word-limit placeholder="比如：视频会员 · 年卡" style="max-width: 520px" />
        </el-form-item>
        <el-form-item label="副标题">
          <el-input v-model="form.subtitle" maxlength="20" show-word-limit placeholder="选填，显示在商品卡片上" style="max-width: 520px" />
        </el-form-item>
        <el-form-item label="分类" prop="categoryId">
          <el-select v-model="form.categoryId" placeholder="选择分类" style="width: 220px">
            <el-option v-for="c in categories" :key="c.id" :label="c.visible ? c.name : `${c.name}（已隐藏）`" :value="c.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="标签">
          <el-input-tag v-model="form.tags" :max="3" placeholder="输入后回车，最多 3 个" clearable style="max-width: 420px" />
        </el-form-item>
      </div>

      <div class="panel">
        <h3 class="panel-title">价格与规则</h3>
        <el-form-item label="售价" prop="price">
          <MoneyInput v-model="form.price" style="width: 180px" />
        </el-form-item>
        <el-form-item label="划线价" prop="originPrice">
          <MoneyInput v-model="form.originPrice" placeholder="选填" style="width: 180px" />
          <span class="hint">显示成被划掉的原价，要比售价高</span>
        </el-form-item>
        <el-form-item label="每单限购">
          <el-input-number v-model="form.limit" :min="1" :max="99" />
          <span class="hint">件</span>
        </el-form-item>
        <el-form-item label="排序值">
          <el-input-number v-model="form.sort" :min="-99999" :max="99999" />
          <span class="hint">越大越靠前，首页和分类页都按它排</span>
        </el-form-item>
      </div>

      <div class="panel">
        <h3 class="panel-title">图片</h3>
        <el-form-item label="封面图" prop="image">
          <ImagePicker v-model="form.image" :title="form.title" :sub="categoryName" :size="[600, 800]" :width="150" />
          <span class="hint top">上传会自动压缩到 750 像素宽以内；首页瀑布流按图片原比例显示</span>
        </el-form-item>
        <el-form-item label="详情图">
          <div class="images">
            <ImagePicker
              v-for="(img, i) in form.images"
              :key="i"
              v-model="form.images[i]"
              :title="form.title"
              :sub="`详情 ${i + 1}`"
              :size="[600, 600]"
              :width="110"
              removable
              @remove="form.images.splice(i, 1)"
            />
            <el-button v-if="form.images.length < 6" class="add" :icon="Plus" @click="addImage">添加</el-button>
          </div>
        </el-form-item>
      </div>

      <div class="panel">
        <h3 class="panel-title">交付方式</h3>
        <el-form-item label="方式">
          <el-radio-group v-model="form.deliver.mode" class="modes" @change="onModeChange">
            <el-radio v-for="m in MODES" :key="m.value" :value="m.value" border>
              <b>{{ m.label }}</b>
              <span class="mode-desc">{{ m.desc }}</span>
            </el-radio>
          </el-radio-group>
        </el-form-item>

        <template v-if="form.deliver.mode === 'card'">
          <el-form-item label="卡密字段">
            <el-input-tag v-model="form.deliver.fields" :max="3" placeholder="输入后回车" style="max-width: 420px" />
            <div class="hint block">
              一条卡密有几个字段：单个「兑换码」，或「账号、密码」。导入时多个字段用 ---- 或 Tab 分隔。
              <template v-if="cardStats">
                现有可售 {{ cardStats.unused }} 条、锁定中 {{ cardStats.locked }} 条
                <el-button v-if="id" link type="primary" @click="router.push(`/goods/${id}/cards`)">管理卡密</el-button>
              </template>
            </div>
          </el-form-item>
        </template>

        <template v-else-if="form.deliver.mode === 'fixed'">
          <el-form-item label="交付内容">
            <div class="content-rows">
              <div v-for="(f, i) in form.deliver.content" :key="i" class="content-row">
                <el-input v-model="f.label" placeholder="名称，如：下载链接" maxlength="8" style="width: 160px" />
                <el-input v-model="f.value" placeholder="内容" maxlength="500" />
                <el-button :icon="Delete" link type="danger" :disabled="form.deliver.content.length === 1" @click="form.deliver.content.splice(i, 1)" />
              </div>
              <el-button v-if="form.deliver.content.length < 5" :icon="Plus" link type="primary" @click="addContent">添加一项</el-button>
            </div>
          </el-form-item>
        </template>

        <template v-else-if="form.deliver.mode === 'service'">
          <el-form-item label="计价单位">
            <el-radio-group v-model="form.deliver.unit">
              <el-radio-button v-for="u in SERVICE_UNITS" :key="u" :value="u">{{ u }}</el-radio-button>
            </el-radio-group>
            <span class="hint">售价按每{{ form.deliver.unit }}计，买家下单时选{{ form.deliver.unit === '小时' ? '时长' : '数量' }}</span>
          </el-form-item>
          <el-form-item label="起购数量">
            <el-input-number v-model="form.deliver.min" :min="1" :max="99" />
            <span class="hint">每单最多买多少，看上面的「每单限购」</span>
          </el-form-item>
          <el-form-item label="订单类型">
            <el-select v-model="form.deliver.orderType" style="width: 220px">
              <el-option v-for="t in orderTypes" :key="t.id" :label="`${t.name} · 打手分成 ${t.ratio}%`" :value="t.id" />
            </el-select>
            <span class="hint">下单时类型和比例存进订单，管理员之后还能单独改某一单</span>
          </el-form-item>
          <el-form-item label="服务说明">
            <el-input v-model="form.deliver.tip" maxlength="30" show-word-limit placeholder="比如：派单后一般 10 分钟内开黑" style="max-width: 420px" />
          </el-form-item>
          <el-form-item label="下单信息">
            <div>
              <el-tag v-for="f in form.deliver.form" :key="f.label" class="form-tag" effect="plain" :type="f.visible === 'booster' ? 'success' : f.visible === 'serving' ? 'warning' : 'info'">
                {{ f.label }}{{ f.required ? '' : '（选填）' }} · {{ FORM_VISIBLE_TEXT[f.visible] }}
              </el-tag>
              <div class="hint block">买家下单时填写。演示版只能看，编辑字段和可见范围下一轮再做。</div>
            </div>
          </el-form-item>
        </template>

        <template v-else>
          <el-form-item label="发货说明">
            <el-input v-model="form.deliver.tip" maxlength="30" show-word-limit placeholder="比如：付款后 2 小时内人工发货" style="max-width: 420px" />
          </el-form-item>
          <el-form-item label="交付字段">
            <el-input-tag v-model="form.deliver.fields" :max="3" placeholder="选填，发货时预先列出这几项" style="max-width: 420px" />
          </el-form-item>
        </template>
      </div>

      <div class="panel">
        <h3 class="panel-title">详情</h3>
        <el-form-item label="商品说明">
          <el-input v-model="form.descText" type="textarea" :rows="4" placeholder="一行一段" style="max-width: 720px" />
        </el-form-item>
        <el-form-item label="购买须知">
          <el-input v-model="form.noticeText" type="textarea" :rows="3" placeholder="一行一条" style="max-width: 720px" />
        </el-form-item>
      </div>
    </el-form>

    <div class="bar">
      <el-switch v-model="form.status" active-value="on" inactive-value="off" active-text="上架" inactive-text="下架" />
      <span class="spacer" />
      <el-button v-if="id" @click="viewInShop">在商城查看</el-button>
      <el-button @click="router.push('/goods')">返回列表</el-button>
      <el-button type="primary" :loading="saving" @click="save">保存</el-button>
    </div>
  </div>
</template>

<style scoped>
.edit {
  padding-bottom: 72px;
}
.hint {
  margin-left: 10px;
  font-size: 12px;
  color: var(--text-3);
}
.hint.top {
  align-self: flex-start;
}
.form-tag {
  margin: 0 6px 6px 0;
}
.hint.block {
  display: block;
  width: 100%;
  margin: 6px 0 0;
  line-height: 1.6;
}
.images {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  align-items: flex-start;
}
.add {
  width: 110px;
  height: 110px;
  border-style: dashed;
}
.modes {
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: stretch;
}
.modes .el-radio {
  height: auto;
  margin-right: 0;
  padding: 8px 14px;
}
.mode-desc {
  margin-left: 10px;
  font-size: 12px;
  color: var(--text-3);
}
.content-rows {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  max-width: 640px;
}
.content-row {
  display: flex;
  gap: 8px;
  align-items: center;
}
.bar {
  position: fixed;
  right: 0;
  bottom: 0;
  left: var(--admin-aside-w);
  z-index: 20;
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 12px 24px;
  background: #fff;
  border-top: 1px solid #e5e6eb;
  box-shadow: 0 -4px 12px rgba(0, 0, 0, 0.04);
}
.bar .spacer {
  flex: 1;
}
</style>
