function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function shell({ title, eyebrow = "TASKON PULSE", heading, intro = "", content, script = "" }) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex,nofollow,noarchive">
  <meta name="theme-color" content="#f4f5f8">
  <title>${escapeHtml(title)} · Taskon Pulse</title>
  <style>
    :root { color-scheme: light; --ink:#151925; --muted:#6f778a; --line:#dfe3eb; --surface:#fff; --bg:#f4f5f8; --brand:#5b4cf0; --brand-dark:#4738d4; --danger:#c9364f; }
    * { box-sizing:border-box; }
    html, body { min-height:100%; }
    body { margin:0; background:var(--bg); color:var(--ink); font-family:Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
    body::before { content:""; position:fixed; inset:0 0 auto; height:4px; background:var(--brand); }
    main { min-height:100vh; display:grid; place-items:center; padding:32px 20px; }
    .panel { width:min(432px, 100%); }
    .brand { display:flex; align-items:center; gap:11px; margin:0 0 28px; color:var(--ink); font-size:17px; font-weight:760; letter-spacing:-.02em; }
    .mark { display:grid; place-items:center; width:36px; height:36px; border-radius:11px; background:var(--brand); color:#fff; font-size:17px; font-weight:850; box-shadow:0 9px 26px rgba(91,76,240,.22); }
    .card { padding:36px; background:var(--surface); border:1px solid var(--line); border-radius:20px; box-shadow:0 18px 55px rgba(24,30,49,.07); }
    .eyebrow { margin:0 0 10px; color:var(--brand); font-size:11px; font-weight:800; letter-spacing:.12em; }
    h1 { margin:0; font-size:28px; line-height:1.2; letter-spacing:-.035em; }
    .intro { margin:10px 0 26px; color:var(--muted); font-size:14px; line-height:1.65; }
    form { display:grid; gap:18px; }
    label { display:grid; gap:8px; font-size:13px; font-weight:700; }
    input[type="email"], input[type="password"], input[type="text"] { width:100%; height:48px; padding:0 14px; border:1px solid #cfd5e1; border-radius:11px; background:#fff; color:var(--ink); font:inherit; font-size:15px; outline:none; transition:border-color .15s, box-shadow .15s; }
    input:focus { border-color:var(--brand); box-shadow:0 0 0 3px rgba(91,76,240,.12); }
    .password-row { display:flex; align-items:center; justify-content:space-between; gap:16px; margin-top:-7px; }
    .check { display:flex; align-items:center; gap:8px; color:var(--muted); font-size:13px; font-weight:550; cursor:pointer; }
    .check input { width:15px; height:15px; accent-color:var(--brand); }
    a { color:var(--brand); font-size:13px; font-weight:700; text-decoration:none; }
    a:hover { text-decoration:underline; }
    button { height:48px; border:0; border-radius:11px; background:var(--brand); color:#fff; font:inherit; font-size:14px; font-weight:780; cursor:pointer; transition:background .15s, transform .08s; }
    button:hover { background:var(--brand-dark); }
    button:active { transform:translateY(1px); }
    .notice { margin:0 0 20px; padding:11px 13px; border-radius:10px; background:#f1f0ff; color:#4b3ed2; font-size:13px; line-height:1.5; }
    .notice.error { background:#fff0f2; color:var(--danger); }
    .meta { margin:20px 0 0; text-align:center; color:#8991a2; font-size:12px; }
    .back { display:inline-flex; margin-top:22px; }
    @media (max-width:520px) { main { padding:24px 14px; align-items:start; } .panel { margin-top:7vh; } .card { padding:28px 22px; border-radius:17px; } h1 { font-size:25px; } }
  </style>
</head>
<body>
  <main>
    <section class="panel">
      <div class="brand"><span class="mark">P</span><span>Taskon Pulse</span></div>
      <div class="card">
        <p class="eyebrow">${escapeHtml(eyebrow)}</p>
        <h1>${escapeHtml(heading)}</h1>
        ${intro ? `<p class="intro">${escapeHtml(intro)}</p>` : ""}
        ${content}
      </div>
      <p class="meta">单用户运营监控台</p>
    </section>
  </main>
  ${script ? `<script>${script}</script>` : ""}
</body>
</html>`;
}

const passwordScript = `document.querySelectorAll('[data-password-toggle]').forEach(function(toggle){toggle.addEventListener('change',function(){document.querySelectorAll('[data-password]').forEach(function(input){input.type=toggle.checked?'text':'password';});});});`;

export function loginPage({ error = "", reset = false } = {}) {
  const notice = error
    ? `<p class="notice error">${escapeHtml(error)}</p>`
    : reset
      ? `<p class="notice">密码已更新。请清空浏览器保存的旧密码，再手动输入新密码。</p>`
      : "";
  return shell({
    title: "登录",
    heading: "登录监控台",
    intro: "使用管理员账号继续。",
    content: `${notice}
      <form method="post" action="/auth/login" autocomplete="off" data-form-type="other">
        <label>邮箱<input name="email" type="email" autocomplete="username" required autofocus></label>
        <label>密码<input name="password" type="password" autocomplete="off" autocapitalize="none" spellcheck="false" data-1p-ignore data-lpignore="true" required data-password></label>
        <div class="password-row">
          <label class="check"><input type="checkbox" data-password-toggle>显示密码</label>
          <a href="/recover">忘记密码</a>
        </div>
        <button type="submit">登录</button>
      </form>`,
    script: passwordScript,
  });
}

export function recoverPage({ sent = false, error = "" } = {}) {
  const notice = sent
    ? `<p class="notice">如账号有效，重置邮件将发送至管理员邮箱。</p>`
    : error
      ? `<p class="notice error">${escapeHtml(error)}</p>`
      : "";
  return shell({
    title: "找回密码",
    heading: "找回密码",
    intro: "输入管理员邮箱，我们会发送重置链接。",
    content: `${notice}
      <form method="post" action="/auth/recover">
        <label>邮箱<input name="email" type="email" autocomplete="email" required autofocus></label>
        <button type="submit">发送重置邮件</button>
      </form>
      <a class="back" href="/login">返回登录</a>`,
  });
}

export function resetPage({ oobCode, error = "" }) {
  const notice = error ? `<p class="notice error">${escapeHtml(error)}</p>` : "";
  return shell({
    title: "设置新密码",
    heading: "设置新密码",
    intro: "更新后，原登录会话将在 Firebase 令牌失效后退出。",
    content: `${notice}
      <form method="post" action="/auth/reset">
        <input name="oobCode" type="hidden" value="${escapeHtml(oobCode)}">
        <label>新密码<input name="password" type="password" autocomplete="new-password" minlength="8" required autofocus data-password></label>
        <label>确认密码<input name="confirmPassword" type="password" autocomplete="new-password" minlength="8" required data-password></label>
        <label class="check"><input type="checkbox" data-password-toggle>显示密码</label>
        <button type="submit">更新密码</button>
      </form>`,
    script: passwordScript,
  });
}

export function actionErrorPage() {
  return shell({
    title: "链接无效",
    eyebrow: "PASSWORD RESET",
    heading: "重置链接无效",
    intro: "链接可能已使用或过期，请重新发送重置邮件。",
    content: `<a class="back" href="/recover">重新发送</a>`,
  });
}

export function upstreamErrorPage() {
  return shell({
    title: "后台暂时不可用",
    eyebrow: "SERVICE STATUS",
    heading: "后台暂时不可用",
    intro: "监控任务仍在后台运行，请稍后刷新。",
    content: `<a class="back" href="/">重新加载</a>`,
  });
}
