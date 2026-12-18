<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { showConfirmDialog, showToast } from 'vant'
import UserAvatar from '@/components/UserAvatar.vue'
import { getOrderCounts } from '@/api/order'
import { resetMockData } from '@/api/user'
import { useContact } from '@/composables/useContact'
import { REAL_BACKEND, USE_MOCK } from '@/config'
import { useLiveRefresh } from '@/composables/useLiveRefresh'
import { loginFor } from '@/router/buyer'
import { useShopStore } from '@/stores/shop'
import { useUserStore } from '@/stores/user'
import { formatPrice, maskPhone } from '@/utils/format'

const router = useRouter()
const user = useUserStore()
const shop = useShopStore()
const { showContact } = useContact()
const profile = computed(() => user.profile)
const vip = computed(() => profile.value?.vip)
const counts = ref({ pending: 0, ongoing: 0, refunding: 0 })

async function refresh(silent = false) {
  if (user.guest) return
  const [, c] = await Promise.all([user.fetch({ silent }).catch(() => null), getOrderCounts().catch(() => null)])
  if (c) counts.value = c
}
onMounted(refresh)
useLiveRefresh(() => refresh(true))

async function signOut() {
  try {
    await showConfirmDialog({ title: '退出登录', message: '退出后需要重新登录才能查看订单。', confirmButtonText: '退出' })
    await user.signOut()
    showToast('已退出登录')
  } catch {
    // 取消或退出失败时保留当前页面。
  }
}

const badge = (n) => (n > 0 ? n : undefined)

// 当前等级到下一级走了多少（0~1）；最高等级不显示进度条
const vipRatio = computed(() => {
  const v = vip.value
  if (!v?.nextLevel) return null
  const from = v.level > 0 ? v.thresholds[v.level - 1] : 0
  const to = v.thresholds[v.level]
  return to > from ? Math.min(1, Math.max(0, (v.spent - from) / (to - from))) : 0
})

async function onReset() {
  try {
    await showConfirmDialog({
      title: '重置演示数据',
      message: '会恢复全部初始演示数据：你的订单和个人信息、后台改过的商品和设置都会还原，确定吗？',
    })
  } catch {
    return
  }
  await resetMockData()
  await Promise.all([refresh(), shop.fetch()])
  showToast('已重置')
}

// 管理后台是同一个项目里的另一个页面（admin.html），和商城共用本机的假数据
const openAdmin = () => window.open('./admin.html', '_blank')
</script>

