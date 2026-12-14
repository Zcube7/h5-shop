import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { ERR } from '../src/api/errors.js'
import { demoFormValues } from '../src/utils/demoForm.js'
import { expectErr, setup, startService } from './helpers.js'

// 机密首图保留 PNG 原件，所有缩略图及其余原图使用 WebP。
const originalUrl = (code, num) => `./products/df-${code}/${num}.${code === 'secret' && num === '01' ? 'png' : 'webp'}`

function checkImage(url) {
  const file = readFileSync(resolve('public', url))
  if (url.endsWith('.png')) {
    expect(file.toString('hex', 0, 8), url).toBe('89504e470d0a1a0a')
    expect(file.toString('ascii', file.length - 8, file.length - 4), url).toBe('IEND')
    return
  }
  expect(file.toString('ascii', 0, 4), url).toBe('RIFF')
  expect(file.toString('ascii', 8, 12), url).toBe('WEBP')
  expect(file.readUInt32LE(4) + 8, url).toBe(file.length)
}

describe.each([
  { label: '机密', code: 'secret', count: 28, sizes: [10, 10, 8], sample: '01' },
  { label: '绝密', code: 'top', count: 37, sizes: [10, 10, 10, 7], sample: '31' },
  { label: '纵横巅峰赛', code: 'peak', count: 1, sizes: [1], sample: '01' },
  { label: '黑潮爆破', code: 'blast', count: 1, sizes: [1], sample: '01' },
  { label: '三三', code: 'trio', count: 1, sizes: [1], sample: '01' },
])('$label海报商品', ({ label, code, count, sizes, sample }) => {
  let env
  const categoryId = `df-${code}`
  const detail = (id) => env.shop('GET', '/goods/detail', { id })
  const order = (goods) => env.create(goods.id, goods.min, { form: demoFormValues(goods.form) })

  beforeEach(() => {
    env = setup({ catalog: 'new' })
  })

  it('按编号分页，每件商品使用独立缩略图和完整原图', () => {
    const pages = sizes.map((_, i) => env.shop('GET', '/goods/feed', { categoryId, page: i + 1, size: 10 }))
    expect(pages.map((p) => p.list.length)).toEqual(sizes)
    expect(pages.map((p) => p.hasMore)).toEqual(sizes.map((_, i) => i < sizes.length - 1))
    expect(pages[0].total).toBe(count)
    for (const [i, card] of pages.flatMap((p) => p.list).entries()) {
      const num = String(code === 'secret' && i >= 16 ? i + 2 : i + 1).padStart(2, '0')
      const thumb = `./products/${categoryId}/${num}-thumb.webp`
      const original = originalUrl(code, num)
      expect(card).toMatchObject({ id: `${code}-${num}`, categoryId, poster: true, price: null, image: { url: thumb } })
      expect(card.title.trim()).not.toBe('')
      const product = detail(card.id)
      expect(product.options.length).toBeGreaterThan(0)
      expect(product.options.every((o) => o.label && o.price > 0 && Number.isInteger(o.price))).toBe(true)
      expect(detail(card.id)).toMatchObject({ poster: true, price: null, sales: card.sales, images: [original] })
      checkImage(thumb)
      checkImage(original)
    }
  })

  it('多价位须选择档位，改标题保留原图，切换成单价后按新价格下单，开始服务才计销量', () => {
    const id = `${code}-${sample}`
    expectErr(() => order(detail(id)), ERR.STATE)
    const before = env.admin('GET', '/admin/goods/detail', { id })
    const original = before.images[0]
    expect(original.url).toBe(originalUrl(code, sample))
    // 绝密第 31 张超过旧版后台 10000 像素的上限。
    expect(original.h).toBeGreaterThan(code === 'top' ? 10000 : 0)
    expect(original.w).toBeGreaterThan(0)
    const title = `${label} · 自定义标题`
    const renamed = env.admin('POST', '/admin/goods/save', { ...before, title })
    expect(renamed.images[0]).toEqual(original)
    expect(detail(id)).toMatchObject({ title, price: null, poster: true, image: { url: before.image.url }, images: [original.url] })
    expectErr(() => order(detail(id)), ERR.STATE)

    env.admin('POST', '/admin/goods/save', { ...renamed, options: [], price: 2890 })
    const priced = detail(id)
    expect(priced).toMatchObject({ price: 2890, sales: before.sales, poster: true, images: [original.url] })
    const created = order(priced)
    expect(created).toMatchObject({ status: 'dispatching', offlineService: true, paidAt: null, amount: 2890 * priced.min })
    expectErr(() => env.pay(created.id), ERR.STATE)
    const cs = env.as('kefu1')
    const orderId = created.id
    const booster = env.read('staff').find((s) => priced.boosters.some((b) => b.id === s.id))
    expect(cs('POST', '/admin/orders/dispatch', { orderId, boosterIds: [booster.id] }).status).toBe('assigned')
    expect(env.as(booster.username)('POST', '/admin/booster/accept', { orderId }).status).toBe('awaitingStart')
    expect(detail(id).sales).toBe(before.sales)
    expect(startService(cs, orderId)).toMatchObject({ status: 'serving', startedAt: env.clock, paidAt: null })
    expect(detail(id).sales).toBe(before.sales + created.quantity)
  })

  it('后台不能将商品图改成指向目录外的相对路径', () => {
    const item = env.admin('GET', '/admin/goods/detail', { id: `${code}-01` })
    const image = { ...item.image, url: `./products/${categoryId}/../other.webp` }
    expectErr(() => env.admin('POST', '/admin/goods/save', { ...item, image }), ERR.BAD_REQUEST)
  })
})

it('同一张机密价目表默认只展示一次，后台保留另一份原图', () => {
  const env = setup({ catalog: 'new' })
  const backup = env.admin('GET', '/admin/goods/detail', { id: 'secret-17' })
  expect(backup.status).toBe('off')
  expect(backup.images[0].url).toBe('./products/df-secret/17.webp')
  checkImage(backup.images[0].url)
  checkImage(backup.image.url)
})

it('只上传一张长图时，封面按比例截取预览，详情与后台保留原图', () => {
  const env = setup({ catalog: 'new' })
  const item = env.admin('GET', '/admin/goods/detail', { id: 'secret-01' })
  const image = item.images[0]
  const saved = env.admin('POST', '/admin/goods/save', { ...item, image, images: [] })
  const detail = env.shop('GET', '/goods/detail', { id: item.id })
  expect(saved.image.h).toBe(image.h)
  expect(detail.images).toEqual([image.url])
  expect(detail.image.h).toBe(Math.round(image.w * 1.2))
})
