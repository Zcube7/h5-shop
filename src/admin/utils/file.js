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
 * 上传图片前按原比例缩放。海报使用 WebP，超长图也要符合画布和接口上限。
 * 假数据模式下图片存在 localStorage（约 5MB 上限），所以要尽量小。
 * @returns {Promise<{url: string, w: number, h: number}>}
 */
export async function compressImage(file, { poster = false, square = false, maxW = poster ? 1200 : 750, quality = 0.84 } = {}) {
  if (!file.type.startsWith('image/')) throw new Error('请选择图片文件')
  const src = URL.createObjectURL(file)
  try {
    const img = await loadImage(src)
    const side = Math.min(img.naturalWidth, img.naturalHeight)
    const width = square ? side : img.naturalWidth
    const height = square ? side : img.naturalHeight
    if (!width || !height) throw new Error('图片尺寸无效')
    let scale = Math.min(1, maxW / width, 16383 / height, Math.sqrt(16000000 / (width * height)))
    const canvas = document.createElement('canvas')
    for (let attempt = 0; attempt < 4; attempt++) {
      const w = Math.max(1, Math.round(width * scale))
      const h = Math.max(1, Math.round(height * scale))
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('浏览器无法处理该图片，请缩小后重试')
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, w, h)
      ctx.drawImage(img, (img.naturalWidth - width) / 2, (img.naturalHeight - height) / 2, width, height, 0, 0, w, h)
      const url = canvas.toDataURL(poster ? 'image/webp' : 'image/jpeg', quality - attempt * 0.04)
      if (url.startsWith('data:image/') && url.length <= 2_000_000) return { url, w, h }
      scale *= 0.8
    }
    throw new Error('图片过大，请拆分为多张详情图后上传')
  } finally {
    URL.revokeObjectURL(src)
  }
}
