function escapeText(text) {
  return String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

// 内测邀请和线上访问口令共用同一个入口页，只换文案。
export const INVITE_COPY = {
  title: '内测访问 · 陪玩商城', brand: '陪玩商城', badge: '邀请内测', heading: '输入内测访问码',
  intro: '邀请码仅用于本轮内测，不能代替买家或员工账号登录。', label: '邀请码', placeholder: '请输入收到的邀请码',
  button: '进入内测', footer: '请只使用测试资料，勿填写真实联系方式或常用密码。',
}
export const ACCESS_COPY = {
  title: '访问验证 · 玩神电竞', brand: '玩神电竞', badge: '内部使用', heading: '输入访问口令',
  intro: '访问口令只用来进入本站，进入后仍需用自己的员工账号登录。', label: '访问口令', placeholder: '请输入管理员发给你的访问口令',
  button: '进入', footer: '口令请勿转发。同一台设备通过后 7 天内无需再输入。',
}

// 保留浏览器当前地址和原有哈希路由，口令只通过 POST 提交。
export function invitePage(error = '', copy = INVITE_COPY) {
  const t = Object.fromEntries(Object.entries(copy).map(([k, v]) => [k, escapeText(v)]))
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="referrer" content="same-origin">
  <meta name="robots" content="noindex,nofollow">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'">
  <title>${t.title}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      min-height: 100dvh;
      display: grid;
      place-items: center;
      padding: max(20px, env(safe-area-inset-top)) 16px max(20px, env(safe-area-inset-bottom));
      font: 15px/1.6 system-ui, "PingFang SC", "Microsoft YaHei", sans-serif;
      color: #192e32;
      background: radial-gradient(ellipse at top, #ffe2d3, transparent 68%), linear-gradient(#fff6ef, #f5f6f7);
    }
    main {
      width: min(100%, 420px);
      min-width: 0;
      padding: clamp(22px, 6vw, 36px);
      border: 1px solid #fff;
      border-radius: 22px;
      background: #fff;
      box-shadow: 0 16px 50px #66371c12, 0 3px 10px #66371c06;
      overflow-wrap: anywhere;
    }
    header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    strong { display: inline-flex; align-items: center; font-size: 17px; letter-spacing: .04em; }
    strong::before {
      content: "";
      width: 5px;
      height: 15px;
      margin: 0 13px 0 3px;
      background: #ff6034;
      box-shadow: 7px 0 #ffac75;
      transform: skew(-18deg);
    }
    header span { padding: 3px 10px; border-radius: 20px; background: #fff1e8; color: #aa411a; font-size: 12px; }
    h1 { margin: 30px 0 8px; font-size: clamp(24px, 6vw, 28px); line-height: 1.35; }
    p { margin: 0; color: #596569; font-size: 14px; }
    form { margin: 24px 0; }
    label { display: block; margin-bottom: 7px; font-size: 14px; font-weight: 600; }
    input, button { width: 100%; min-height: 48px; border-radius: 12px; font: inherit; font-size: 16px; }
    input { padding: 10px 14px; border: 1px solid #d8dfe0; color: #192e32; background: #fafbfb; }
    input::placeholder { color: #757d81; font-size: 14px; }
    input:focus { outline: 3px solid #ff603424; border-color: #ed552b; background: #fff; }
    input[aria-invalid="true"] { border-color: #bf2926; }
    [role="alert"] { margin-top: 7px; color: #b82724; font-size: 13px; }
    button {
      margin-top: 16px;
      border: 0;
      font-weight: 600;
      color: #fff;
      background: linear-gradient(110deg, #d44616, #d52e22);
      cursor: pointer;
    }
    button:hover { filter: brightness(.95); }
    button:focus-visible { outline: 3px solid #963414; outline-offset: 3px; }
    footer { border-top: 1px solid #edf0f0; padding-top: 16px; font-size: 13px; color: #626b6f; }
  </style>
</head>
<body>
  <main>
    <header><strong>${t.brand}</strong><span>${t.badge}</span></header>
    <h1>${t.heading}</h1>
    <p>${t.intro}</p>
    <form method="post">
      <label for="code">${t.label}</label>
      <input id="code" name="code" type="password" maxlength="64" required autocomplete="off"
        placeholder="${t.placeholder}" autocapitalize="none" spellcheck="false"${error ? ' aria-invalid="true" aria-describedby="error"' : ''}>
      ${error ? '<p id="error" role="alert">' + escapeText(error) + '</p>' : ''}
      <button type="submit">${t.button}</button>
    </form>
    <footer>${t.footer}</footer>
  </main>
</body>
</html>`
}
