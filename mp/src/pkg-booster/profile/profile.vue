<script setup>
// 个人资料：顾客在商城里看到的头像、昵称、等级、介绍，以及我擅长的专区（决定能接哪些单）。
import { computed, reactive, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { BOOSTER_RANKS } from '@shared/constants/staff.js'
import { booster } from '../../api/index.js'
import { lost } from '../../route.js'
import { pickImages, publicUrl } from '../../utils/image.js'
import { toast } from '../../utils/ui.js'

const GENDERS = [{ key: 'male', text: '男' }, { key: 'female', text: '女' }, { key: '', text: '不展示' }]
const RANKS = ['未定级', ...BOOSTER_RANKS]

const ready = ref(false)
const problem = ref('')
const busy = ref(false)
const games = ref([])
const form = reactive({ name: '', gender: '', rank: '', bio: '', avatar: '', games: [] })
let kookAvatar = ''
const picked = ref('') // 刚选的新头像，本地路径
const avatar = computed(() => picked.value || publicUrl(form.avatar || kookAvatar))

onLoad(async () => {
  try {
    const [all, board] = await Promise.all([booster.games(), booster.workbench()])
    games.value = all
    const me = board.me
    Object.assign(form, { name: me.name, gender: me.gender || '', rank: me.rank || '', bio: me.bio || '', avatar: me.avatar || '', games: [...me.games] })
    kookAvatar = me.kookAvatar || ''
    ready.value = true
  } catch (error) {
    if (!lost(error)) problem.value = error.message
  }
})

async function chooseAvatar() {
  if (busy.value) return
  try {
    const [image] = await pickImages(1, { maxWidth: 256, limit: 200000 })
    if (!image) return
    picked.value = image.path
    form.avatar = image.url
  } catch (error) {
    toast(error)
  }
}

function toggle(id) {
  const at = form.games.indexOf(id)
  if (at < 0) form.games.push(id)
  else form.games.splice(at, 1)
}

async function save() {
  if (!form.name.trim()) return toast('请填写昵称')
  if (!form.games.length) return toast('请至少选择一个擅长专区')
  if (busy.value) return
  busy.value = true
  try {
    await booster.saveProfile({ ...form, name: form.name.trim(), bio: form.bio.trim() })
    toast('个人资料已更新')
    setTimeout(() => uni.navigateBack(), 800)
  } catch (error) {
    busy.value = false
    if (!lost(error)) toast(error)
  }
}
</script>

<template>
  <view v-if="ready" class="above-bar">
    <view class="card">
      <view class="row" @click="chooseAvatar">
        <view class="avatar">
          <image v-if="avatar" :src="avatar" mode="aspectFill" />
          <text v-else>{{ form.name.slice(0, 1) }}</text>
        </view>
        <view class="grow muted">头像会显示在商城的打手列表里</view>
        <view class="link">换头像 ›</view>
      </view>
    </view>
    <view class="card">
      <view class="label">昵称</view>
      <input v-model="form.name" class="field" maxlength="20" placeholder="商城显示的昵称" />
      <view class="label">等级</view>
      <picker :range="RANKS" :value="RANKS.indexOf(form.rank || '未定级')" @change="form.rank = BOOSTER_RANKS[$event.detail.value - 1] || ''">
        <view class="field pick">{{ form.rank || '未定级' }}<text class="muted">选择 ›</text></view>
      </picker>
      <view class="label">性别</view>
      <view class="chips">
        <view v-for="g in GENDERS" :key="g.key" class="chip" :class="{ active: form.gender === g.key }" @click="form.gender = g.key">{{ g.text }}</view>
      </view>
      <view class="label">文字介绍</view>
      <textarea v-model="form.bio" class="area" maxlength="200" placeholder="介绍擅长的玩法、陪玩风格或可接单时段" :show-confirm-bar="false" />
      <view class="muted count">{{ form.bio.length }} / 200</view>
    </view>
    <view class="card">
      <view class="label">擅长专区<text class="muted">（只会收到这些专区的订单）</text></view>
      <view class="chips">
        <view v-for="g in games" :key="g.id" class="chip" :class="{ active: form.games.includes(g.id) }" @click="toggle(g.id)">{{ g.name }}</view>
      </view>
    </view>
    <view class="bar">
      <view class="btn grow" :class="{ disabled: busy }" hover-class="btn-hover" @click="save">保存</view>
    </view>
  </view>
  <view v-else class="empty">{{ problem || '加载中…' }}</view>
</template>

<style scoped>
.label {
  margin: 20rpx 0 12rpx;
  font-weight: 600;
}
.label:first-child {
  margin-top: 0;
}
.pick {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
}
.chip {
  padding: 8rpx 28rpx;
  border-radius: 999rpx;
  background: var(--fill);
  color: var(--text-2);
}
.chip.active {
  background: var(--brand-tint);
  color: var(--brand-2);
  font-weight: 600;
}
.count {
  margin-top: 8rpx;
  text-align: right;
}
</style>
