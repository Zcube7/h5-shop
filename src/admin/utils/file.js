// 文件相关：下载 CSV、读文本文件、上传图片前压缩

/** 把文字存成文件下载（CSV 由接口生成，已带 BOM，Excel 直接打开不乱码） */
export function saveText(filename, text, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const readText = (file) => file.text()

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('图片读取失败，换一张试试'))
    img.src = src
  })
}

/**
 * 上传图片前在浏览器里压缩：宽度缩到 maxW 以内，转成 JPEG data URL。
 * 假数据模式下图片存在 localStorage（约 5MB 上限），所以要尽量小。
 * @returns {Promise<{url: string, w: number, h: number}>}
 */
export async function compressImage(file, { maxW = 750, quality = 0.82 } = {}) {
  if (!file.type.startsWith('image/')) throw new Error('请选择图片文件')
  const src = URL.createObjectURL(file)
  try {
    const img = await loadImage(src)
    const scale = Math.min(1, maxW / img.naturalWidth)
    const w = Math.max(1, Math.round(img.naturalWidth * scale))
    const h = Math.max(1, Math.round(img.naturalHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff' // 透明背景的 PNG 转 JPEG 时垫白底
    ctx.fillRect(0, 0, w, h)
    ctx.drawImage(img, 0, 0, w, h)
    return { url: canvas.toDataURL('image/jpeg', quality), w, h }
  } finally {
    URL.revokeObjectURL(src)
  }
}
