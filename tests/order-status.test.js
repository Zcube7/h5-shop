import { describe, expect, it, vi } from 'vitest'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import OrderCard from '../src/components/OrderCard.vue'
import OrderStatus from '../src/components/OrderStatus.vue'
import ServiceSteps from '../src/components/ServiceSteps.vue'
import { askRefundReason, finishRefundSheet, refundSheet } from '../src/composables/useRefundReason.js'

// Node 只渲染组件，不加载 Vant 自动引入的倒计时 CSS。
vi.mock('vant/es/count-down/style/index', () => ({}))
vi.mock('vant/es/button/style/index', () => ({}))
vi.mock('vue-router', () => ({ useRouter: () => ({}) }))

// 直接渲染买家端模板，防止状态机正确但页面误报退款或发货。
function header(status, deliverMode = 'service', extra = {}) {
  const order = { goods: { deliverMode }, status, ...extra }
  return renderToString(createSSRApp(OrderStatus, { order }))
}

function card(status, extra = {}, deliverMode = 'service') {
  const goods = { deliverMode, title: '演示商品', price: 3200, image: { url: 'demo.webp' } }
  const order = { goods, status, amount: 3200, quantity: 1, createdAt: 1, ...extra }
  return renderToString(createSSRApp(OrderCard, { order }))
}

describe('买家订单页', () => {
  it.each([
    ['dispatching', '正在为你安排打手', '客服派单'],
    ['assigned', '等待接单', '打手接单'],
    ['awaitingStart', '等待客服开始服务', '等待开始'],
    ['serving', '打手服务中', '打手服务'],
    ['confirming', '正在为你结单', '结单'],
  ])('%s 显示当前服务步骤，不提示退款或自动发货', async (status, title, step) => {
    const html = await header(status)
    expect(html).toContain(title)
    expect(html).not.toMatch(/款项已原路退回|发货|付款成功|支付|打手接单后开始服务/)
    const steps = await renderToString(createSSRApp(ServiceSteps, { status }))
    expect(steps.split('aria-current="step"')[1].split('</li>')[0]).toContain(step)
    expect(steps).toContain('结单')
    expect(steps + html + await card(status)).not.toMatch(/管理员|核对|报单/)
  })

  it('待派单能否取消以服务端为准，接齐后仍需等待客服开始', async () => {
    const order = { canCancel: true, offlineService: true }
    const submitted = await card('dispatching', order)
    expect(submitted).toContain('待安排')
    expect(submitted).toContain('取消订单')
    expect(submitted).not.toMatch(/支付|申请售后|实付/)
    expect(await card('dispatching', { canCancel: false })).not.toContain('取消订单')
    expect(await header('dispatching', 'service', { ...order, releasedAt: 1 })).toContain('已开放打手报名')
    expect(await header('awaitingStart', 'service', order)).toContain('线下结算')
    const ready = await card('awaitingStart', { paidAt: 1 })
    expect(ready).toContain('订单金额')
    expect(ready).not.toMatch(/取消订单|实付|去支付|申请售后/)
    expect(await card('serving', { canRefund: true })).toContain('申请售后')
    expect(await card('pending', {}, 'card')).toContain('去支付')
  })

  it('区分服务完成、人工发货和自动交付', async () => {
    expect(await header('completed')).toContain('已结单，如有疑问请联系客服。')
    expect(await header('completed')).not.toContain('发货')
    expect(await header('completed', 'manual')).toContain('商家已发货')
    for (const mode of ['card', 'fixed']) expect(await header('completed', mode)).toContain('已自动发货')
  })

  it('服务售后由客服线下处理，已完成的服务不显示暂停，普通商品保持原退款提示', async () => {
    const html = await header('refunding', 'service', { refundFrom: 'serving' })
    expect(html).toContain('服务流程已暂停')
    expect(html).not.toContain('已原路退回')
    expect(await header('refunding', 'service', { refundFrom: 'completed' })).not.toContain('暂停')
    expect(await header('refunded')).toContain('客服线下处理')
    expect(await header('refunded')).not.toMatch(/原路退回|已退款/)
    expect(await header('refunded', 'card')).toContain('款项已原路退回')
    const request = askRefundReason({ status: 'completed', goods: { deliverMode: 'service' } })
    expect(refundSheet.tip).toContain('线下处理')
    expect(refundSheet.tip).not.toContain('原路退回')
    finishRefundSheet(null)
    await request
  })
})
