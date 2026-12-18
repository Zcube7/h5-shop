import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { describe, expect, it } from 'vitest'
import UserAvatar from '../src/components/UserAvatar.vue'
import { avatarSources, avatarUploadPatch, safeKookAvatar } from '../src/utils/kookAvatar.js'

const local = '/api/files/a35f6141-5b86-4cd7-a4fe-4c155b35c83f'
const remote = 'https://img.kookapp.cn/assets/avatar.png?x=1&sig=a%2Bb'
const preview = 'data:image/jpeg;base64,/9j/AA=='

describe('KOOK 头像', () => {
  it('保留合法链接的原始签名、大小写和显式标准端口', () => {
    for (const url of [remote, 'https://IMG.kookapp.cn:443/avatars/1.webp']) {
      expect(safeKookAvatar(url)).toBe(url)
    }
  })

  it('拒绝外域、账号密码、非标准端口及浏览器会自动修正的畸形地址', () => {
    for (const url of [
      null, undefined, {}, [remote], '', local, preview,
      'http://img.kookapp.cn/a', '//img.kookapp.cn/a', 'https://img.kookapp.cn:8443/a',
      'https://img.kookapp.cn.bad.example/a', 'https://other.img.kookapp.cn/a',
      'https://img.kookapp.cn@bad.example/a', 'https://bad.example@img.kookapp.cn/a',
      'https://:password@img.kookapp.cn/a', 'https://user:pass@img.kookapp.cn/a',
      'https://@img.kookapp.cn/a', 'https://img.kookapp.cn\\@bad.example/a',
      'https://img.ko\nokapp.cn/a', 'https://img.kookapp.cn/a\r\n', ' https://img.kookapp.cn/a',
    ]) expect(safeKookAvatar(url)).toBe('')
  })

  it('头像候选按上传、KOOK 排序，预览接受本地压缩图片，两个字段不能互相代用', () => {
    expect(avatarSources(local, remote)).toEqual([local, remote])
    expect(avatarSources(preview, remote)).toEqual([preview, remote])
    expect(avatarSources('', remote)).toEqual([remote])
    expect(avatarSources(local, 'https://other.example/a')).toEqual([local])
    expect(avatarSources(remote, local)).toEqual([])
    expect(avatarSources('/api/files/../other', 'data:image/png;base64,QQ==')).toEqual([])
    expect(avatarSources('data:image/svg+xml;base64,PHN2Zy8+', null)).toEqual([])
  })

  it('保存只提交新上传或移除的头像，不能回写 KOOK 或预览地址', () => {
    expect(avatarUploadPatch(preview)).toEqual({ avatar: preview })
    expect(avatarUploadPatch('')).toEqual({ avatar: '' })
    for (const value of [null, undefined, local, remote, [preview], 'data:image/png;base64,%%%']) {
      expect(avatarUploadPatch(value)).toEqual({})
    }
  })

  it('个人页渲染先选本地头像，移除后预览 KOOK 图，缺图时安全显示首字', async () => {
    const render = (src, kookAvatar) => renderToString(createSSRApp(UserAvatar, {
      src, kookAvatar, name: ' 🌟顾客', size: 60, color: '#1989fa',
    }))
    const uploaded = await render(local, remote)
    expect(uploaded).toContain('src="' + local + '"')
    expect(uploaded).not.toContain('img.kookapp.cn')
    const synced = await render('', remote)
    expect(synced).toContain('src="https://img.kookapp.cn/assets/avatar.png?x=1&amp;sig=a%2Bb"')
    expect(synced).toContain('referrerpolicy="no-referrer"')
    const fallback = await render('', 'https://other.example/a')
    expect(fallback).not.toContain('<img')
    expect(fallback).toContain('>🌟</span>')
    expect(fallback).toContain('width:60px')
    expect(fallback).toContain('background-color:#1989fa')
  })
})
