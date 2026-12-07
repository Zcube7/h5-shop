<script setup>
import { reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Lock, Shop, User } from '@element-plus/icons-vue'
import { USE_MOCK } from '@/config'
import { authApi } from '../api'
import { useAuthStore } from '../stores/auth'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

// 假数据模式下预填演示账号
const form = reactive({ username: USE_MOCK ? 'admin' : '', password: USE_MOCK ? 'admin123' : '' })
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
    auth.set(await authApi.login(form.username, form.password))
    const to = typeof route.query.redirect === 'string' && route.query.redirect.startsWith('/') ? route.query.redirect : '/dashboard'
    router.replace(to)
  } catch {
    /* request 已提示 */
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="login">
    <div class="box">
      <div class="brand">
        <el-icon :size="26"><Shop /></el-icon>
        <span>小店管理后台</span>
      </div>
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
      <el-alert v-if="USE_MOCK" type="info" :closable="false" show-icon class="tip">
        演示账号 admin，密码 admin123。数据只存在这台电脑的浏览器里，和商城共用。
      </el-alert>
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
  width: 380px;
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
.btn {
  width: 100%;
}
.tip {
  margin-top: 18px;
}
</style>
