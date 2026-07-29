import {
  MUTATING_METHODS,
  PUBLIC_GET_ROUTES,
  PUBLIC_POST_ROUTES,
} from "./constants.js";
import { sha256Base64Url } from "./crypto.js";
import {
  confirmPasswordReset,
  sendPasswordReset,
  signInWithPassword,
  verifyPasswordResetCode,
} from "./firebase.js";
import {
  actionErrorPage,
  loginPage,
  recoverPage,
  resetPage,
  upstreamErrorPage,
} from "./pages.js";
import {
  authenticateSession,
  buildSession,
  clearSessionCookie,
  normalizeEmail,
  sessionCookieHeader,
} from "./session.js";

const HTML_SECURITY_HEADERS = {
  "cache-control": "private, no-store, max-age=0",
  "content-security-policy": "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
  "cross-origin-opener-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
};

function html(body, status = 200, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      ...HTML_SECURITY_HEADERS,
      "content-type": "text/html; charset=utf-8",
      ...extraHeaders,
    },
  });
}

function json(body, status = 200, extraHeaders = {}) {
  return Response.json(body, {
    status,
    headers: {
      "cache-control": "private, no-store, max-age=0",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      ...extraHeaders,
    },
  });
}

function redirect(location, status = 303, cookie = "") {
  const headers = new Headers({
    "cache-control": "private, no-store, max-age=0",
    location,
  });
  if (cookie) headers.append("set-cookie", cookie);
  return new Response(null, { status, headers });
}

