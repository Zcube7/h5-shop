<script setup>
import { computed, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { authApi } from '../api'
import { homeOf } from '../roles'
import { useAuthStore } from '../stores/auth'

const auth = useAuthStore()
const router = useRouter()
const route = useRoute()
const formRef = ref(null)
const busy = ref(false)
const rateLimit = ref('')
const fields = reactive({ oldPassword: '', newPassword: '', confirmPassword: '' })
const target = computed(() => {
  const dest = route.query.redirect
  return typeof dest === 'string' && /^\/(?!\/|password|login)/.test(dest) ? dest : homeOf(auth.role)
})
const rules = {
  oldPassword: [{ required: true, message: '请输入当前密码', trigger: 'blur' }],
  newPassword: [
    { required: true, pattern: /^\S{8,64}$/u, message: '密码需为 8 至 64 位，不能包含空白字符', trigger: 'blur' },
    { validator: (_, value, cb) => cb(value === fields.oldPassword ? new Error('新密码不能和当前密码相同') : undefined), trigger: 'blur' },
  ],
  confirmPassword: [{ validator: (_, value, cb) => cb(value && value === fields.newPassword ? undefined : new Error('两次密码输入不一致')), trigger: 'blur' }],
}

async function save() {
  if (busy.value) return
  busy.value = true
  rateLimit.value = ''
  try {
    if (!(await formRef.value.validate().catch(() => false))) return
    const me = await authApi.changePassword(fields.oldPassword, fields.newPassword)
    auth.set(me)
    ElMessage.success('密码已更新')
    router.replace(target.value)
  } catch (err) {
    if (err?.code === 429) rateLimit.value = err.message
  } finally {
    busy.value = false
  }
}

async function leave() {
  if (!auth.mustChangePassword) return router.replace(target.value)
  const redirect = target.value
  try {
    await authApi.logout()
    auth.clear()
    router.replace({ name: 'login', query: { redirect } })
  } catch {
    if (auth.loggedIn) ElMessage.error('退出失败，请重试')
  }
}
</script>

<template>
  <main class="password">
    <div class="box">
      <h1>{{ auth.mustChangePassword ? '首次登录，请修改密码' : '修改密码' }}</h1>
      <p>账号 {{ auth.username }}{{ auth.mustChangePassword ? ' · 更换临时密码后才能继续' : '' }}</p>
      <p v-if="auth.mustChangePassword">第一栏请填刚才登录员工账号时用的临时密码。邀请码只用于进入内测页面。</p>
      <el-form ref="formRef" :model="fields" :rules="rules" size="large" @submit.prevent="save">
        <el-form-item prop="oldPassword">
          <el-input v-model="fields.oldPassword" type="password" show-password :placeholder="auth.mustChangePassword ? '临时密码' : '当前密码'" autocomplete="current-password" />
        </el-form-item>
        <el-form-item prop="newPassword">
          <el-input v-model="fields.newPassword" type="password" show-password placeholder="新密码（8 至 64 位）" autocomplete="new-password" />
        </el-form-item>
        <el-form-item prop="confirmPassword">
          <el-input v-model="fields.confirmPassword" type="password" show-password placeholder="再次输入新密码" autocomplete="new-password" />
        </el-form-item>
        <p v-if="rateLimit" class="limit-note" role="alert">{{ rateLimit }}</p>
        <el-button type="primary" :loading="busy" native-type="submit">保存新密码</el-button>
        <el-button text :disabled="busy" @click="leave">{{ auth.mustChangePassword ? '退出登录' : '取消' }}</el-button>
      </el-form>
    </div>
  </main>
</template>

<style scoped>
.limit-note { color: #b54708; }
.password { min-height: 100vh; display: grid; place-items: center; padding: 16px; background: linear-gradient(135deg, #fff1eb, #f3f4f6 60%); }
.box { width: min(410px, 100%); min-width: 0; padding: 28px 24px; border-radius: 12px; background: white; box-shadow: 0 12px 40px #00000012; }
h1 { font-size: 21px; margin: 0; }
p { font-size: 14px; line-height: 1.6; margin: 8px 0 22px; color: #556177; overflow-wrap: anywhere; }
</style>
