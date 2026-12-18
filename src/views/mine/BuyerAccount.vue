<script setup>
import { computed, reactive, ref } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { showConfirmDialog, showToast } from 'vant'
import { login, register, recover, changePassword, replaceRecoveryCode } from '@/api/auth'
import { useShopStore } from '@/stores/shop'
import { useUserStore } from '@/stores/user'
import { returnToShop } from '@/router/buyer'
import { copyText } from '@/utils/clipboard'
import { goBack } from '@/utils/nav'

const router = useRouter()
const route = useRoute()
const user = useUserStore()
const shop = useShopStore()
const security = route.name === 'BuyerSecurity'
const booking = typeof route.query.redirect === 'string' && route.query.redirect.startsWith('/goods/')
const mode = ref(security ? 'password' : 'login')
const titles = { login: '登录', register: '注册', recover: '找回密码', password: '修改密码', code: '更换恢复码' }
const buttons = { login: '登录', register: '注册并登录', recover: '重置密码', password: '保存新密码', code: '生成新恢复码' }
const modes = security ? ['password', 'code'] : ['login', 'register']
const newPassword = computed(() => ['password', 'recover', 'register'].includes(mode.value))
const returning = ref(false)
const form = reactive({ username: '', current: '', password: '', confirm: '', recovery: '', activation: '' })
const busy = ref(false)
const error = ref('')
const code = ref('')
const saved = ref(false)

function clearSecrets() {
  form.current = form.password = form.confirm = form.recovery = form.activation = ''
}
function select(next) {
  if (busy.value || mode.value === next) return
  clearSecrets()
  error.value = ''
  mode.value = next
}
function validate() {
  if (mode.value === 'register' && returning.value && !/^[a-f0-9]{32}$/i.test(form.activation.trim())) return '请输入管理员提供的 32 位开通码'
  if (!security && !/^[\u4e00-\u9fffa-zA-Z0-9_]{3,12}$/u.test(form.username.trim())) return '用户名为 3 至 12 位中文、英文字母、数字或下划线'
  if (mode.value === 'recover' && !/^[a-f0-9]{32}$/i.test(form.recovery.trim())) return '请输入 32 位恢复码'
  if (['password', 'code', 'login'].includes(mode.value) && !form.current) return '请填写当前密码'
  if (newPassword.value) {
    if (!/^\S{8,64}$/u.test(form.password)) return '密码为 8 至 64 位，不能包含空白字符'
    if (form.password !== form.confirm) return '两次输入的密码不一致'
  }
}

async function submit() {
  if (busy.value || code.value) return
  error.value = validate() || ''
  if (error.value) return
  busy.value = true
  try {
    const username = form.username.trim()
    if (mode.value === 'code') {
      const ok = await showConfirmDialog({
        title: '更换恢复码？', message: '生成新恢复码后，旧码立即失效。请妥善保管新码。', confirmButtonText: '确认更换',
      }).then(() => true, () => false)
      if (!ok) return
      code.value = (await replaceRecoveryCode(form.current)).recoveryCode
    } else if (mode.value === 'password') {
      const session = await changePassword(form.current, form.password, form.confirm)
      user.setAccount(session)
      clearSecrets()
      showToast('密码已修改')
      await router.replace('/mine')
      return
    } else if (mode.value === 'recover') {
      code.value = (await recover(username, form.recovery.trim(), form.password, form.confirm)).recoveryCode
    } else if (mode.value === 'register') {
      const created = await register(username, form.password, form.confirm, returning.value ? form.activation.trim() : '')
      code.value = created.recoveryCode
      user.setAccount(created)
    } else {
      const session = await login(username, form.current)
      user.setAccount(session)
      clearSecrets()
      await router.replace(returnToShop(router, route.query.redirect))
      return
    }
    clearSecrets()
  } catch (e) {
    error.value = e?.message || '操作失败，请稍后重试'
  } finally {
    busy.value = false
  }
}

function finish() {
  if (!saved.value) return
  code.value = ''
  saved.value = false
  if (mode.value === 'recover') {
    select('login')
    showToast('请用新密码重新登录')
  } else if (security) router.replace('/mine')
  else router.replace(returnToShop(router, route.query.redirect))
}

onBeforeRouteLeave(() => {
  if (code.value && !saved.value && (mode.value === 'recover' || user.account)) {
    showToast('请先保存恢复码')
    return false
  }
})
</script>