function withCookie(response, cookie) {
  if (!cookie) return response;
  const headers = new Headers(response.headers);
  headers.append("set-cookie", cookie);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function isApiRequest(request, url) {
  return url.pathname === "/api" || url.pathname.startsWith("/api/") ||
    (request.headers.get("accept") || "").includes("application/json");
}

function sameOriginRequest(request, { allowAuthNavigation = false } = {}) {
  const expected = new URL(request.url).origin;
  const origin = request.headers.get("origin");
  if (origin && origin !== "null") {
    try {
      return new URL(origin).origin === expected;
    } catch {
      return false;
    }
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite) return fetchSite === "same-origin";
  const referer = request.headers.get("referer");
  if (referer) {
    try {
      return new URL(referer).origin === expected;
    } catch {
      return false;
    }
  }
  // Some email and password-manager webviews omit Origin/Sec-Fetch-Site on
  // ordinary form navigation. This exception is limited to the fixed auth
  // forms; business mutations continue to require explicit same-origin proof.
  return allowAuthNavigation && (!origin || origin === "null");
}

function formLimitOkay(request) {
  const value = Number(request.headers.get("content-length") || 0);
  return !Number.isFinite(value) || value <= 32_768;
}

async function formData(request) {
  if (!formLimitOkay(request)) throw new Error("Form too large");
  return request.formData();
}

function rateLimitCache(env) {
  if (env.__RATE_LIMIT_CACHE__) return env.__RATE_LIMIT_CACHE__;
  if (typeof caches !== "undefined") return caches.default;
  return null;
}

async function rateKey(request, scope, identity = "") {
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const digest = await sha256Base64Url(`${scope}|${ip}|${normalizeEmail(identity)}`);
  return new Request(`https://rate-limit.taskon-pulse.invalid/${scope}/${digest}`);
}

async function isRateLimited(request, env, scope, identity = "") {
  const cache = rateLimitCache(env);
  if (!cache) return false;
  try {
    return Boolean(await cache.match(await rateKey(request, scope, identity)));
  } catch {
    return false;
  }
}

async function applyRateLimit(request, env, scope, identity = "", seconds = 20) {
  const cache = rateLimitCache(env);
  if (!cache) return;
  try {
    const key = await rateKey(request, scope, identity);
    await cache.put(key, new Response("limited", { headers: { "cache-control": `max-age=${seconds}` } }));
  } catch {
    // Authentication still relies on Firebase's own abuse controls if edge cache is unavailable.
  }
}

function securityLog(request, event, outcome) {
  console.info(JSON.stringify({
    event,
    outcome,
    country: request.cf?.country || "unknown",
    colo: request.cf?.colo || "unknown",
  }));
}

function loginFailure(message = "密码未通过验证。请关闭自动填充，并手动输入刚设置的密码。") {
  return html(loginPage({ error: message }), 401);
}

async function handleLogin(request, env) {
  if (!sameOriginRequest(request, { allowAuthNavigation: true })) return html(loginPage({ error: "请求已失效，请刷新后重试。" }), 403);
  let data;
  try {
    data = await formData(request);
  } catch {
    return html(loginPage({ error: "请求内容无效。" }), 400);
  }
  const email = normalizeEmail(data.get("email"));
  const password = String(data.get("password") || "");
  if (!email || !password || email !== normalizeEmail(env.ADMIN_EMAIL)) {
    await applyRateLimit(request, env, "login", email, 20);
    securityLog(request, "login", "rejected");
    return loginFailure();
  }
  if (await isRateLimited(request, env, "login", email)) {
    securityLog(request, "login", "limited");
    return loginFailure("尝试次数过多，请稍后再试。");
  }

  try {
    const auth = await signInWithPassword(env, email, password);
    const session = buildSession(auth, env);
    const cookie = await sessionCookieHeader(session, env);
    securityLog(request, "login", "success");
    return redirect("/", 303, cookie);
  } catch (error) {
    await applyRateLimit(request, env, "login", email, 20);
    securityLog(request, "login", error?.code === "AUTH_SERVICE_UNAVAILABLE" ? "unavailable" : "rejected");
    if (error?.code === "AUTH_SERVICE_UNAVAILABLE" || error?.code === "AUTH_NOT_CONFIGURED") {
      return loginFailure("登录服务暂时不可用，请稍后再试。");
    }
    return loginFailure();
  }
}

async function handleRecover(request, env) {
  if (!sameOriginRequest(request, { allowAuthNavigation: true })) return html(recoverPage({ error: "请求已失效，请刷新后重试。" }), 403);
  let email = "";
  try {
    email = normalizeEmail((await formData(request)).get("email"));
  } catch {
    return html(recoverPage({ sent: true }));
  }

  const limited = await isRateLimited(request, env, "recover", email);
  if (!limited && email === normalizeEmail(env.ADMIN_EMAIL)) {
    try {
      await sendPasswordReset(env, email, `${new URL(request.url).origin}/auth/action`);
      securityLog(request, "recover", "accepted");
    } catch {
      securityLog(request, "recover", "not_sent");
    }
  } else {
    securityLog(request, "recover", limited ? "limited" : "ignored");
  }
  await applyRateLimit(request, env, "recover", email, 60);
  return html(recoverPage({ sent: true }));
}

async function handleAction(request, env, url) {
  const mode = url.searchParams.get("mode");
  const oobCode = String(url.searchParams.get("oobCode") || "");
  // Firebase's hosted password-reset page returns to the configured continueUrl
  // without an action code after the password has already been changed.
  if (!mode && !oobCode) return redirect("/login?reset=1", 302, clearSessionCookie());
  if (mode !== "resetPassword" || !oobCode || oobCode.length > 2048) return html(actionErrorPage(), 400);
  try {
    const result = await verifyPasswordResetCode(env, oobCode);
    if (normalizeEmail(result.email) !== normalizeEmail(env.ADMIN_EMAIL)) throw new Error("Administrator mismatch");
    return html(resetPage({ oobCode }));
  } catch {
    return html(actionErrorPage(), 400);
  }
}

async function handleReset(request, env) {
  if (!sameOriginRequest(request, { allowAuthNavigation: true })) return html(actionErrorPage(), 403);
  let data;
  try {
    data = await formData(request);
  } catch {
    return html(actionErrorPage(), 400);
  }
  const oobCode = String(data.get("oobCode") || "");
  const password = String(data.get("password") || "");
  const confirmation = String(data.get("confirmPassword") || "");
  if (!oobCode || oobCode.length > 2048) return html(actionErrorPage(), 400);
  if (password.length < 8 || password !== confirmation) {
    const error = password !== confirmation ? "两次输入的密码不一致。" : "密码至少需要 8 位。";
    return html(resetPage({ oobCode, error }), 400);
  }
  try {
    const verification = await verifyPasswordResetCode(env, oobCode);
    if (normalizeEmail(verification.email) !== normalizeEmail(env.ADMIN_EMAIL)) throw new Error("Administrator mismatch");
    await confirmPasswordReset(env, oobCode, password);
    securityLog(request, "password_reset", "success");
    return redirect("/login?reset=1", 303, clearSessionCookie());
  } catch {
    securityLog(request, "password_reset", "rejected");
    return html(actionErrorPage(), 400);
  }
}

function stripGatewayHeaders(headers) {
  for (const name of [
    "authorization",
    "cookie",
    "host",
    "oai-sites-authorization",
    "x-forwarded-for",
    "x-forwarded-host",
    "x-forwarded-proto",
    "x-real-ip",
  ]) headers.delete(name);
}

function rewriteHeaderValue(value, siteOrigin, gatewayOrigin) {
  return String(value || "")
    .replaceAll(siteOrigin, gatewayOrigin)
    .replaceAll(siteOrigin.replaceAll("/", "\\/"), gatewayOrigin.replaceAll("/", "\\/"));
}

function applyProxySecurityHeaders(headers) {
  headers.set("cache-control", "private, no-store, max-age=0");
  headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  headers.set("referrer-policy", "same-origin");
  headers.set("x-content-type-options", "nosniff");
  headers.set("x-frame-options", "DENY");
  headers.delete("set-cookie");
  headers.delete("server");
  headers.delete("x-powered-by");
}

function isChatGptLogin(location) {
  const value = String(location || "").toLowerCase();
  return value.includes("signin-with-chatgpt") || value.includes("chatgpt.com/auth") || value.includes("auth.openai.com");
}

async function proxyToSite(request, env) {
  if (!env.SITE_ORIGIN || !env.SITE_BYPASS_TOKEN) {
    return isApiRequest(request, new URL(request.url))
      ? json({ error: "upstream_unavailable" }, 503)
      : html(upstreamErrorPage(), 503);
  }
  const gatewayUrl = new URL(request.url);
  const siteOrigin = new URL(env.SITE_ORIGIN).origin;
  const upstreamUrl = new URL(`${gatewayUrl.pathname}${gatewayUrl.search}`, `${siteOrigin}/`);
  const headers = new Headers(request.headers);
  stripGatewayHeaders(headers);
  headers.set("OAI-Sites-Authorization", `Bearer ${env.SITE_BYPASS_TOKEN}`);
  headers.set("x-forwarded-host", gatewayUrl.host);
  headers.set("x-forwarded-proto", "https");
  if (request.headers.get("origin")) headers.set("origin", siteOrigin);
  const referer = request.headers.get("referer");
  if (referer) headers.set("referer", rewriteHeaderValue(referer, gatewayUrl.origin, siteOrigin));

  const options = {
    method: request.method,
    headers,
    redirect: "manual",
  };
  if (request.method !== "GET" && request.method !== "HEAD") options.body = request.body;

  let upstream;
  try {
    const fetcher = typeof env.__FETCH__ === "function" ? env.__FETCH__ : fetch;
    upstream = await fetcher(upstreamUrl, options);
  } catch {
    return isApiRequest(request, gatewayUrl)
      ? json({ error: "upstream_unavailable" }, 503)
      : html(upstreamErrorPage(), 503);
  }

  if (upstream.status === 401 || upstream.status === 403) {
    return isApiRequest(request, gatewayUrl)
      ? json({ error: "upstream_unavailable" }, 503)
      : html(upstreamErrorPage(), 503);
  }

  const responseHeaders = new Headers(upstream.headers);
  applyProxySecurityHeaders(responseHeaders);
  const location = responseHeaders.get("location");
  if (location) {
    if (isChatGptLogin(location)) {
      return isApiRequest(request, gatewayUrl)
        ? json({ error: "upstream_unavailable" }, 503)
        : html(upstreamErrorPage(), 503);
    }
    responseHeaders.set("location", rewriteHeaderValue(location, siteOrigin, gatewayUrl.origin));
  }
  for (const name of ["content-security-policy", "link", "access-control-allow-origin"]) {
    const value = responseHeaders.get(name);
    if (value) responseHeaders.set(name, rewriteHeaderValue(value, siteOrigin, gatewayUrl.origin));
  }

  const contentType = responseHeaders.get("content-type") || "";
  const shouldRewrite =
    contentType.startsWith("text/") ||
    contentType.includes("javascript") ||
    contentType.includes("json") ||
    contentType.includes("x-ndjson");
  if (!shouldRewrite || !upstream.body) {
    return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: responseHeaders });
  }

  const textBody = rewriteHeaderValue(await upstream.text(), siteOrigin, gatewayUrl.origin);
  responseHeaders.delete("content-encoding");
  responseHeaders.delete("content-length");
  return new Response(textBody, { status: upstream.status, statusText: upstream.statusText, headers: responseHeaders });
}

