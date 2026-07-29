import assert from "node:assert/strict";
import test from "node:test";
import { bytesToBase64Url, decryptSession, encryptSession } from "../cloudflare-gateway/crypto.js";
import { handleRequest } from "../cloudflare-gateway/worker.js";

function token(payload) {
  const encode = (value) => bytesToBase64Url(new TextEncoder().encode(JSON.stringify(value)));
  return `${encode({ alg: "RS256", typ: "JWT" })}.${encode(payload)}.signature`;
}

function environment(fetchImpl) {
  const now = Math.floor(Date.now() / 1000);
  const idToken = token({
    aud: "pulse-project",
    iss: "https://securetoken.google.com/pulse-project",
    sub: "admin-uid",
    user_id: "admin-uid",
    email: "admin@example.com",
    email_verified: true,
    iat: now,
    exp: now + 3600,
  });
  return {
    FIREBASE_API_KEY: "firebase-key",
    FIREBASE_PROJECT_ID: "pulse-project",
    ADMIN_EMAIL: "admin@example.com",
    ADMIN_FIREBASE_UID: "admin-uid",
    SESSION_ENCRYPTION_KEY: bytesToBase64Url(new Uint8Array(32).fill(7)),
    SITE_ORIGIN: "https://private-backend.example.com",
    SITE_BYPASS_TOKEN: "private-origin-token",
    __FETCH__: fetchImpl,
    idToken,
  };
}

