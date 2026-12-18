<script setup>
// 固排：两名打手固定搭档。一人发邀请，对方接受后生效；抢单大厅里可以一起报名。
import { computed, ref } from 'vue'
import { onPullDownRefresh } from '@dcloudio/uni-app'
import { booster } from '../../api/index.js'
import { lost } from '../../route.js'
import { useLive } from '../../utils/live.js'
import { confirm, toast } from '../../utils/ui.js'
import Person from '../../components/Person.vue'

const data = ref(null)
const problem = ref('')
const keyword = ref('')
const busy = ref(false)
const candidates = computed(() => {
  const query = keyword.value.trim().toLowerCase()
  return (data.value?.candidates || []).filter((person) => !query || person.name.toLowerCase().includes(query))
})

async function load(quiet = false) {
  if (quiet && busy.value) return
  try {
    data.value = await booster.partner()
    problem.value = ''
  } catch (error) {
    if (lost(error)) return
    if (!quiet || !data.value) problem.value = error.message
  }
}
useLive(load)
onPullDownRefresh(async () => {
  await load()
  uni.stopPullDownRefresh()
})

// 每个操作都返回最新的固排状态；失败多半是对方刚好也操作了，提示后刷新。
async function run(call, done, ask) {
  if (busy.value) return
  busy.value = true
  try {
    if (ask && !(await confirm(ask))) return
    data.value = await call()
    toast(done)
  } catch (error) {
    if (lost(error)) return
    toast(error)
    load()
  } finally {
    busy.value = false
  }
}

const invite = (p) => run(() => booster.invite(p.id), '邀请已发出', { title: '邀请固排', content: `邀请 ${p.name} 成为你的固排？对方接受后生效。`, confirmText: '发出邀请' })
const accept = (p) => run(() => booster.respond(p.id, true), '已成为固排', { title: '接受邀请', content: `和 ${p.name} 成为固排？你们收到和发出的其他邀请会一并作废。`, confirmText: '接受' })
const reject = (p) => run(() => booster.respond(p.id, false), '已拒绝邀请')
const cancel = (p) => run(() => booster.cancelInvite(p.id), '邀请已撤回')
const unbind = (p) => run(() => booster.unbindPartner(p.id), '已解除固排', { title: '解除固排', content: `解除和 ${p.name} 的固排？你们一起报名、还没派出的订单会一并撤回报名。`, confirmText: '解除' })
</script>

<template>
  <view v-if="data">
    <view v-if="data.partner" class="card">
      <view class="title">我的固排</view>
      <Person :person="data.partner" />
      <view class="btn danger" :class="{ disabled: busy }" hover-class="btn-hover" @click="unbind(data.partner)">解除固排</view>
    </view>
    <template v-else>
      <view v-if="data.incoming.length" class="card">
        <view class="title">收到的邀请<text class="count">{{ data.incoming.length }}</text></view>
        <Person v-for="p in data.incoming" :key="p.id" :person="p">
          <view class="btn small plain" :class="{ disabled: busy }" hover-class="btn-hover" @click="reject(p)">拒绝</view>
          <view class="btn small" :class="{ disabled: busy }" hover-class="btn-hover" @click="accept(p)">接受</view>
        </Person>
      </view>
      <view v-if="data.outgoing.length" class="card">
        <view class="title">我发出的邀请<text class="count">{{ data.outgoing.length }}</text></view>
        <Person v-for="p in data.outgoing" :key="p.id" :person="p" caption="等待对方回应 · ">
          <view class="btn small plain" :class="{ disabled: busy }" hover-class="btn-hover" @click="cancel(p)">撤回</view>
        </Person>
      </view>
      <view class="card">
        <view class="title">可邀请的打手<text class="count">{{ data.candidates.length }}</text></view>
        <input v-model="keyword" class="field search" placeholder="搜索打手昵称" />
        <view v-if="!candidates.length" class="muted none">{{ keyword ? '没有匹配的打手' : '暂时没有可邀请的打手' }}</view>
        <Person v-for="p in candidates" :key="p.id" :person="p">
          <view class="btn small" :class="{ disabled: busy }" hover-class="btn-hover" @click="invite(p)">邀请</view>
        </Person>
      </view>
    </template>
  </view>
  <view v-else class="empty">{{ problem || '加载中…' }}</view>
</template>

<style scoped>
.count {
  margin-left: 12rpx;
  color: var(--text-3);
  font-size: 24rpx;
  font-weight: 400;
}
.search {
  margin: 20rpx 0 4rpx;
}
.none {
  padding: 32rpx 0;
  text-align: center;
}
.btn.danger {
  margin-top: 12rpx;
}
</style>
