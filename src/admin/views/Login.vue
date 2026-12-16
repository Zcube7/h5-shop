<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Lock, Shop, User } from '@element-plus/icons-vue'
import { REAL_BACKEND, USE_MOCK } from '@/config'
import { ROLE_TEXT, SWITCH_ACCOUNTS } from '@/constants/staff'
import { authApi } from '../api'
import { homeOf } from '../roles'
import { useAuthStore } from '../stores/auth'
import { useAdminStore } from '../stores/admin'
import { loginAs } from '../utils/demo'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const redirect = computed(() => typeof route.query.redirect === 'string' && /^\/(?!\/)/.test(route.query.redirect) ? route.query.redirect : '')
const hallLink = computed(() => redirect.value.startsWith('/b/hall'))

// 假数据模式下预填演示账号
const demo = USE_MOCK && !REAL_BACKEND
const setupRequired = ref(false)
const checking = ref(REAL_BACKEND && !auth.loggedIn)
const failed = ref(false)
const rateLimit = ref('')
const form = reactive({
  username: demo && !hallLink.value ? 'admin' : '', password: demo && !hallLink.value ? 'admin123' : '',
  name: '', confirmPassword: '',
})
const formRef = ref(null)
const loading = ref(false)
const setupRules = {
  username: [{ required: true, pattern: /^[a-z0-9_]{3,20}$/, message: '账号为 3 至 20 位小写字母、数字或下划线', trigger: 'blur' }],
  name: [{ required: true, whitespace: true, message: '请输入管理员姓名', trigger: 'blur' }],
  password: [{ required: true, pattern: /^\S{8,64}$/u, message: '密码需为 8 至 64 位，不能包含空白字符', trigger: 'blur' }],
  confirmPassword: [{ validator: (_, value, cb) => cb(value && value === form.password ? undefined : new Error('两次密码输入不一致')), trigger: 'blur' }],
}
const rules = {
  username: [{ required: true, message: '请输入账号', trigger: 'blur' }],
  password: [{ required: true, message: '请输入密码', trigger: 'blur' }],
}

async function checkSetup() {
  checking.value = true
  failed.value = false
  try {
    setupRequired.value = (await authApi.setupStatus()).required
  } catch {
    failed.value = true
  } finally {
    checking.value = false
  }
}
onMounted(() => { if (checking.value) checkSetup() })

async function submit() {
  if (loading.value || checking.value || failed.value) return
  loading.value = true
  rateLimit.value = ''
  try {
    if (!(await formRef.value.validate().catch(() => false))) return
    const r = setupRequired.value ? await authApi.setup(form) : await authApi.login(form.username, form.password)
    useAdminStore().$reset()
    auth.set(r)
    const target = hallLink.value && r.role !== 'booster' ? homeOf(r.role) : redirect.value || homeOf(r.role)
    router.replace(auth.mustChangePassword ? { name: 'password', query: { redirect: target } } : target)
  } catch (err) {
    if (err?.code === 429) rateLimit.value = err.message
    if (setupRequired.value && err?.code === 409) {
      form.password = form.confirmPassword = ''
      await checkSetup()
    }
  } finally {
    loading.value = false
  }
}

// 演示账号：点一下直接以这个角色进入
const quick = ref('')
async function enter(username) {
  quick.value = username
  try {
    const home = await loginAs(username)
    router.replace(hallLink.value && auth.role === 'booster' ? redirect.value : home)
  } catch {
    /* request 已提示 */
  } finally {
    quick.value = ''
  }
}
const ROLE_PILL = { admin: 'brand', cs: 'accent', booster: 'good' }
</script>

