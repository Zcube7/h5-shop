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
  let changed = false
  try {
    if (!(await formRef.value.validate().catch(() => false))) return
    const me = await authApi.changePassword(fields.oldPassword, fields.newPassword)
    changed = true
    auth.set(me)
    ElMessage.success('密码已更新')
    // 等工作台页面下载完、跳转成功再放开按钮。网络慢时按钮一直转圈，不会被再点一次。
    await router.replace(target.value)
  } catch (err) {
    if (err?.code === 429) rateLimit.value = err.message
  } finally {
    // 密码已经改好但没跳走（例如网络中断）：清空表单，免得拿旧密码再提交一次报「原密码错误」。
    if (changed) formRef.value?.resetFields()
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
.password {
  min-height: 100vh; display: grid; place-items: center; padding: 16px;
  background:
    radial-gradient(900px 420px at 15% -10%, #ffe0ec 0%, transparent 60%),
    radial-gradient(800px 420px at 110% 110%, #e2ebff 0%, transparent 60%),
    var(--admin-bg);
}
.box { width: min(410px, 100%); min-width: 0; padding: 30px 28px; border: 1px solid var(--line); border-radius: 16px; background: white; box-shadow: 0 20px 50px rgba(15, 23, 42, 0.08); }
h1 { font-size: 21px; font-weight: 650; margin: 0; color: var(--text-1); }
p { font-size: 14px; line-height: 1.6; margin: 8px 0 22px; color: var(--text-2); overflow-wrap: anywhere; }
p + p { margin-top: -12px; padding: 8px 12px; font-size: 13px; color: var(--warn); background: var(--warn-tint); border-radius: 8px; }
.el-form .el-button--primary { min-width: 120px; }
</style>