<template>
  <div class="tab-page mine">
    <router-link v-if="user.guest" class="head" :to="loginFor()">
      <UserAvatar name="访客" :size="60" />
      <div class="who">
        <div class="name">登录 / 注册</div>
        <div class="meta">登录后下单、查看进度和会员等级</div>
      </div>
      <van-icon name="arrow" class="arrow" />
    </router-link>
    <div v-else class="head" @click="router.push('/mine/profile')">
      <UserAvatar :name="profile?.nickname || user.account?.nickname || ''" :size="60"
        :src="profile?.avatar" :kook-avatar="profile?.kookAvatar" :color="profile?.avatarColor" />
      <div class="who">
        <div class="name">{{ profile?.nickname || user.account?.nickname || '加载中…' }}</div>
        <div v-if="REAL_BACKEND" class="meta">账号 {{ user.account?.username }} · ID {{ user.account?.id }}</div>
        <div v-else class="meta">
          ID {{ profile?.id }} · {{ profile?.phone ? maskPhone(profile.phone) : '未绑定手机' }}
        </div>
        <div v-if="profile?.bio" class="bio">{{ profile.bio }}</div>
      </div>
      <van-icon name="arrow" class="arrow" />
    </div>

    <router-link to="/mine/vip" class="card vip">
      <div class="vip-head">
        <van-icon name="gem-o" size="20" />
        <strong>VIP 权益</strong>
        <span v-if="vip" class="vip-chip">{{ vip.name }}</span>
        <span class="vip-link">查看权益 <van-icon name="arrow" /></span>
      </div>
      <template v-if="vip">
        <div v-if="vip.level && vip.perk" class="perk">{{ vip.perk }}</div>
        <div v-if="vipRatio !== null" class="vip-bar"><i :style="{ width: `${vipRatio * 100}%` }" /></div>
        <span v-if="vip.nextLevel">再消费 ¥{{ formatPrice(vip.need) }} 升至 {{ vip.nextName }}</span>
        <span v-else>已是最高等级</span>
      </template>
    </router-link>

    <div class="card orders">
      <div class="orders-head">
        <span class="card-title">我的订单</span>
        <span class="all" @click="router.push('/orders')">全部订单 <van-icon name="arrow" /></span>
      </div>
      <van-grid :border="false" :column-num="counts.pending ? 4 : 3">
        <van-grid-item v-if="counts.pending" icon="pending-payment" text="待付款" :badge="badge(counts.pending)" to="/orders?status=pending" />
        <van-grid-item icon="clock-o" text="进行中" :badge="badge(counts.ongoing)" to="/orders?status=ongoing" />
        <van-grid-item icon="passed" text="已完成" to="/orders?status=completed" />
        <van-grid-item icon="after-sale" text="售后" :badge="badge(counts.refunding)" to="/orders?status=aftersale" />
      </van-grid>
    </div>

    <van-cell-group inset class="menu">
      <van-cell v-if="!user.guest" title="个人信息" icon="contact-o" is-link to="/mine/profile" />
      <van-cell v-if="user.account" title="账号安全" icon="shield-o" value="密码与恢复码" is-link to="/mine/security" />
      <van-cell title="联系客服" icon="service-o" is-link @click="showContact" />
      <van-cell v-if="user.account" title="退出登录" icon="revoke" clickable @click="signOut" />
    </van-cell-group>

    <van-cell-group v-if="USE_MOCK" inset class="menu">
      <van-cell title="管理后台（演示）" icon="setting-o" label="账号 admin，密码 admin123" is-link @click="openAdmin" />
      <van-cell title="重置演示数据" icon="replay" is-link @click="onReset" />
    </van-cell-group>

    <p v-if="!REAL_BACKEND" class="foot">演示版 v0.2 · 数据只保存在本机浏览器</p>
  </div>
</template>

<style scoped>
.head {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 28px 18px 40px;
  color: #fff;
  background: linear-gradient(135deg, var(--brand), var(--brand-2));
}
.who {
  flex: 1;
  min-width: 0;
}
.name {
  font-size: 19px;
  font-weight: 600;
}
.meta {
  margin-top: 4px;
  font-size: 12px;
  opacity: 0.88;
}
.bio {
  margin-top: 4px;
  overflow: hidden;
  font-size: 12px;
  white-space: nowrap;
  text-overflow: ellipsis;
  opacity: 0.88;
}
.vip {
  display: block;
  position: relative;
  margin-top: -24px;
  padding: 14px 16px;
  background: linear-gradient(112deg, #292746, #53499a);
  color: #e4e1ff;
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.vip-head {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #fff;
}
.vip-head strong {
  font-size: 16px;
}
.vip-chip {
  padding: 0 8px;
  font-weight: 700;
  line-height: 20px;
  color: #353257;
  background: #dfdaff;
  border-radius: 5px;
}
.vip-link {
  margin-left: auto;
}
.perk {
  margin: 8px 0 4px;
  font-size: 13px;
  color: #fff;
}
.vip-bar {
  height: 4px;
  margin: 12px 0 6px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.3);
  border-radius: 2px;
}
.vip-bar i {
  display: block;
  height: 100%;
  background: #fff;
  border-radius: 2px;
}
.arrow {
  opacity: 0.8;
}
.orders {
  padding: 12px 4px 4px;
}
.orders-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 8px;
}
.orders-head .card-title {
  margin: 0;
}
.all {
  font-size: 12px;
  color: var(--text-3);
}
.menu {
  margin-top: 10px;
}
.foot {
  margin: 24px 0;
  font-size: 12px;
  text-align: center;
  color: var(--text-3);
}
</style>
