import { get } from './request'

/** 首页轮播：[{ id, title, image, link: { type: 'goods'|'category', id } }] */
export const getBanners = (opts) => get('/banners', undefined, opts)

/** 可见玩法。name 为完整路径，label 为玩法简称。 */
export const getCategories = (opts) => get('/categories', undefined, opts)

/** 选人列表，包含忙碌及休息中的打手，空闲优先。 */
export const getBoosters = (opts) => get('/boosters', undefined, opts)

/**
 * 商品流（分页）。可按板块或末级玩法选取，指定打手时仅返回其当前可接的真人服务。
 * @returns {Promise<{list: any[], page: number, size: number, total: number, hasMore: boolean}>}
 */
export const getGoodsFeed = ({ categoryId, sectionId, boosterId, page = 1, size = 10 } = {}, opts) =>
  get('/goods/feed', { categoryId, sectionId, boosterId, page, size }, opts)

/** 商品详情 */
export const getGoodsDetail = (id, opts) => get('/goods/detail', { id }, opts)
