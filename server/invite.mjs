function escapeText(text) {
  return String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

// 保留浏览器当前地址和原有哈希路由，邀请码只通过 POST 提交。
export function invitePage(error = '') {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="referrer" content="same-origin">
  <meta name="robots" content="noindex,nofollow">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'">
  <title>内测访问 · 陪玩商城</title>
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
    <header><strong>陪玩商城</strong><span>邀请内测</span></header>
    <h1>输入内测访问码</h1>
    <p>邀请码仅用于本轮内测，不能代替买家或员工账号登录。</p>
    <form method="post">
      <label for="code">邀请码</label>
      <input id="code" name="code" type="password" maxlength="64" required autocomplete="off"
        placeholder="请输入收到的邀请码" autocapitalize="none" spellcheck="false"${error ? ' aria-invalid="true" aria-describedby="error"' : ''}>
      ${error ? '<p id="error" role="alert">' + escapeText(error) + '</p>' : ''}
      <button type="submit">进入内测</button>
    </form>
    <footer>请只使用测试资料，勿填写真实联系方式或常用密码。</footer>
  </main>
</body>
</html>`
}
