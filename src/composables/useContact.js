import { showDialog } from 'vant'
import { useShopStore } from '@/stores/shop'
import { copyText } from '@/utils/clipboard'

/** 「联系客服」：弹出店铺设置里填的联系方式，可一键复制 */
export function useContact() {
  const shop = useShopStore()

  async function showContact() {
    if (!shop.loaded) await shop.fetch()
    const contact = shop.info.contact
    if (!contact) {
      showDialog({ title: '联系客服', message: '店家还没有留联系方式' })
      return
    }
    showDialog({ title: '联系客服', message: contact, confirmButtonText: '复制', showCancelButton: true, cancelButtonText: '关闭' })
      .then(() => copyText(contact, '已复制'))
      .catch(() => {})
  }

  return { showContact }
}
