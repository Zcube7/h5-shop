<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { showToast } from 'vant'
import UserAvatar from '@/components/UserAvatar.vue'
import { AVATAR_COLORS } from '@/constants/user'
import { useUserStore } from '@/stores/user'
import { REAL_BACKEND } from '@/config'
import { compressImage } from '@/admin/utils/file'
import { goBack } from '@/utils/nav'
import { avatarUploadPatch, safeKookAvatar } from '@/utils/kookAvatar'

const router = useRouter()
const user = useUserStore()

const form = reactive({ nickname: '', avatarColor: AVATAR_COLORS[0], phone: '', email: '', bio: '' })
const ready = ref(false)
const saving = ref(false)
const editedAvatar = ref(null)
const localAvatar = computed(() => editedAvatar.value ?? user.profile?.avatar ?? '')
const kookAvatar = computed(() => safeKookAvatar(user.profile?.kookAvatar))
const upload = ref(null)
const compressing = ref(false)

async function pickAvatar(event) {
  const file = event.target.files?.[0]
  if (!file || saving.value || compressing.value) return
  event.target.value = ''
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return showToast('请选择 JPG、PNG 或 WebP 图片')
  compressing.value = true
  try {
    const { url } = await compressImage(file, { square: true, maxW: 320 })
    if (url.length > 200_000) return showToast('头像压缩后仍过大，请换一张图片')
    editedAvatar.value = url
  } catch (err) {
    showToast(err.message || '图片读取失败')
  } finally {
    compressing.value = false
  }
}

onMounted(async () => {
  const p = user.profile || (await user.fetch().catch(() => null))
  if (p) Object.assign(form, { nickname: p.nickname, avatarColor: p.avatarColor, phone: p.phone, email: p.email, bio: p.bio })
  ready.value = true
})

// 前端只做格式提示，服务端会再校验一次
const rules = {
  nickname: [{ required: true, message: '请填写昵称' }],
  phone: [{ validator: (v) => !v || /^1\d{10}$/.test(v), message: '手机号格式不正确' }],
  email: [{ validator: (v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), message: '邮箱格式不正确' }],
}

async function onSubmit() {
  if (saving.value || compressing.value) return
  saving.value = true
  try {
    await user.update({ ...form, ...avatarUploadPatch(editedAvatar.value) })
    showToast('已保存')
    goBack(router, '/mine')
  } catch {
    /* request 已弹提示 */
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div>
    <van-nav-bar title="个人信息" left-arrow fixed placeholder @click-left="goBack(router, '/mine')" />

    <template v-if="ready">
      <div class="card avatar-card">
        <UserAvatar :name="form.nickname" :color="form.avatarColor" :size="72" :src="localAvatar" :kook-avatar="kookAvatar" />
        <template v-if="REAL_BACKEND">
          <input ref="upload" type="file" hidden accept="image/png,image/jpeg,image/webp" @change="pickAvatar" />
          <div class="avatar-actions">
            <van-button size="small" round plain type="primary" :loading="compressing" :disabled="saving" @click="upload.click()">{{ localAvatar ? '更换头像' : '上传头像' }}</van-button>
            <van-button v-if="localAvatar" size="small" round :disabled="saving || compressing" @click="editedAvatar = ''">{{ kookAvatar ? '改用 KOOK 头像' : '恢复默认' }}</van-button>
          </div>
          <div class="muted tip">支持 JPG、PNG、WebP，自动居中裁成正方形</div>
        </template>
        <div v-if="!localAvatar" class="swatches">
          <span
            v-for="c in AVATAR_COLORS"
            :key="c"
            class="swatch"
            :class="{ on: c === form.avatarColor }"
            :style="{ background: c }"
            @click="form.avatarColor = c"
          />
        </div>
        <div v-if="!localAvatar" class="muted tip">
          {{ kookAvatar ? '默认使用 KOOK 头像。加载失败时，昵称首字会使用上面选的底色。' : '头像用昵称首字显示，点上面的颜色换底色' }}
        </div>
      </div>

      <van-form @submit="onSubmit">
        <van-cell-group inset>
          <van-cell v-if="REAL_BACKEND" title="用户名" :value="user.account?.username" />
          <van-field v-model.trim="form.nickname" name="nickname" label="昵称" placeholder="1~12 个字" maxlength="12" :rules="rules.nickname" />
          <van-field v-model.trim="form.phone" name="phone" type="tel" label="手机号" placeholder="选填" maxlength="11" :rules="rules.phone" />
          <van-field v-model.trim="form.email" name="email" label="邮箱" placeholder="选填" :rules="rules.email" />
          <van-field
            v-model="form.bio"
            name="bio"
            type="textarea"
            label="个性签名"
            placeholder="选填"
            rows="2"
            autosize
            maxlength="50"
            show-word-limit
          />
          <van-cell title="用户 ID" :value="user.profile?.id" />
        </van-cell-group>
        <div class="submit">
          <van-button round block type="primary" native-type="submit" :disabled="compressing" :loading="saving">保存</van-button>
        </div>
      </van-form>
    </template>
    <van-loading v-else class="state" vertical>加载中...</van-loading>
  </div>
</template>

<style scoped>
.avatar-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 20px 12px 14px;
}
.avatar-actions, .swatches {
  display: flex;
  gap: 12px;
  margin-top: 14px;
}
.swatch {
  width: 26px;
  height: 26px;
  border: 3px solid #fff;
  border-radius: 50%;
  box-shadow: 0 0 0 1px #ebedf0;
}
.swatch.on {
  box-shadow: 0 0 0 2px var(--text-1);
}
.tip {
  margin-top: 10px;
  font-size: 12px;
  text-align: center;
}
.submit {
  margin: 24px 16px;
}
.state {
  padding: 80px 0;
}
</style>