<template>
  <div class="account">
    <van-nav-bar :title="security ? '账号安全' : shop.info.shopName" :left-arrow="!code" @click-left="goBack(router, '/mine')" />
    <section v-if="code" class="panel recovery">
      <van-icon name="shield-o" size="35" color="#25805b" />
      <h1>{{ mode === 'register' ? '注册成功' : mode === 'recover' ? '密码已重置' : '恢复码已更换' }}</h1>
      <p>请保存账号 <strong>{{ user.account?.username || form.username }}</strong> 的恢复码。忘记密码时需要它，请勿转发给他人。</p>
      <p class="warning">恢复码仅显示这一次。{{ mode === 'register' ? '' : '旧码已失效。' }}</p>
      <code>{{ code }}</code>
      <van-button round plain block type="primary" icon="description-o" @click="copyText(code, '恢复码已复制')">复制恢复码</van-button>
      <van-checkbox v-model="saved" icon-size="18px">我已妥善保存恢复码</van-checkbox>
      <van-button round block type="primary" :disabled="!saved" @click="finish">{{ mode === 'recover' ? '返回登录' : '继续' }}</van-button>
    </section>
    <section v-else class="panel">
      <h1>{{ mode === 'recover' ? '找回密码' : security ? '账号安全' : '欢迎来到' + shop.info.shopName }}</h1>
      <p v-if="security">当前账号 {{ user.account?.username }}</p>
      <p v-else-if="mode === 'recover'">输入注册时保存的恢复码。密码重置后会生成新码。</p>
      <p v-else>{{ booking ? '登录后继续预约，已选的商品会为你保留。' : '登录后可预约服务，查看订单和会员权益。' }}</p>
      <nav v-if="mode !== 'recover'">
        <button v-for="item in modes" :key="item" type="button" :aria-pressed="mode === item" :disabled="busy" @click="select(item)">
          {{ titles[item] }}
        </button>
      </nav>
      <van-form :key="mode" @submit="submit" @input="error = ''">
        <van-field v-if="!security" v-model.trim="form.username" label="用户名" name="username" autocomplete="username"
          placeholder="3–12 位中文、字母、数字或下划线" :disabled="busy" />
        <template v-if="mode === 'register'">
          <van-checkbox v-model="returning" :disabled="busy" icon-size="16px">我是老顾客，沿用订单和 VIP</van-checkbox>
          <p>{{ returning ? '请先联系管理员核对 KOOK 账号，领取一次性开通码。' : '曾在 KOOK 下单或有会员等级？请勾选老顾客，避免另建档案。' }}</p>
          <van-field v-if="returning" v-model.trim="form.activation" autocomplete="off" name="activation"
            label="开通码" placeholder="管理员提供的 32 位开通码" :disabled="busy" />
        </template>
        <van-field v-if="mode === 'recover'" v-model.trim="form.recovery" label="恢复码" autocomplete="off" name="recovery"
          placeholder="32 位恢复码" :disabled="busy" />
        <van-field v-if="security || mode === 'login'" v-model="form.current" :label="security ? '当前密码' : '密码'" type="password"
          name="currentPassword" autocomplete="current-password" placeholder="请输入密码" :disabled="busy" />
        <template v-if="newPassword">
          <van-field v-model="form.password" :label="mode === 'register' ? '密码' : '新密码'" name="newPassword"
            type="password" autocomplete="new-password" placeholder="8–64 位密码" :disabled="busy" />
          <van-field v-model="form.confirm" label="确认密码" name="confirmPassword" type="password" autocomplete="new-password"
            placeholder="再次输入密码" :disabled="busy" />
        </template>
        <p v-if="mode === 'register'">注册后会显示一次性恢复码，请妥善保存，以便日后找回密码。</p>
        <p v-if="mode === 'code'">遗失恢复码且仍记得密码时，可在这里生成新码。旧码会立即失效。</p>
        <p v-if="error" class="warning" role="alert">{{ error }}</p>
        <van-button native-type="submit" type="primary" round block :loading="busy">{{ buttons[mode] }}</van-button>
      </van-form>
      <button v-if="!security" class="switch" type="button" :disabled="busy" @click="select(mode === 'recover' ? 'login' : 'recover')">
        {{ mode === 'recover' ? '返回登录' : '忘记密码？' }}
      </button>
    </section>
  </div>
</template>

<style scoped>
.account {
  min-height: 100dvh;
  background: linear-gradient(175deg, var(--brand-tint), var(--page-bg) 52%);
  padding-bottom: 32px;
}
.panel {
  margin: 32px 14px 0;
  padding: 24px 18px 18px;
  border-radius: 18px;
  background: var(--card-bg);
  box-shadow: 0 14px 38px #702e0b09;
  --van-field-label-width: 5em;
  --van-cell-horizontal-padding: 0;
  --van-cell-vertical-padding: 14px;
}
h1 { margin: 0; font-size: 22px; overflow-wrap: anywhere; }
p { margin: 10px 0; color: var(--text-2); font-size: 13px; line-height: 1.7; overflow-wrap: anywhere; }
nav { display: flex; gap: 4px; padding: 4px; margin: 22px 0 6px; background: #f5f5f6; border-radius: 12px; }
nav button, .switch { border: 0; background: transparent; cursor: pointer; }
nav button { flex: 1; height: 36px; color: var(--text-2); font-size: 14px; border-radius: 9px; }
nav button[aria-pressed=true] { background: white; color: #bd401c; font-weight: 600; box-shadow: 0 1px 4px #26282f12; }
.switch { display: block; margin: 14px auto 0; color: var(--text-2); font-size: 13px; padding: 8px; }
.warning { color: #b6381e; }
.van-button { margin-top: 18px; }
.recovery h1 { margin-top: 14px; }
.recovery code { display: block; padding: 18px 12px; margin: 15px 0 8px; color: #831843; background: #fff5f9; border-radius: 10px; font-size: clamp(13px, 3.5vw, 16px); line-height: 1.5; user-select: all; word-break: break-all; }
.recovery .van-checkbox { margin-top: 28px; font-size: 14px; }
</style>