async function publicRoute(request, env, url) {
  if (request.method === "GET" && url.pathname === "/health") {
    return json({ ok: true, service: "taskon-pulse-gateway" });
  }
  if (request.method === "GET" && url.pathname === "/login") {
    const auth = await authenticateSession(request, env);
    if (auth.authenticated) return redirect("/", 302, auth.setCookie || "");
    const response = html(loginPage({ reset: url.searchParams.get("reset") === "1" }));
    return auth.clearCookie ? withCookie(response, clearSessionCookie()) : response;
  }
  if (request.method === "GET" && url.pathname === "/recover") return html(recoverPage());
  if (request.method === "GET" && url.pathname === "/auth/action") return handleAction(request, env, url);
  if (request.method === "POST" && url.pathname === "/auth/login") return handleLogin(request, env);
  if (request.method === "POST" && url.pathname === "/auth/recover") return handleRecover(request, env);
  if (request.method === "POST" && url.pathname === "/auth/reset") return handleReset(request, env);
  if (request.method === "POST" && url.pathname === "/auth/logout") {
    if (!sameOriginRequest(request)) return json({ error: "invalid_origin" }, 403);
    securityLog(request, "logout", "success");
    return redirect("/login", 303, clearSessionCookie());
  }
  return null;
}

export async function handleRequest(request, env) {
  const url = new URL(request.url);
  const routeIsPublic =
    (request.method === "GET" && PUBLIC_GET_ROUTES.has(url.pathname)) ||
    (request.method === "POST" && PUBLIC_POST_ROUTES.has(url.pathname));
  if (routeIsPublic) return publicRoute(request, env, url);

  if (PUBLIC_GET_ROUTES.has(url.pathname) || PUBLIC_POST_ROUTES.has(url.pathname)) {
    return json({ error: "method_not_allowed" }, 405, { allow: url.pathname === "/health" ? "GET" : "GET, POST" });
  }

  const auth = await authenticateSession(request, env);
  if (!auth.authenticated) {
    const response = isApiRequest(request, url)
      ? json({ error: "unauthorized" }, 401)
      : redirect("/login", 302);
    return auth.clearCookie ? withCookie(response, clearSessionCookie()) : response;
  }

  if (MUTATING_METHODS.has(request.method) && !sameOriginRequest(request)) {
    return json({ error: "invalid_origin" }, 403);
  }

  const response = await proxyToSite(request, env);
  return auth.setCookie ? withCookie(response, auth.setCookie) : response;
}

const gateway = {
  async fetch(request, env) {
    try {
      return await handleRequest(request, env);
    } catch {
      const url = new URL(request.url);
      return isApiRequest(request, url)
        ? json({ error: "gateway_unavailable" }, 503)
        : html(upstreamErrorPage(), 503);
    }
  },
};

export default gateway;
