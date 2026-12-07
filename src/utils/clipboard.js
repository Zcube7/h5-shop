import { showToast } from 'vant'
import { writeClipboard } from './writeClipboard'

/** 商城用：复制并弹 Vant 提示 */
export async function copyText(text, tip = '已复制') {
  showToast((await writeClipboard(text)) ? tip : '复制失败，请长按手动复制')
}
