<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { Upload } from '@element-plus/icons-vue'
import BoosterAvatar from '@/components/BoosterAvatar.vue'
import { BOOSTER_RANKS } from '@/constants/staff'
import { REAL_BACKEND } from '@/config'
import { authApi, staffApi } from '../../api'
import { compressImage } from '../../utils/file'

const props = defineProps({
  record: { type: Object, required: true },
  selfEdit: Boolean,
})
const emit = defineEmits(['close', 'saved'])
const current = props.record
const opened = ref(true)
const formRef = ref(null)
const fileRef = ref(null)
const modes = ref([])
const loading = ref(false)
const uploading = ref(false)
const saving = ref(false)
const disabled = current.status === 'disabled'
const needsLogin = REAL_BACKEND && !props.selfEdit && (!current.id || current.hasLogin === false)
const busy = computed(() => saving.value || uploading.value || loading.value)

const form = reactive({
  name: current.name || '',
  phone: current.phone || '',
  gender: current.gender || '',
  rank: current.rank || '',
  bio: current.bio || '',
  avatar: current.avatar || '',
  games: [...(current.games || [])],
  online: needsLogin ? false : current.online ?? true,
})
const rules = {
  name: [{ required: true, whitespace: true, message: '请填写打手昵称', trigger: 'blur' }],
  phone: [{ pattern: /^(?:1[3-9]\d{9})?$/, message: '请填写 11 位大陆手机号，或留空', trigger: 'blur' }],
  games: [{ type: 'array', required: true, min: 1, message: '请至少选择一个擅长专区', trigger: 'change' }],
}

async function loadModes() {
  loading.value = true
  try {
    modes.value = await staffApi.games()
  } catch {
    modes.value = []
  } finally {
    loading.value = false
  }
}
onMounted(loadModes)

async function upload(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file) return
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    ElMessage.error('请上传 JPG、PNG 或 WebP 头像')
    return
  }
  uploading.value = true
  try {
    const image = await compressImage(file, { square: true, maxW: 256 })
    form.avatar = image.url
  } catch (e) {
    ElMessage.error(e.message || '头像读取失败')
  } finally {
    uploading.value = false
  }
}

