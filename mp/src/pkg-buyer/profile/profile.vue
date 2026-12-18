<script setup>
// 顾客的个人信息：头像、昵称、简介。
import { computed, reactive, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { buyer } from '../../api/index.js'
import { lost } from '../../route.js'
import { pickImages, publicUrl } from '../../utils/image.js'
import { toast } from '../../utils/ui.js'

// 没有头像时用的底色，和 H5 商城相同（src/constants/user.js）
const COLORS = ['#ee4180', '#ee0a24', '#ff976a', '#07c160', '#1989fa', '#7232dd']

const ready = ref(false)
const problem = ref('')
const busy = ref(false)
const form = reactive({ nickname: '', avatarColor: COLORS[0], bio: '' })
const stored = ref('') // 已经保存在店里的头像
const edited = ref(null) // 这次改成了什么：null 没动，'' 去掉头像，其余是新选的图
const picked = ref('') // 新选的图在本机的路径，用来显示
let kookAvatar = ''
const current = computed(() => (edited.value === null ? stored.value : edited.value))
const avatar = computed(() => (edited.value ? picked.value : publicUrl(current.value || kookAvatar)))

onLoad(async () => {
  try {
    const me = await buyer.profile()
    Object.assign(form, { nickname: me.nickname, avatarColor: me.avatarColor || COLORS[0], bio: me.bio || '' })
    stored.value = me.avatar || ''
    kookAvatar = me.kookAvatar || ''
    ready.value = true
  } catch (error) {
    if (!lost(error)) problem.value = error.message
  }
})

async function chooseAvatar() {
  if (busy.value) return
  try {
    const [image] = await pickImages(1, { maxWidth: 320, limit: 200000 })
    if (!image) return
    picked.value = image.path
    edited.value = image.url
  } catch (error) {
    toast(error)
  }
}

async function save() {
  const nickname = form.nickname.trim()
  if (!nickname) return toast('请填写昵称')
  if (busy.value) return
  busy.value = true
  try {
    // 头像没动就不提交，免得把已有的头像再传一遍。
    await buyer.saveProfile({ nickname, avatarColor: form.avatarColor, bio: form.bio.trim(), ...(edited.value !== null && { avatar: edited.value }) })
    toast('已保存')
    setTimeout(() => uni.navigateBack(), 800)
  } catch (error) {
    busy.value = false
    if (!lost(error)) toast(error)
  }
}
</script>

<template>
  <view v-if="ready">
    <view class="card center">
      <view class="avatar big" :style="avatar ? '' : { background: form.avatarColor, color: '#fff' }" @click="chooseAvatar">
        <image v-if="avatar" :src="avatar" mode="aspectFill" />
        <text v-else>{{ form.nickname.slice(0, 1) }}</text>
      </view>
      <view class="row actions">
        <view class="btn plain small" hover-class="btn-hover" @click="chooseAvatar">{{ current ? '更换头像' : '上传头像' }}</view>
        <view v-if="current" class="btn plain small" hover-class="btn-hover" @click="edited = ''">{{ kookAvatar ? '改用 KOOK 头像' : '恢复默认' }}</view>
      </view>
      <view v-if="!avatar" class="row swatches">
        <view v-for="color in COLORS" :key="color" class="swatch" :class="{ on: form.avatarColor === color }" :style="{ background: color }" @click="form.avatarColor = color" />
      </view>
    </view>
    <view class="card">
      <view class="label">昵称</view>
      <input v-model="form.nickname" class="field" maxlength="12" placeholder="1～12 个字" />
      <view class="label">简介</view>
      <textarea v-model="form.bio" class="area" maxlength="50" placeholder="选填，最多 50 个字" :show-confirm-bar="false" />
    </view>
    <view class="save">
      <view class="btn" :class="{ disabled: busy }" hover-class="btn-hover" @click="save">保存</view>
    </view>
  </view>
  <view v-else class="empty">{{ problem || '加载中…' }}</view>
</template>

<style scoped>
.center {
  display: flex;
  flex-direction: column;
  align-items: center;
}
.big {
  width: 144rpx;
  height: 144rpx;
  border-radius: 50%;
  font-size: 56rpx;
  line-height: 144rpx;
}
.actions {
  margin-top: 24rpx;
}
.swatches {
  margin-top: 24rpx;
}
.swatch {
  box-sizing: border-box;
  width: 52rpx;
  height: 52rpx;
  border: 6rpx solid #fff;
  border-radius: 50%;
  box-shadow: 0 0 0 2rpx var(--line);
}
.swatch.on {
  box-shadow: 0 0 0 4rpx var(--text-1);
}
.label {
  margin: 8rpx 0 12rpx;
  color: var(--text-2);
}
.area {
  height: 160rpx;
}
.save {
  margin: 32rpx 24rpx;
}
</style>
