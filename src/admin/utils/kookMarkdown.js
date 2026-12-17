// 将 KOOK 卡片里的 KMarkdown 文本解析为安全的结构化 token（不生成原始 HTML），并支持从可视化编辑器 DOM 还原回 KMarkdown。
const TOKEN_RE = /\(emj\)([^()\s]+)\(emj\)\[(\d{1,20}\/[\w-]+)\]|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*\*([^*]+)\*\*\*|\*\*([^*]+)\*\*|\*([^*\n]+)\*|~~([^~]+)~~|`([^`]+)`|\(met\)(all|here|\d{1,20})\(met\)|\(chn\)(\d{1,20})\(chn\)/g
const EMJ_RE = /\(emj\)([^()\s]+)\(emj\)\[(\d{1,20}\/[\w-]+)\]/g

function parseLine(line) {
  const tokens = []
  let last = 0
  TOKEN_RE.lastIndex = 0
  for (const m of line.matchAll(TOKEN_RE)) {
    if (m.index > last) tokens.push({ type: 'text', text: line.slice(last, m.index) })
    if (m[1] && m[2]) {
      tokens.push({
        type: 'emoji',
        name: m[1],
        id: m[2],
        code: `(emj)${m[1]}(emj)[${m[2]}]`,
        src: `https://img.kookapp.cn/emojis/${m[2]}.png`,
        gifSrc: `https://img.kookapp.cn/emojis/${m[2]}.gif`,
      })
    } else if (m[3] && m[4]) {
      tokens.push({ type: 'link', label: m[3], href: m[4] })
    } else if (m[5]) {
      tokens.push({ type: 'bold-italic', text: m[5] })
    } else if (m[6]) {
      tokens.push({ type: 'bold', text: m[6] })
    } else if (m[7]) {
      tokens.push({ type: 'italic', text: m[7] })
    } else if (m[8]) {
      tokens.push({ type: 'strike', text: m[8] })
    } else if (m[9]) {
      tokens.push({ type: 'code', text: m[9] })
    } else if (m[10]) {
      tokens.push({
        type: 'mention',
        code: `(met)${m[10]}(met)`,
        text: m[10] === 'all' ? '@全体成员' : m[10] === 'here' ? '@在线成员' : `@用户(${m[10]})`,
      })
    } else if (m[11]) {
      tokens.push({ type: 'mention', code: `(chn)${m[11]}(chn)`, text: `#频道(${m[11]})` })
    }
    last = m.index + m[0].length
  }
  if (last < line.length) tokens.push({ type: 'text', text: line.slice(last) })
  return tokens
}

/** 按行解析 KOOK KMarkdown；空行或纯空格行保留为间隔行以贴近 KOOK 卡片排版。 */
export function parseKookMarkdown(text) {
  const raw = String(text ?? '').replace(/\r\n?/g, '\n')
  if (!raw.trim()) return []
  return raw.split('\n').map((line) => ({
    blank: !line.trim(),
    tokens: line.trim() ? parseLine(line) : [],
  }))
}

/** 从 KMarkdown 文本中提取去重后的 KOOK 自定义表情列表。 */
export function extractKookEmojis(text) {
  const seen = new Map()
  EMJ_RE.lastIndex = 0
  for (const m of String(text ?? '').matchAll(EMJ_RE)) {
    const id = m[2]
    if (seen.has(id)) continue
    seen.set(id, {
      id,
      name: m[1],
      code: m[0],
      src: `https://img.kookapp.cn/emojis/${id}.png`,
      gifSrc: `https://img.kookapp.cn/emojis/${id}.gif`,
    })
  }
  return [...seen.values()]
}

function serializeInline(node) {
  if (!node) return ''
  if (node.nodeType === 3) return String(node.nodeValue ?? '').replace(/\u00a0/g, ' ')
  if (node.nodeType !== 1) return ''
  const tag = String(node.tagName || '').toUpperCase()
  const ds = node.dataset || {}
  if (ds.kookEmj) return ds.kookEmj
  if (ds.kookLink) {
    const label = String(ds.kookLabel ?? node.textContent ?? '').replaceAll('[', '【').replaceAll(']', '】').trim()
    return label ? `[${label}](${ds.kookLink})` : ''
  }
  if (ds.kookMention) return ds.kookMention
  if (tag === 'BR') return ''
  const inner = Array.from(node.childNodes || []).map(serializeInline).join('')
  if (!inner) return ''
  if (tag === 'STRONG' || tag === 'B') return inner.trim() ? `**${inner}**` : inner
  if (tag === 'EM' || tag === 'I') return inner.trim() ? `*${inner}*` : inner
  if (tag === 'DEL' || tag === 'S') return inner.trim() ? `~~${inner}~~` : inner
  if (tag === 'CODE') return inner.trim() ? `\`${inner}\`` : inner
  return inner
}

/** 将可视化编辑器的 DOM 树序列化回 KOOK KMarkdown；保留用于空行撑开的空格行。 */
export function serializeKookDom(root) {
  if (!root) return ''
  const children = Array.from(root.childNodes || [])
  if (!children.length) return ''
  const lines = []
  let inlineBuf = ''
  const flushInline = () => {
    if (inlineBuf) {
      lines.push(inlineBuf)
      inlineBuf = ''
    }
  }
  for (const child of children) {
    const tag = child.nodeType === 1 ? String(child.tagName || '').toUpperCase() : ''
    if (tag === 'DIV' || tag === 'P') {
      flushInline()
      const rowNodes = Array.from(child.childNodes || [])
      const onlyBr = rowNodes.length === 1 && String(rowNodes[0].tagName || '').toUpperCase() === 'BR'
      if (onlyBr) {
        lines.push(' ')
      } else {
        const text = rowNodes.map(serializeInline).join('')
        lines.push(text === '' ? ' ' : text)
      }
    } else if (tag === 'BR') {
      lines.push(inlineBuf || ' ')
      inlineBuf = ''
    } else {
      inlineBuf += serializeInline(child)
    }
  }
  flushInline()
  return lines.join('\n').replace(/\n+$/, '')
}
