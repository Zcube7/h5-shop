<script setup>
import { computed, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Lock, Shop, User } from '@element-plus/icons-vue'
import { USE_MOCK } from '@/config'
import { ROLE_TEXT, SWITCH_ACCOUNTS } from '@/constants/staff'
import { authApi } from '../api'
import { homeOf } from '../roles'
import { useAuthStore } from '../stores/auth'
import { loginAs } from '../utils/demo'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const redirect = computed(() => typeof route.query.redirect === 'string' && /^\/(?!\/)/.test(route.query.redirect) ? route.query.redirect : '')
const hallLink = computed(() => redirect.value.startsWith('/b/hall'))

// 假数据模式下预填演示账号
const form = reactive({ username: USE_MOCK && !hallLink.value ? 'admin' : '', password: USE_MOCK && !hallLink.value ? 'admin123' : '' })
const formRef = ref(null)
const loading = ref(false)
const rules = {
  username: [{ required: true, message: '请输入账号', trigger: 'blur' }],
  password: [{ required: true, message: '请输入密码', trigger: 'blur' }],
}

async function submit() {
  if (!(await formRef.value.validate().catch(() => false))) return
  loading.value = true
  try {
    const r = await authApi.login(form.username, form.password)
    auth.set(r)
    router.replace(hallLink.value && r.role !== 'booster' ? homeOf(r.role) : redirect.value || homeOf(r.role))
  } catch {
    /* request 已提示 */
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
const ROLE_TAG = { admin: 'danger', cs: 'primary', booster: 'success' }
</script>

<template>
  <div class="login">
    <div class="box">
      <div class="brand">
        <el-icon :size="26"><Shop /></el-icon>
        <span>{{ hallLink ? '登录打手账号' : '小店管理后台' }}</span>
      </div>
      <p v-if="hallLink && auth.token && auth.role !== 'booster'" class="switch-note">
        当前是{{ ROLE_TEXT[auth.role] }}账号，报名需使用打手账号。
        <router-link :to="homeOf(auth.role)">返回工作台</router-link>
      </p>
      <el-form ref="formRef" :model="form" :rules="rules" size="large" @submit.prevent="submit">
        <el-form-item prop="username">
          <el-input v-model="form.username" placeholder="账号" :prefix-icon="User" autocomplete="username" />
        </el-form-item>
        <el-form-item prop="password">
          <el-input
            v-model="form.password"
            type="password"
            placeholder="密码"
            :prefix-icon="Lock"
            show-password
            autocomplete="current-password"
            @keyup.enter="submit"
          />
        </el-form-item>
        <el-button type="primary" size="large" class="btn" :loading="loading" native-type="submit">登录</el-button>
      </el-form>
      <div v-if="USE_MOCK" class="demo">
        <div class="demo-title">演示账号，点一下直接进入</div>
        <div class="demo-grid">
          <button v-for="a in SWITCH_ACCOUNTS.filter((a) => !hallLink || a.role === 'booster')" :key="a.username" type="button" class="demo-btn" :disabled="!!quick" @click="enter(a.username)">
            <el-tag size="small" effect="plain" :type="ROLE_TAG[a.role]">{{ ROLE_TEXT[a.role] }}</el-tag>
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
.login {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
  background: linear-gradient(135deg, #fff1eb 0%, #f3f4f6 60%);
}
.box {
  width: min(420px, 100vw);
  padding: 36px 32px 28px;
  background: #fff;
  border-radius: 12px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.08);
}
.brand {
  display: flex;
  gap: 10px;
  align-items: center;
  justify-content: center;
  margin-bottom: 28px;
  font-size: 22px;
  font-weight: 600;
  color: #ff6034;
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
  border: 1px solid #e5e6eb;
  border-radius: 6px;
}
.demo-btn:hover:not(:disabled) {
  background: #fff7f3;
  border-color: #ffb199;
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
