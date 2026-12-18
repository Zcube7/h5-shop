<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { api, booster } from '../../api/index.js'
import { HOME } from '../../route.js'
import { session } from '../../store/session.js'
import { toast } from '../../utils/ui.js'

// choose：选身份（顾客端和打手端都开放、这个微信一个都没绑时）
// buyer：顾客输入客服给的开通码
// staff：打手输入员工账号和密码
// password：改密码。第一次登录用的是管理员给的临时密码，必须改掉才能接单；之后也可以从「我的」进来主动改。
const step = ref('choose')
const fixed = ref(false) // 从「我的」点进来绑定另一种身份，不用再选
const voluntary = ref(false) // 从「我的 → 修改密码」进来
const known = ref(false) // 刚在登录这一步输过临时密码，改密码时不用再输一次
const busy = ref(false)
const form = reactive({ code: '', username: '', password: '', next: '', repeat: '' })
const heading = computed(() => ({
  choose: '绑定身份', buyer: '顾客绑定', staff: '打手登录', password: voluntary.value ? '修改密码' : '设置新密码',
})[step.value])
const canSwitch = computed(() => !fixed.value && session.open.buyer && session.open.booster)

// 导航栏标题跟着当前这一步走。
watch(heading, (title) => uni.setNavigationBarTitle({ title }))

onLoad((query) => {
  // 直接打开这个页面时还没有身份状态，回启动页走一遍登录。
  if (!session.ready) return uni.reLaunch({ url: '/pages/launch/launch' })
  voluntary.value = query.change === '1'
  fixed.value = query.as === 'buyer' || query.as === 'staff'
  if (query.step === 'password') step.value = 'password'
  else if (fixed.value) step.value = query.as
  else if (!session.open.booster) step.value = 'buyer'
  else if (!session.open.buyer) step.value = 'staff'
})

async function bindBuyer() {
  const code = form.code.trim()
  if (!code) return toast('请填写开通码')
  if (busy.value) return
  busy.value = true
  try {
    await api.bindBuyer(code)
    uni.reLaunch({ url: HOME.buyer })
  } catch (error) {
    busy.value = false
    toast(error)
  }
}

const work = () => uni.reLaunch({ url: HOME.staff })

async function bindStaff() {
  const username = form.username.trim()
  if (!username || !form.password) return toast('请填写账号和密码')
  if (busy.value) return
  busy.value = true
  try {
    const state = await api.bindStaff(username, form.password)
    if (!state.staff?.mustChangePassword) return work()
    known.value = true
    step.value = 'password'
  } catch (error) {
    toast(error)
  } finally {
    busy.value = false
  }
}

async function changePassword() {
  if (!form.password) return toast(voluntary.value ? '请填写原密码' : '请填写临时密码')
  if (!/^\S{8,64}$/.test(form.next)) return toast('新密码需要 8～64 位，不能有空格')
  if (form.next !== form.repeat) return toast('两次输入的新密码不一致')
  if (busy.value) return
  busy.value = true
  try {
    await booster.changePassword(form.password, form.next)
    if (!voluntary.value) return work()
    toast('密码已修改')
    setTimeout(() => uni.navigateBack(), 800)
  } catch (error) {
    busy.value = false
    toast(error)
  }
}

const account = () => uni.navigateTo({ url: '/pages/mine/mine' })
</script>

<template>
  <view v-if="step === 'choose'" class="card">
    <view class="heading">你是哪一位？</view>
    <view class="muted tip">这个微信还没有绑定身份。选一种绑定一次，之后打开小程序会自动进入。</view>
    <view class="option" hover-class="btn-hover" @click="step = 'buyer'">
      <view class="grow">
        <view class="strong">我是顾客</view>
        <view class="muted">用客服给的开通码绑定，查看订单进度和会员等级</view>
      </view>
      <text class="muted">›</text>
    </view>
    <view class="option" hover-class="btn-hover" @click="step = 'staff'">
      <view class="grow">
        <view class="strong">我是打手</view>
        <view class="muted">用员工账号和密码登录，进入接单工作台</view>
      </view>
      <text class="muted">›</text>
    </view>
  </view>

  <view v-else-if="step === 'buyer'" class="card">
    <view class="heading">顾客绑定</view>
    <view class="muted tip">向客服要一个开通码，粘贴到下面。开通码 30 分钟内有效，只能用一次。绑定后可以查看订单进度、会员等级，也可以申请售后。</view>
    <input v-model="form.code" class="field" placeholder="开通码" maxlength="40" />
    <view class="btn" :class="{ disabled: busy }" hover-class="btn-hover" @click="bindBuyer">绑定微信</view>
  </view>

  <view v-else-if="step === 'staff'" class="card">
    <view class="heading">打手登录</view>
    <view class="muted tip">用后台的员工账号和密码登录一次，之后打开小程序会自动进入工作台。还没有账号请联系管理员开通。</view>
    <input v-model="form.username" class="field" placeholder="员工账号" maxlength="20" />
    <input v-model="form.password" class="field" :password="true" placeholder="密码" maxlength="64" />
    <view class="btn" :class="{ disabled: busy }" hover-class="btn-hover" @click="bindStaff">登录并绑定微信</view>
  </view>

  <view v-else class="card">
    <view class="heading">{{ heading }}</view>
    <view class="muted tip">{{ voluntary ? '改完后，网页后台等其他地方的登录会失效，这个微信不受影响。' : '你现在用的是管理员设置的临时密码，改成自己的密码后才能接单。' }}</view>
    <input v-if="!known" v-model="form.password" class="field" :password="true" :placeholder="voluntary ? '原密码' : '临时密码'" maxlength="64" />
    <input v-model="form.next" class="field" :password="true" placeholder="新密码（至少 8 位）" maxlength="64" />
    <input v-model="form.repeat" class="field" :password="true" placeholder="再输一次新密码" maxlength="64" />
    <view class="btn" :class="{ disabled: busy }" hover-class="btn-hover" @click="changePassword">{{ voluntary ? '保存' : '保存并进入工作台' }}</view>
  </view>

  <view v-if="step === 'buyer' || step === 'staff'" class="foot">
    <text v-if="canSwitch" class="link" @click="step = 'choose'">换一种身份</text>
    <text v-if="!fixed" class="muted" @click="account">账号与退出</text>
  </view>
  <view v-else-if="step === 'choose'" class="foot">
    <text class="muted" @click="account">账号与退出</text>
  </view>
</template>

<style scoped>
.heading {
  font-size: 36rpx;
  font-weight: 600;
}
.tip {
  margin: 12rpx 0 32rpx;
}
.option {
  display: flex;
  align-items: center;
  gap: 16rpx;
  margin-top: 20rpx;
  padding: 28rpx;
  border-radius: 20rpx;
  background: var(--fill);
}
.foot {
  display: flex;
  justify-content: center;
  gap: 48rpx;
  margin-top: 40rpx;
  font-size: 26rpx;
}
</style>
