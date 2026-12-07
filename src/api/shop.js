import { get } from './request'

/** 店铺信息：{ shopName, contact, notice, refundEnabled, refundDays }（后台「设置」里改） */
export const getShopInfo = () => get('/shop/info', undefined, { silent: true })
