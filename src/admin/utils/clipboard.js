// 后台用：复制并弹 Element Plus 提示（商城那份用的是 Vant 的提示）
import { ElMessage } from 'element-plus'
import { writeClipboard } from '@/utils/writeClipboard'

export async function copy(text, tip = '已复制') {
  if (await writeClipboard(String(text ?? ''))) ElMessage.success(tip)
  else ElMessage.error('复制失败，请手动选中复制')
}
