// 回链只接受商城内部地址。表单内容、联系方式和恢复码不进入 URL。
export function loginFor(redirect = '/mine') {
  return { name: 'BuyerLogin', query: { redirect } }
}

export function returnToShop(router, redirect) {
  if (typeof redirect !== 'string' || !/^\/(?![\\/])/.test(redirect)) return '/mine'
  const target = router.resolve(redirect)
  if (!target.name || target.name === 'BuyerLogin') return '/mine'
  const query = {}
  for (const key of ['book', 'booster', 'status', 'goodsId', 'qty', 'cid']) {
    const value = target.query[key]
    if (typeof value === 'string') query[key] = value
  }
  return { name: target.name, params: target.params, query }
}

export function requiresBuyer(route) {
  return route.meta.buyer || (route.name === 'GoodsDetail' && route.query.book === '1')
}