function formRequest(path, values) {
  return new Request(`https://pulse.example${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      origin: "https://pulse.example",
    },
    body: new URLSearchParams(values),
  });
}

test("session payload is encrypted and rejects the wrong key", async () => {
  const key = bytesToBase64Url(new Uint8Array(32).fill(3));
  const other = bytesToBase64Url(new Uint8Array(32).fill(4));
  const encrypted = await encryptSession({ uid: "admin", refreshToken: "secret" }, key);
  assert.doesNotMatch(encrypted, /secret|admin/);
  assert.deepEqual((await decryptSession(encrypted, key)).payload, { uid: "admin", refreshToken: "secret" });
  await assert.rejects(() => decryptSession(encrypted, other));
});

test("unauthenticated business API returns 401 without contacting the origin", async () => {
  let calls = 0;
  const env = environment(async () => { calls += 1; return new Response(); });
  const response = await handleRequest(new Request("https://pulse.example/api/monitors"), env);
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "unauthorized" });
  assert.equal(calls, 0);
});

test("only the configured verified Firebase UID can create a session", async () => {
  let calls = 0;
  const env = environment(async (url) => {
    calls += 1;
    assert.match(String(url), /accounts:signInWithPassword/);
    return Response.json({
      localId: "admin-uid",
      email: "admin@example.com",
      emailVerified: true,
      idToken: env.idToken,
      refreshToken: "refresh-token",
      expiresIn: "3600",
    });
  });
  const response = await handleRequest(formRequest("/auth/login", {
    email: "admin@example.com",
    password: "correct-password",
  }), env);
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "/");
  assert.match(response.headers.get("set-cookie"), /tp_session=.*HttpOnly.*Secure.*SameSite=Strict/);
  assert.equal(calls, 1);

  const rejected = await handleRequest(formRequest("/auth/login", {
    email: "someone@example.com",
    password: "password",
  }), env);
  assert.equal(rejected.status, 401);
  assert.match(await rejected.text(), /关闭自动填充/);
  assert.equal(calls, 1);
});

test("another Firebase UID is rejected even with the configured email and password", async () => {
  const env = environment(async () => {
    const now = Math.floor(Date.now() / 1000);
    return Response.json({
      idToken: token({
        aud: "pulse-project",
        iss: "https://securetoken.google.com/pulse-project",
        sub: "other-uid",
        user_id: "other-uid",
        email: "admin@example.com",
        email_verified: true,
        exp: now + 3600,
      }),
      refreshToken: "other-refresh-token",
    });
  });
  const response = await handleRequest(formRequest("/auth/login", {
    email: "admin@example.com",
    password: "correct-password",
  }), env);
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("set-cookie"), null);
});

test("Firebase hosted reset completion returns to the Taskon Pulse login", async () => {
  const env = environment(async () => new Response("should not run"));
  const response = await handleRequest(new Request("https://pulse.example/auth/action"), env);
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), "/login?reset=1");
  assert.match(response.headers.get("set-cookie"), /Max-Age=0/);
});

test("auth forms accept privacy webviews that omit navigation origin headers", async () => {
  let calls = 0;
  const env = environment(async (url) => {
    calls += 1;
    assert.match(String(url), /accounts:sendOobCode/);
    return Response.json({ email: "admin@example.com" });
  });
  const response = await handleRequest(new Request("https://pulse.example/auth/recover", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", origin: "null" },
    body: new URLSearchParams({ email: "admin@example.com" }),
  }), env);
  assert.equal(response.status, 200);
  assert.equal(calls, 1);
});

test("auth forms still reject an explicit foreign origin", async () => {
  let calls = 0;
  const env = environment(async () => { calls += 1; return new Response(); });
  const response = await handleRequest(new Request("https://pulse.example/auth/recover", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://evil.example" },
    body: new URLSearchParams({ email: "admin@example.com" }),
  }), env);
  assert.equal(response.status, 403);
  assert.equal(calls, 0);
});

test("authenticated proxy hides both session and private origin token", async () => {
  const env = environment(async (url, options) => {
    assert.equal(String(url), "https://private-backend.example.com/api/monitors");
    assert.equal(options.headers.get("cookie"), null);
    assert.equal(options.headers.get("authorization"), null);
    assert.equal(options.headers.get("OAI-Sites-Authorization"), "Bearer private-origin-token");
    return new Response(JSON.stringify({ link: "https://private-backend.example.com/api/evidence/1" }), {
      headers: {
        "content-type": "application/json",
        "set-cookie": "upstream=blocked",
      },
    });
  });
  const login = await handleRequest(formRequest("/auth/login", {
    email: "admin@example.com",
    password: "correct-password",
  }), {
    ...env,
    __FETCH__: async (url, options) => {
      if (String(url).includes("signInWithPassword")) {
        return Response.json({ idToken: env.idToken, refreshToken: "refresh-token" });
      }
      return env.__FETCH__(url, options);
    },
  });
  const cookie = login.headers.get("set-cookie").split(";", 1)[0];
  const response = await handleRequest(new Request("https://pulse.example/api/monitors", {
    headers: { cookie, authorization: "attacker-value" },
  }), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
  assert.deepEqual(await response.json(), { link: "https://pulse.example/api/evidence/1" });
});

test("the gateway never forwards an upstream ChatGPT sign-in redirect", async () => {
  const env = environment(async () => new Response(null, {
    status: 302,
    headers: { location: "https://private-backend.example.com/signin-with-chatgpt" },
  }));
  const now = Date.now();
  const payload = {
    v: 1,
    uid: "admin-uid",
    email: "admin@example.com",
    refreshToken: "refresh-token",
    idToken: env.idToken,
    issuedAt: now,
    idTokenExp: now + 3_500_000,
    absoluteExpiresAt: now + 86_400_000,
  };
  const cookie = await encryptSession(payload, env.SESSION_ENCRYPTION_KEY);
  const response = await handleRequest(new Request("https://pulse.example/", {
    headers: { cookie: `tp_session=${cookie}` },
  }), env);
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /signin-with-chatgpt/);
});

test("authenticated write requests reject a cross-site origin", async () => {
  const env = environment(async () => new Response("should not run"));
  const now = Date.now();
  const cookie = await encryptSession({
    v: 1,
    uid: "admin-uid",
    email: "admin@example.com",
    refreshToken: "refresh-token",
    idToken: env.idToken,
    issuedAt: now,
    idTokenExp: now + 3_500_000,
    absoluteExpiresAt: now + 86_400_000,
  }, env.SESSION_ENCRYPTION_KEY);
  const response = await handleRequest(new Request("https://pulse.example/api/monitors", {
    method: "POST",
    headers: { cookie: `tp_session=${cookie}`, origin: "https://evil.example" },
    body: "{}",
  }), env);
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "invalid_origin" });
});

test("a revoked Firebase refresh token clears the long-lived session", async () => {
  const env = environment(async (url) => {
    assert.match(String(url), /securetoken\.googleapis\.com/);
    return Response.json({ error: { message: "TOKEN_EXPIRED" } }, { status: 400 });
  });
  const now = Date.now();
  const cookie = await encryptSession({
    v: 1,
    uid: "admin-uid",
    email: "admin@example.com",
    refreshToken: "revoked-refresh-token",
    idToken: env.idToken,
    issuedAt: now - 3_600_000,
    idTokenExp: now - 1,
    absoluteExpiresAt: now + 86_400_000,
  }, env.SESSION_ENCRYPTION_KEY);
  const response = await handleRequest(new Request("https://pulse.example/api/monitors", {
    headers: { cookie: `tp_session=${cookie}` },
  }), env);
  assert.equal(response.status, 401);
  assert.match(response.headers.get("set-cookie"), /Max-Age=0/);
});
