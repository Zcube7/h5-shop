// 只用于检索。名称、曾用名和编号都不能作为自动绑定凭据。
export function matchKookProfile(profile, keyword) {
  if (!profile || !keyword) return false
  const query = keyword.trim().toLowerCase()
  const handle = [profile.username, profile.identifyNum].filter(Boolean).join('#')
  return [profile.nickname, handle, ...(profile.aliases || [])]
    .some(name => name && name.toLowerCase().includes(query))
}
