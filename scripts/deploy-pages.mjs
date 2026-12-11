// 把打包好的 dist/ 发布到 GitHub Pages（gh-pages 分支）。用 `npm run deploy` 调用（会先打包）。
// 每次在临时目录里新建一个只有一次提交的 gh-pages 分支，强推上去：这个分支只放打包结果，不需要历史。
// 用的是本仓库 origin 的地址和本仓库配置的 git 身份，推送走这台电脑已经登录的 GitHub 账号。
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
const git = (args, cwd = root) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const gitOr = (args, fallback) => {
  try {
    return git(args)
  } catch {
    return fallback
  }
}

if (!existsSync(join(dist, 'admin.html'))) {
  console.error('没找到 dist/admin.html，先运行 npm run build（npm run deploy 会自动打包）')
  process.exit(1)
}
const remote = gitOr(['remote', 'get-url', 'origin'], '')
const name = gitOr(['config', 'user.name'], '')
const email = gitOr(['config', 'user.email'], '')
if (!remote) {
  console.error('这个目录没有 origin 远端，先 git clone 仓库再发布')
  process.exit(1)
}
if (!name || !email) {
  console.error('还没设置 git 身份，在项目目录里运行：\n  git config user.name "你的名字"\n  git config user.email "你的邮箱"')
  process.exit(1)
}

const head = gitOr(['rev-parse', '--short', 'HEAD'], '?')
const dirty = gitOr(['status', '--porcelain'], '') ? '（含未提交的改动）' : ''
const tmp = mkdtempSync(join(tmpdir(), 'h5shop-pages-'))
try {
  cpSync(dist, tmp, { recursive: true })
  writeFileSync(join(tmp, '.nojekyll'), '') // 不让 GitHub 用 Jekyll 处理，否则 _ 开头的文件会被跳过
  git(['init', '-q', '-b', 'gh-pages'], tmp)
  git(['config', 'user.name', name], tmp)
  git(['config', 'user.email', email], tmp)
  git(['config', 'core.autocrlf', 'false'], tmp)
  git(['add', '-A'], tmp)
  git(['commit', '-q', '-m', `发布演示版：main ${head}${dirty}`], tmp)
  console.log(`推送到 ${remote} 的 gh-pages 分支…`)
  execFileSync('git', ['push', '--force', remote, 'HEAD:gh-pages'], { cwd: tmp, stdio: 'inherit' })
  const m = remote.match(/github\.com[/:]([^/]+)\/([^/.]+)/)
  const url = m ? `https://${m[1].toLowerCase()}.github.io/${m[2]}/admin.html` : '（仓库 Settings → Pages 里看网址）'
  console.log(`\n已推送。GitHub 一般 1 分钟内更新好：${url}`)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
