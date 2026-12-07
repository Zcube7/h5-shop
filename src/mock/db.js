// 假数据的持久化：浏览器里存 localStorage，测试里用内存版。
// 每个集合一个 key（h5shop:goods、h5shop:orders……）。每次请求都现读、不缓存，
// 所以另一个标签页（商城 / 后台）改过的数据，下一次请求就能看到。
import { ApiError, ERR } from '../api/errors.js'

export const PREFIX = 'h5shop:'

export function createMemoryStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    keys: () => [...map.keys()],
  }
}

function storageKeys(storage) {
  if (typeof storage.keys === 'function') return storage.keys()
  const out = []
  for (let i = 0; i < storage.length; i++) out.push(storage.key(i))
  return out
}

const isQuotaError = (e) =>
  !!e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014)

export function createDb(storage) {
  return {
    load(key, fallback) {
      try {
        const raw = storage.getItem(PREFIX + key)
        return raw == null ? fallback : JSON.parse(raw)
      } catch {
        return fallback
      }
    },
    save(key, value) {
      try {
        storage.setItem(PREFIX + key, JSON.stringify(value))
      } catch (e) {
        if (isQuotaError(e)) {
          throw new ApiError(ERR.STORAGE, '本地存储空间不足：请删掉一些上传的图片，或在后台「设置」里重置演示数据')
        }
        throw e
      }
    },
    remove(key) {
      storage.removeItem(PREFIX + key)
    },
    resetAll() {
      storageKeys(storage)
        .filter((k) => k && k.startsWith(PREFIX))
        .forEach((k) => storage.removeItem(k))
    },
    /** 本店数据占用的字符数（localStorage 按字符计，Chrome 上限约 500 万） */
    usage() {
      let chars = 0
      for (const k of storageKeys(storage)) {
        if (k && k.startsWith(PREFIX)) chars += k.length + (storage.getItem(k) || '').length
      }
      return chars
    },
  }
}

export function defaultStorage() {
  try {
    if (typeof localStorage !== 'undefined') return localStorage
  } catch {
    /* 隐私模式等情况下访问 localStorage 会抛错 */
  }
  return createMemoryStorage()
}
