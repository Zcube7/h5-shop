const escapeText = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')

const roles = new Map([['admin', '管理员'], ['cs', '客服'], ['booster', '打手']])
const beijing = at => new Date(at + 8 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')

function staffRow({ name, username, role, password }) {
  return `<details>
    <summary>
      <span class="role">${escapeText(roles.get(role) || role)}</span>
      <strong>${escapeText(name)}</strong>
      <small>${password ? '临时密码' : '已改密'}</small>
    </summary>
    <div class="credentials">
      <span>登录账号</span><code>${escapeText(username)}</code>
      ${password ? '<span>临时密码</span><code>' + escapeText(password) + '</code>' : '<span class="changed">密码已更改，临时密码已失效。</span>'}
    </div>
  </details>`
}

// HTTP 层仅允许本机访问控制台。转发文本只由已确认的外网地址、访问码和到期时间拼成。
export function trialPanel({ origin, code, expiresAt, accounts = [], localOrigin, nonce, status, running = true }) {
  const ready = running && typeof origin === 'string' && /^https:\/\/[a-z0-9-]+\.trycloudflare\.com\/?$/i.test(origin)
  const remote = ready ? origin.replace(/\/$/, '') : ''
  const local = /^http:\/\/127\.0\.0\.1:\d{1,5}\/?$/.test(localOrigin)
    ? localOrigin.replace(/\/$/, '') : 'http://127.0.0.1:4198'
  const expiry = expiresAt === null ? '本轮不设截止时间，隧道关闭后链接失效。'
    : Number.isFinite(expiresAt) ? '截止时间 ' + beijing(expiresAt) + '（北京时间）' : '截止时间待确定'
  const invitation = ready ? [
    '陪玩商城内测',
    '商城 ' + remote + '/',
    '后台 ' + remote + '/admin.html',
    '访问码 ' + code,
    expiry,
    '请只用测试资料，勿填真实联系方式或常用密码。',
  ].join('\n') : ''

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="referrer" content="same-origin">
  <meta name="robots" content="noindex,nofollow">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'">
  <title>内测控制台 · 陪玩商城</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background: linear-gradient(#ffece1, #f6f7f8 340px);
      font: 14px/1.6 system-ui, "PingFang SC", "Microsoft YaHei", sans-serif;
      color: #192e32;
      overflow-wrap: anywhere;
    }
    main { width: min(100% - 32px, 920px); margin: auto; padding: clamp(24px, 6vw, 64px) 0 40px; }
    header, .row, summary { display: flex; align-items: center; gap: 12px; }
    header { flex-wrap: wrap; justify-content: space-between; }
    h1, h2, p { margin: 0; }
    h1 { font-size: clamp(22px, 4vw, 28px); }
    h1::before {
      content: ""; display: inline-block; width: 6px; height: .85em; border-radius: 1px;
      background: #ff6034; box-shadow: 9px 0 #ffac75; transform: skew(-18deg); margin: 0 18px 0 4px;
    }
    h2 { font-size: 17px; }
    p, small { color: #5b696b; font-size: 13px; }
    p { margin-top: 6px; }
    .badge, .role { background: #fff1e8; color: #a23b13; font-size: 13px; font-weight: 600; border-radius: 8px; padding: 3px 9px; }
    .badge { background: #fff9; }
    .badge::before { content: ""; display: inline-block; width: 8px; height: 8px; margin-right: 7px; background: currentColor; border-radius: 50%; }
    .ready { color: #06715e; background: #e6f8ee; }
    .warning { color: #8b391c; font-weight: 600; margin: 10px 0 20px; }
    .grid { display: grid; grid-template-columns: 1.16fr 1fr; gap: 16px; align-items: start; }
    .stack { display: grid; gap: 16px; }
    section, .stack { min-width: 0; }
    section { background: white; border-radius: 18px; padding: clamp(18px, 3vw, 26px); box-shadow: 0 4px 22px #43403609; }
    textarea {
      display: block; width: 100%; margin-top: 14px; background: #faf8f6; color: #283c40;
      border: 1px solid #e8e1dc; border-radius: 12px; padding: 13px; resize: vertical; font: inherit;
      line-height: 1.8; user-select: all; overflow-wrap: anywhere;
    }
    :focus-visible { outline: 3px solid #c64a1b; outline-offset: 3px; }
    .links { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 14px; }
    a { flex: 1; background: #fff1e8; color: #9c370f; text-align: center; text-decoration: none; padding: 10px; border-radius: 10px; font-weight: 600; }
    a:hover { background: #ffe5d3; }
    details { margin-top: 10px; border-top: 1px solid #edf0ef; }
    summary { list-style: none; cursor: pointer; padding-top: 10px; min-height: 42px; }
    summary::-webkit-details-marker { display: none; }
    .role, small { flex-shrink: 0; }
    small { margin-left: auto; }
    summary::after { content: "+"; font-size: 18px; color: #6b7375; }
    details[open] summary::after { content: "−"; }
    .credentials { display: grid; grid-template-columns: auto 1fr; gap: 8px 12px; margin-top: 10px; background: #f6f8f8; padding: 12px; border-radius: 10px; font-size: 13px; }
    code { user-select: all; color: #2a393e; font-size: 14px; }
    .changed { grid-column: 1 / -1; color: #596669; }
    .row { margin-top: 16px; justify-content: space-between; flex-wrap: wrap; }
    button { color: #b12624; background: white; border: 1px solid #e7afaf; border-radius: 10px; padding: 10px 20px; font: inherit; font-weight: 600; cursor: pointer; }
    button:hover { background: #fff2ef; }
    .start { border-color: #c74115; color: white; background: #c74115; }
    .start:hover { background: #aa330e; }
    @media (max-width: 690px) {
      .grid { grid-template-columns: 1fr; }
      textarea { font-size: 16px; }
      form, button { width: 100%; }
    }
  </style>
</head>
<body>
  <main>
    <header>
      <h1>内测控制台</h1>
      <span class="badge${ready ? ' ready' : ''}">${escapeText(status || (!running ? '外网已关闭' : ready ? '外网已就绪' : '正在连接外网'))}</span>
    </header>
    <p class="warning">仅供店主在本机查看。请勿转发此页面、控制台地址或整页截图。</p>
    <div class="grid">
      <div class="stack">
        <section>
          <h2>邀请测试人员</h2>
          ${ready ? `<p>选中下方文字复制给受邀人，员工密码请另行单独交付。</p>
          <textarea aria-label="可转发的内测邀请" readonly rows="8" spellcheck="false">${escapeText(invitation)}</textarea>` : running ?
          `<p>外网地址尚未就绪，可先使用下方本机入口。</p>
          <p>${escapeText(expiry)}</p>` :
          '<p>外网访问已关闭。重新开启内测后，请复制新的邀请信息。</p>'}
        </section>
        <section>
          <h2>本机内测入口</h2>
          <p>本机和外网内测共用同一份数据，与 4197 店铺的数据分开。</p>
          <div class="links">
            <a href="${escapeText(local)}/" target="_blank" rel="noopener">内测商城 ↗</a>
            <a href="${escapeText(local)}/admin.html" target="_blank" rel="noopener">内测后台 ↗</a>
          </div>
        </section>
      </div>
      <section>
        <h2>员工账号</h2>
        <p>按姓名展开查看。临时密码只发给本人，首次登录后请立即修改。</p>
        ${accounts.length ? accounts.map(staffRow).join('\n') : '<p>本次沿用已有内测账号。初始密码仅在首次建库时显示，遗失后请由内测管理员重置。</p>'}
      </section>
    </div>
    <section class="row">
      <div>
        <h2>${running ? '停止外网访问' : '恢复外网访问'}</h2>
        <p>${running ? '停止后所有外部访问都会断开，本机控制台、内测账号和独立数据库继续保留。' : '本机控制台可继续使用。重新开启后沿用原有内测账号和独立数据库。'}</p>
      </div>
      <form method="post" action="/_trial/${running ? 'stop' : 'start'}">
        <input type="hidden" name="nonce" value="${escapeText(nonce)}">
        ${running ? '<button type="submit">停止穿透</button>' : '<button type="submit" class="start">重新开启内测</button>'}
      </form>
    </section>
  </main>
</body>
</html>`
}
