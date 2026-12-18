<script setup>
// VIP 小家庭：固定一批常用的打手。第一次要选满两人，之后按等级解锁的名额分批添加；确认后不能更换。
import { computed, ref } from 'vue'
import { onLoad, onPullDownRefresh } from '@dcloudio/uni-app'
import { FAMILY_FIRST_PICK } from '@shared/constants/vip.js'
import { buyer } from '../../api/index.js'
import { lost } from '../../route.js'
import { publicUrl } from '../../utils/image.js'
import { confirm, toast } from '../../utils/ui.js'
import { familyNote } from '../vip.js'

const family = ref(null)
const problem = ref('')
const picking = ref(false)
const search = ref('')
const picked = ref([])
const saving = ref(false)

const members = computed(() => family.value.members)
const first = computed(() => !members.value.length)
const canChoose = computed(() => family.value.eligible && family.value.remaining > 0)
const maximum = computed(() => (first.value ? FAMILY_FIRST_PICK : family.value.remaining))
const candidates = computed(() => family.value.candidates)
const results = computed(() => {
  const keyword = search.value.trim().toLowerCase()
  return candidates.value.filter((b) => b.name.toLowerCase().includes(keyword))
})
const chosen = computed(() => picked.value.map((id) => candidates.value.find((b) => b.id === id)).filter(Boolean))
const canSave = computed(() => canChoose.value && chosen.value.length >= (first.value ? FAMILY_FIRST_PICK : 1) &&
  chosen.value.length <= maximum.value && chosen.value.filter((b) => !b.inFamily).length <= family.value.free)
const avatarOf = (b) => publicUrl(b.avatar || b.kookAvatar)

function accept(latest) {
  family.value = latest
  problem.value = ''
  if (!canChoose.value) picking.value = false
  picked.value = picked.value.filter((id) => latest.candidates.some((b) => b.id === id))
}

async function load() {
  try {
    accept(await buyer.family())
  } catch (error) {
    if (!lost(error) && !family.value) problem.value = error.message
  } finally {
    uni.stopPullDownRefresh()
  }
}
onLoad(load)
onPullDownRefresh(load)

function start() {
  search.value = ''
  picked.value = []
  picking.value = true
}

function toggle(b) {
  if (saving.value) return
  if (picked.value.includes(b.id)) {
    picked.value = picked.value.filter((id) => id !== b.id)
    return
  }
  if (chosen.value.length >= maximum.value) return toast(`本次最多选择 ${maximum.value} 人`)
  if (!b.inFamily && chosen.value.filter((m) => !m.inFamily).length >= family.value.free) {
    return toast('其余名额已有登记，请从已登记的打手中选择')
  }
  picked.value.push(b.id)
}

async function submit() {
  if (!canSave.value || saving.value) return
  const ids = [...picked.value]
  const names = chosen.value.map((b) => b.name).join('、')
  const sure = await confirm({
    title: `确认固定这 ${ids.length} 名打手？`, content: names + '\n\n名单将同步给客服，确认后不可更换。', confirmText: '确认固定', cancelText: '再选选',
  })
  if (!sure || saving.value) return
  saving.value = true
  try {
    accept(await buyer.lockFamily(ids))
    picking.value = false
    picked.value = []
    toast('名单已固定，已同步给客服')
  } catch (error) {
    if (lost(error)) return
    toast(error)
    // 资格或可选名单可能已经变了，重新取一次。
    await load()
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <view v-if="family" :class="{ 'above-bar': picking }">
    <view class="card">
      <view class="row">
        <view class="title">VIP 小家庭</view>
        <text v-if="!canChoose" class="tag gray">{{ first ? (family.disabled ? '暂不可用' : 'VIP1 解锁') : '已固定' }}</text>
      </view>
      <view class="muted note">{{ familyNote(family) }}</view>
      <view v-for="b in members" :key="b.id" class="person">
        <view class="avatar">
          <image v-if="avatarOf(b)" :src="avatarOf(b)" mode="aspectFill" />
          <text v-else>{{ b.name.slice(0, 1) }}</text>
        </view>
        <view class="grow">
          <view class="strong ellipsis">{{ b.name }}</view>
          <view class="muted">{{ b.active ? b.rank || '已固定' : '暂不可用' }}</view>
        </view>
      </view>
      <view v-if="canChoose && !picking" class="btn choose" hover-class="btn-hover" @click="start">{{ first ? '选择打手' : '添加打手' }}</view>
    </view>

    <view v-if="picking" class="card">
      <view class="title">{{ first ? '选择小家庭打手' : '添加小家庭成员' }}</view>
      <view class="muted note">{{ first ? '首次请选择 2 人' : maximum === 1 ? '还可添加 1 人' : '本次最多添加 ' + maximum + ' 人' }}，确认后不可更换。</view>
      <view v-if="family.free < family.remaining" class="muted">已登记的打手可直接选，新增打手还可选 {{ family.free }} 人。</view>
      <input v-model="search" class="field search" placeholder="搜索打手昵称" maxlength="20" />
      <view v-if="!candidates.length" class="empty">暂时没有可添加的打手，剩余名额会保留。</view>
      <view v-else-if="!results.length" class="empty">没有匹配的打手</view>
      <view v-for="b in results" :key="b.id" class="person" :class="{ on: picked.includes(b.id) }" @click="toggle(b)">
        <view class="avatar">
          <image v-if="avatarOf(b)" :src="avatarOf(b)" mode="aspectFill" />
          <text v-else>{{ b.name.slice(0, 1) }}</text>
        </view>
        <view class="grow">
          <view class="strong ellipsis">
            {{ b.name }}<text v-if="b.rank" class="tag mark">{{ b.rank }}</text><text v-if="b.inFamily" class="tag green mark">已登记</text>
          </view>
          <view class="muted ellipsis">{{ b.games.join(' · ') || '三角洲行动' }}</view>
        </view>
        <view class="check">{{ picked.includes(b.id) ? '✓' : '' }}</view>
      </view>
    </view>

    <view v-if="picking" class="bar">
      <view class="btn plain" hover-class="btn-hover" @click="picking = false">取消</view>
      <view class="btn grow" :class="{ disabled: !canSave || saving }" hover-class="btn-hover" @click="submit">确认选择（{{ picked.length }} / {{ maximum }}）</view>
    </view>
  </view>
  <view v-else class="empty">{{ problem || '加载中…' }}</view>
</template>

<style scoped>
.note {
  margin: 8rpx 0 12rpx;
}
.person {
  display: flex;
  align-items: center;
  gap: 20rpx;
  padding: 16rpx 0;
}
.choose {
  margin-top: 20rpx;
}
.search {
  margin-top: 20rpx;
}
.mark {
  margin-left: 12rpx;
  font-weight: 400;
}
.check {
  flex: none;
  box-sizing: border-box;
  width: 44rpx;
  height: 44rpx;
  border: 2rpx solid var(--text-3);
  border-radius: 50%;
  color: #fff;
  font-size: 26rpx;
  line-height: 40rpx;
  text-align: center;
}
.person.on .check {
  border-color: var(--brand);
  background: var(--brand);
}
</style>
