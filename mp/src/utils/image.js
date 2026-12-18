// 图片：拼地址、下载要登录才能看的图、选图并压成后端接受的格式。
import { API_BASE } from '../config.js'
import { api } from '../api/index.js'

/** 商品图、头像这类公开图片的完整地址。接口里的 image 可能是地址，也可能是 { url }；
 * 仓库自带的商品图是相对地址（./products/…），上传的图是 /api/files/…。 */
export function publicUrl(image) {
  const url = typeof image === 'string' ? image : image?.url
  if (!url) return ''
  return /^(https?:|data:|blob:)/.test(url) ? url : API_BASE + '/' + url.replace(/^(\.?\/)+/, '')
}

const downloaded = new Map()

/** 报单截图要带登录令牌才能下载。下载到本地临时文件后返回路径，同一张图只下一次。 */
export function privateImage(image) {
  const url = typeof image === 'string' ? image : image?.url
  if (!url) return Promise.resolve('')
  if (/^(data:|blob:)/.test(url)) return Promise.resolve(url)
  if (!downloaded.has(url)) {
    const task = new Promise((resolve, reject) => {
      uni.downloadFile({
        url: publicUrl(url),
        header: api.authHeader(),
        success: (result) => (result.statusCode === 200 ? resolve(result.tempFilePath) : reject(new Error('图片加载失败'))),
        fail: () => reject(new Error('图片加载失败')),
      })
    })
    task.catch(() => downloaded.delete(url))
    downloaded.set(url, task)
  }
  return downloaded.get(url)
}

const promisify = (fn, options) => new Promise((resolve, reject) => fn({ ...options, success: resolve, fail: reject }))
const MIME = { jpeg: 'image/jpeg', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }

// #ifndef H5
// 小程序里：用微信自带的压缩，再读成 base64。太大就降低宽度和质量重来。
async function encode(path, { maxWidth, limit }) {
  const source = await promisify(uni.getImageInfo, { src: path })
  let width = Math.min(source.width, maxWidth)
  let quality = 72
  for (let attempt = 0; attempt < 4; attempt++) {
    const { tempFilePath } = await promisify(uni.compressImage, { src: path, quality, compressedWidth: width })
    const mime = MIME[(await promisify(uni.getImageInfo, { src: tempFilePath })).type]
    if (!mime) throw new Error('图片只支持 JPG、PNG、WebP')
    const { data } = await promisify(uni.getFileSystemManager().readFile, { filePath: tempFilePath, encoding: 'base64' })
    const url = `data:${mime};base64,${data}`
    if (url.length <= limit) return { path: tempFilePath, url }
    width = Math.round(width * 0.75)
    quality -= 12
  }
  throw new Error('图片太大了，请换一张')
}
// #endif

// #ifdef H5
// 浏览器预览里：和网页后台一样用画布缩放后导出 JPEG。
async function encode(path, { maxWidth, limit }) {
  const image = await new Promise((resolve, reject) => {
    const element = new Image()
    element.onload = () => resolve(element)
    element.onerror = () => reject(new Error('图片读取失败，换一张试试'))
    element.src = path
  })
  let scale = Math.min(1, maxWidth / image.naturalWidth)
  for (let attempt = 0; attempt < 4; attempt++) {
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const url = canvas.toDataURL('image/jpeg', 0.72 - attempt * 0.08)
    if (url.length <= limit) return { path: url, url }
    scale *= 0.75
  }
  throw new Error('图片太大了，请换一张')
}
// #endif

/**
 * 从相册或相机选图，压缩成 data URL。
 * @returns {Promise<{ path: string, url: string }[]>} path 用来在页面上显示，url 提交给后端。用户取消时返回空数组。
 */
export async function pickImages(count, { maxWidth = 1080, limit = 400000 } = {}) {
  let chosen
  try {
    chosen = await promisify(uni.chooseImage, { count, sizeType: ['compressed'], sourceType: ['album', 'camera'] })
  } catch {
    return []
  }
  const images = []
  for (const path of chosen.tempFilePaths) images.push(await encode(path, { maxWidth, limit }))
  return images
}