<template>
  <div class="login">
    <div class="box">
      <div class="brand">
        <span class="logo"><el-icon :size="24"><Shop /></el-icon></span>
        <span>{{ setupRequired ? '创建首位管理员' : hallLink ? '登录打手账号' : '小店管理后台' }}</span>
      </div>
      <p v-if="hallLink && auth.loggedIn && auth.role !== 'booster'" class="switch-note">
        当前是{{ ROLE_TEXT[auth.role] }}账号，报名需使用打手账号。
        <router-link :to="homeOf(auth.role)">返回工作台</router-link>
      </p>
      <div v-if="checking" class="switch-note">正在检查店铺初始化状态…</div>
      <el-button v-else-if="failed" class="btn" @click="checkSetup">重新检查初始化状态</el-button>
      <el-form v-else ref="formRef" :model="form" :rules="setupRequired ? setupRules : rules" size="large" @submit.prevent="submit">
        <el-form-item v-if="setupRequired" prop="name">
          <el-input v-model.trim="form.name" maxlength="8" placeholder="管理员姓名" autocomplete="name" />
        </el-form-item>
        <el-form-item prop="username">
          <el-input v-model.trim="form.username" @input="rateLimit = ''" :placeholder="setupRequired ? '管理员账号（小写字母、数字或下划线）' : '账号'" :prefix-icon="User" autocomplete="username" />
        </el-form-item>
        <el-form-item prop="password">
          <el-input
            v-model="form.password"
            type="password"
            :placeholder="setupRequired ? '设置密码（8 至 64 位）' : '密码'"
            :prefix-icon="Lock"
            show-password
            :autocomplete="setupRequired ? 'new-password' : 'current-password'"
          />
        </el-form-item>
        <el-form-item v-if="setupRequired" prop="confirmPassword">
          <el-input v-model="form.confirmPassword" type="password" show-password placeholder="再次输入密码" :prefix-icon="Lock" autocomplete="new-password" />
        </el-form-item>
        <p v-if="rateLimit" class="limit-note" role="alert">{{ rateLimit }}</p>
        <el-button type="primary" size="large" class="btn" :loading="loading" native-type="submit">{{ setupRequired ? '创建管理员并登录' : '登录' }}</el-button>
      </el-form>
      <div v-if="demo" class="demo">
        <div class="demo-title">演示账号，点一下直接进入</div>
        <div class="demo-grid">
          <button v-for="a in SWITCH_ACCOUNTS.filter((a) => !hallLink || a.role === 'booster')" :key="a.username" type="button" class="demo-btn" :disabled="!!quick" @click="enter(a.username)">
            <span class="pill" :class="ROLE_PILL[a.role]">{{ ROLE_TEXT[a.role] }}</span>
            <span class="demo-name">{{ a.name }}</span>
            <span class="demo-user">{{ a.username }}</span>
          </button>
        </div>
        <p class="demo-note">数据都是演示用的假数据，只存在你这台电脑的浏览器里。进去后右上角可以随时切换角色。</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.limit-note { color: #b54708; font-size: 14px; line-height: 1.5; }
.login {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
  padding: 16px;
  background:
    radial-gradient(900px 420px at 15% -10%, #ffe6da 0%, transparent 60%),
    radial-gradient(800px 420px at 110% 110%, #e2ebff 0%, transparent 60%),
    var(--admin-bg);
}
.box {
  width: min(420px, 100%);
  padding: 36px 32px 28px;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 16px;
  box-shadow: 0 20px 50px rgba(15, 23, 42, 0.08);
}
.brand {
  display: flex;
  flex-direction: column;
  gap: 12px;
  align-items: center;
  justify-content: center;
  margin-bottom: 28px;
  font-size: 21px;
  font-weight: 650;
  color: var(--text-1);
}
.logo {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 52px;
  height: 52px;
  color: #fff;
  background: linear-gradient(135deg, #ff7a45, var(--brand));
  border-radius: 14px;
  box-shadow: 0 8px 20px rgba(255, 96, 52, 0.25);
}
.switch-note { font-size: 14px; line-height: 1.6; color: #536179; margin: 0 0 18px; }
.btn {
  width: 100%;
}
.demo {
  padding-top: 18px;
  margin-top: 22px;
  border-top: 1px dashed #e5e6eb;
}
.demo-title {
  margin-bottom: 10px;
  font-size: 13px;
  color: var(--text-2);
}
.demo-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.demo-btn {
  display: flex;
  gap: 6px;
  align-items: center;
  padding: 8px 10px;
  font: inherit;
  text-align: left;
  cursor: pointer;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 8px;
}
.demo-btn:hover:not(:disabled) {
  background: var(--fill);
  border-color: #cfd8e6;
}
.demo-btn:disabled {
  cursor: wait;
  opacity: 0.6;
}
.demo-name {
  font-size: 14px;
}
.demo-user {
  margin-left: auto;
  font-size: 12px;
  color: var(--text-3);
}
.demo-note {
  margin: 12px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-3);
}
@media (max-width: 450px) {
  .box { padding: 26px 18px; }
  .demo-grid { grid-template-columns: 1fr; }
}
</style>