async function save() {
  if (busy.value || !modes.value.length) return
  const valid = await formRef.value.validate().catch(() => false)
  if (!valid || busy.value) return
  saving.value = true
  try {
    const { phone, ...base } = form
    const data = { ...base, name: form.name.trim() }
    if (!props.selfEdit) {
      const cleanPhone = phone.trim()
      if (current.id ? cleanPhone !== (current.phone || '') : cleanPhone !== '') data.phone = cleanPhone
    }
    if (current.id) {
      // 仅提交改动的字段，保留其他人员同时更新的资料和接单状态。
      for (const key of Object.keys(data)) {
        if (key !== 'phone' && data[key] === current[key]) delete data[key]
      }
      if (JSON.stringify(data.games) === JSON.stringify(current.games)) delete data.games
      if (!props.selfEdit) data.id = current.id
    }
    const result = props.selfEdit ? await authApi.saveProfile(data) : await staffApi.saveBooster(data)
    ElMessage.success(props.selfEdit ? '个人资料已更新' : current.id ? '打手资料已更新' : '已新增打手')
    opened.value = false
    emit('saved', result)
  } catch {
    // 请求层显示错误，保留输入以便修改。
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <el-drawer
    v-model="opened"
    :title="selfEdit ? '编辑个人资料' : current.id ? '编辑打手资料' : '新增打手'"
    size="min(520px, 100%)"
    append-to-body
    :show-close="!saving"
    :close-on-click-modal="false"
    :close-on-press-escape="!saving"
    class="booster-editor"
    @closed="emit('close')"
  >
    <el-form ref="formRef" :model="form" :rules="rules" :disabled="saving" label-position="top" @submit.prevent>
      <div class="upload">
        <div v-loading="uploading" class="portrait">
          <BoosterAvatar :id="current.id" :name="form.name" :avatar="form.avatar" :kook-avatar="current.kookAvatar" />
        </div>
        <div>
          <input ref="fileRef" type="file" hidden accept="image/jpeg,image/png,image/webp" aria-label="选择头像文件" @change="upload" />
          <el-button :icon="Upload" :disabled="uploading" @click="fileRef.click()">{{ form.avatar ? '更换头像' : '上传头像' }}</el-button>
          <el-button v-if="form.avatar" link type="primary" :disabled="uploading" @click="form.avatar = ''">{{ current.kookAvatar ? '改用 KOOK 头像' : '恢复默认' }}</el-button>
          <p v-else-if="current.kookAvatar">使用 KOOK 头像，上传后优先使用新头像。</p>
          <p>支持 JPG、PNG、WebP，自动居中裁成正方形。</p>
        </div>
      </div>

      <div class="pair">
        <el-form-item label="昵称" prop="name">
          <el-input v-model="form.name" placeholder="商城显示的昵称" maxlength="20" show-word-limit />
        </el-form-item>
        <el-form-item label="等级">
          <el-select v-model="form.rank" placeholder="选择等级" clearable :value-on-clear="''">
            <el-option v-for="rank in BOOSTER_RANKS" :key="rank" :value="rank" :label="rank" />
          </el-select>
        </el-form-item>
      </div>
      <div class="pair">
        <el-form-item label="性别">
          <el-radio-group v-model="form.gender">
            <el-radio-button value="male">男神</el-radio-button>
            <el-radio-button value="female">女神</el-radio-button>
            <el-radio-button value="">不展示</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="!selfEdit" label="内部手机号（买家不可见）" prop="phone">
          <el-input v-model.trim="form.phone" maxlength="11" placeholder="选填，11 位手机号" />
        </el-form-item>
      </div>
      <el-form-item label="文字介绍">
        <el-input v-model="form.bio" type="textarea" :rows="3" maxlength="200" show-word-limit placeholder="介绍擅长的玩法、陪玩风格或可接单时段" />
      </el-form-item>
      <el-form-item label="擅长专区" prop="games">
        <el-checkbox-group v-if="modes.length" v-model="form.games">
          <el-checkbox v-for="mode in modes" :key="mode.id" :value="mode.id">{{ mode.name }}</el-checkbox>
        </el-checkbox-group>
        <span v-else-if="loading" class="muted">正在读取专区…</span>
        <el-button v-else link type="primary" @click="loadModes">重新加载专区</el-button>
      </el-form-item>
      <div class="availability">
        <div>
          <b>{{ disabled ? '账号已停用' : needsLogin ? '未开通登录' : form.online ? '接单中' : '休息中' }}</b>
          <p v-if="disabled">保存资料不会启用账号。</p>
          <p v-else-if="needsLogin">请管理员在员工列表中开通登录。打手首次登录修改临时密码后，可在工作台开启接单。</p>
          <p v-else>专区有在售服务时，买家可在「选人」查看资料。休息时不可预约。</p>
          <p v-if="!REAL_BACKEND && !current.id">如需登录打手工作台，请管理员在列表中开通登录。</p>
        </div>
        <el-switch v-model="form.online" :disabled="disabled || needsLogin" aria-label="接单中" />
      </div>
    </el-form>
    <template #footer>
      <el-button :disabled="saving" @click="opened = false">取消</el-button>
      <el-button type="primary" :loading="saving" :disabled="busy || !modes.length" @click="save">{{ uploading ? '头像处理中' : '保存' }}</el-button>
    </template>
  </el-drawer>
</template>

<style scoped>
.upload, .availability {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 14px;
  margin-bottom: 18px;
  border-radius: 10px;
  background: #f5f7fa;
}
.portrait { flex: none; width: 76px; height: 76px; border-radius: 16px; overflow: hidden; }
.pair { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 15px; }
p { margin: 6px 0 0; line-height: 1.5; color: var(--text-2); font-size: 12px; }
.availability { justify-content: space-between; font-size: 14px; margin-bottom: 0; }
.el-checkbox-group { display: grid; width: 100%; grid-template-columns: repeat(3, minmax(0, 1fr)); }
.el-checkbox { margin: 0; }
:global(.booster-editor .el-drawer__header) { margin-bottom: 0; padding-bottom: 14px; border-bottom: 1px solid #eceff3; color: var(--text-1); }
:global(.booster-editor .el-drawer__footer) { border-top: 1px solid #eceff3; padding-block: 12px; }
</style>
