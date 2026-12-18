<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ROLE_TEXT } from '@/constants/staff'
import { staffApi } from '../../api'
import { useAuthStore } from '../../stores/auth'

const props = defineProps({ record: { type: Object, required: true }, passwordOnly: Boolean })
const emit = defineEmits(['close', 'saved'])
const auth = useAuthStore()
const row = props.record
const creating = !row.id
const self = !creating && (auth.id ? row.id === auth.id : row.username === auth.username)
const needsPassword = creating || props.passwordOnly
const opened = ref(true)
const saving = ref(false)
const loading = ref(false)
const modes = ref([])
const formRef = ref(null)
const form = reactive({
  username: row.username || '', name: row.name || '', role: row.role,
  phone: row.phone || '', contact: row.contact || '',
  games: [...(row.games || [])], maxActive: row.maxActive ?? 3, password: '', repeat: '',
})
const title = computed(() => {
  if (props.passwordOnly) return row.hasLogin ? '重置密码' : '开通登录'
  return creating ? '新增' + ROLE_TEXT[form.role] : '编辑账号'
})
const rules = {
  username: [{ required: true, pattern: /^[a-z0-9_]{3,20}$/, message: '请输入 3～20 位小写字母、数字或下划线', trigger: 'blur' }],
  name: [{ required: true, whitespace: true, message: '请填写姓名或昵称', trigger: 'blur' }],
  phone: [{ pattern: /^(?:1[3-9]\d{9})?$/, message: '请填写 11 位大陆手机号，或留空', trigger: 'blur' }],
  games: [{ required: true, type: 'array', min: 1, message: '请至少选择一个擅长专区', trigger: 'change' }],
  maxActive: [{ required: true, type: 'integer', min: 1, max: 20, message: '请输入 1～20 的整数', trigger: 'blur' }],
  password: [{ required: true, pattern: /^\S{8,64}$/u, message: '请输入 8～64 位不含空格的临时密码', trigger: 'blur' }],
  repeat: [{ required: true, validator: (_, value, done) => done(value && value === form.password ? undefined : new Error('两次输入的密码不一致')), trigger: 'blur' }],
}

async function loadGames() {
  if (props.passwordOnly || form.role !== 'booster' || modes.value.length || loading.value) return
  loading.value = true
  try {
    modes.value = await staffApi.games()
  } catch {
    // 接口已提示，可再次加载。
  } finally {
    loading.value = false
  }
}
watch(() => form.role, loadGames, { immediate: true })

async function save() {
  if (saving.value || auth.role !== 'admin' || (self && (props.passwordOnly || form.role !== row.role))) return
  if (!(await formRef.value.validate().catch(() => false)) || saving.value) return
  saving.value = true
  try {
    if (!creating && form.role !== row.role) {
      const message = `将「${row.name}」从${ROLE_TEXT[row.role]}改为${ROLE_TEXT[form.role]}，账号权限会随之改变。` +
        (row.role === 'booster' ? '原固排和报名会撤销，待接单、待开始及进行中的订单将退回待派单。' : '')
      await ElMessageBox.confirm(message, '确认变更角色', { type: 'warning', confirmButtonText: '变更角色', cancelButtonText: '取消' })
    }
    if (props.passwordOnly) {
      await staffApi.setPassword(row.id, form.password)
    } else {
      const { username, name, role, phone, contact, games, maxActive, password } = form
      await staffApi.save({
        username, name: name.trim(), role, phone: phone.trim(), contact: contact.trim(),
        ...(creating ? { password } : { id: row.id }),
        ...(role === 'booster' && { games, maxActive }),
      })
    }
    ElMessage.success(needsPassword ? `${props.passwordOnly && row.hasLogin ? '密码已重置' : '登录已开通'}，下次登录须修改临时密码` : '账号已更新')
    opened.value = false
    emit('saved', { id: row.id, role: form.role, username: form.username })
  } catch {
    // 取消角色修改或请求层已提示。
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <el-dialog
    v-model="opened" :title="title" width="min(460px, 94vw)" align-center append-to-body
    :close-on-click-modal="false" :show-close="!saving" :close-on-press-escape="!saving" @closed="emit('close')"
  >
    <el-form ref="formRef" :model="form" :rules="rules" label-position="top" :disabled="saving" @submit.prevent="save">
      <div v-if="passwordOnly" class="summary">{{ row.name }} · {{ row.username }}</div>
      <template v-else>
        <el-form-item label="角色">
          <el-radio-group v-model="form.role" :disabled="self || (!creating && !row.hasLogin)">
            <el-radio-button value="cs">客服</el-radio-button>
            <el-radio-button value="admin">管理员</el-radio-button>
            <el-radio-button v-if="!creating" value="booster">打手</el-radio-button>
          </el-radio-group>
          <p v-if="!creating && !row.hasLogin">开通登录后可以更改角色。</p>
        </el-form-item>
        <el-form-item label="登录账号" prop="username">
          <el-input v-model.trim="form.username" :disabled="self" autocomplete="off" placeholder="3～20 位小写字母、数字或下划线" />
        </el-form-item>
        <el-form-item :label="form.role === 'booster' ? '昵称' : '姓名'" prop="name">
          <el-input v-model="form.name" :maxlength="form.role === 'booster' ? 20 : 8" show-word-limit />
        </el-form-item>
        <el-form-item label="内部手机号（仅后台可见，买家不可见）" prop="phone">
          <el-input v-model.trim="form.phone" maxlength="11" placeholder="选填，11 位大陆手机号" />
        </el-form-item>
        <el-form-item v-if="form.role !== 'booster'" label="对外联系方式（展示给买家）">
          <el-input v-model="form.contact" maxlength="50" placeholder="选填，如客服微信号" />
        </el-form-item>
        <template v-if="form.role === 'booster'">
          <el-form-item label="擅长专区" prop="games">
            <el-checkbox-group v-if="modes.length" v-model="form.games">
              <el-checkbox v-for="m in modes" :key="m.id" :value="m.id">{{ m.name }}</el-checkbox>
            </el-checkbox-group>
            <el-button v-else link type="primary" :loading="loading" @click="loadGames">重新加载专区</el-button>
          </el-form-item>
          <el-form-item label="同时接单上限" prop="maxActive">
            <el-input-number v-model="form.maxActive" :min="1" :max="20" step-strictly />
          </el-form-item>
        </template>
      </template>
      <template v-if="needsPassword">
        <el-form-item label="临时密码" prop="password">
          <el-input v-model="form.password" type="password" autocomplete="new-password" show-password placeholder="8～64 位，不含空格" />
        </el-form-item>
        <el-form-item label="确认临时密码" prop="repeat">
          <el-input v-model="form.repeat" type="password" autocomplete="new-password" show-password placeholder="再次输入临时密码" @keyup.enter="save" />
        </el-form-item>
        <p>请私下告知员工登录账号和临时密码。下次登录时须先修改密码。<span v-if="passwordOnly && row.hasLogin">重置后该员工原有登录将失效。</span></p>
      </template>
    </el-form>
    <template #footer>
      <el-button :disabled="saving" @click="opened = false">取消</el-button>
      <el-button type="primary" :loading="saving" :disabled="!passwordOnly && form.role === 'booster' && !modes.length" @click="save">
        {{ passwordOnly ? title : creating ? '创建账号' : '保存' }}
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.summary { margin-bottom: 16px; color: var(--text-1); font-weight: 600; overflow-wrap: anywhere; }
p { margin: 0; color: var(--text-2); line-height: 1.6; font-size: 13px; }
</style>
