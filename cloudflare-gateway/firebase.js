const IDENTITY_BASE = "https://identitytoolkit.googleapis.com/v1";
const SECURE_TOKEN_BASE = "https://securetoken.googleapis.com/v1";

export class FirebaseRequestError extends Error {
  constructor(code, status = 400) {
    super(code || "FIREBASE_REQUEST_FAILED");
    this.name = "FirebaseRequestError";
    this.code = code || "FIREBASE_REQUEST_FAILED";
    this.status = status;
  }
}

function fetcher(env) {
  return typeof env.__FETCH__ === "function" ? env.__FETCH__ : fetch;
}

async function postJson(env, url, body) {
  let response;
  try {
    response = await fetcher(env)(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw new FirebaseRequestError("AUTH_SERVICE_UNAVAILABLE", 503);
  }

  let data = {};
  try {
    data = await response.json();
  } catch {
    if (!response.ok) throw new FirebaseRequestError("AUTH_SERVICE_UNAVAILABLE", 503);
  }

  if (!response.ok) {
    const code = String(data?.error?.message || "FIREBASE_REQUEST_FAILED").split(" : ")[0];
    throw new FirebaseRequestError(code, response.status);
  }
  return data;
}

function identityUrl(env, operation) {
  if (!env.FIREBASE_API_KEY) throw new FirebaseRequestError("AUTH_NOT_CONFIGURED", 503);
  return `${IDENTITY_BASE}/accounts:${operation}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
}

export async function signInWithPassword(env, email, password) {
  return postJson(env, identityUrl(env, "signInWithPassword"), {
    email,
    password,
    returnSecureToken: true,
  });
}

export async function refreshFirebaseToken(env, refreshToken) {
  if (!env.FIREBASE_API_KEY) throw new FirebaseRequestError("AUTH_NOT_CONFIGURED", 503);
  const url = `${SECURE_TOKEN_BASE}/token?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
  let response;
  try {
    response = await fetcher(env)(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken }),
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw new FirebaseRequestError("AUTH_SERVICE_UNAVAILABLE", 503);
  }

  let data = {};
  try {
    data = await response.json();
  } catch {
    throw new FirebaseRequestError("AUTH_SERVICE_UNAVAILABLE", 503);
  }
  if (!response.ok) {
    throw new FirebaseRequestError(data?.error?.message || "TOKEN_REFRESH_FAILED", response.status);
  }
  return data;
}

export async function sendPasswordReset(env, email, continueUrl) {
  return postJson(env, identityUrl(env, "sendOobCode"), {
    requestType: "PASSWORD_RESET",
    email,
    continueUrl,
    canHandleCodeInApp: true,
  });
}

export async function verifyPasswordResetCode(env, oobCode) {
  return postJson(env, identityUrl(env, "resetPassword"), { oobCode });
}

export async function confirmPasswordReset(env, oobCode, newPassword) {
  return postJson(env, identityUrl(env, "resetPassword"), { oobCode, newPassword });
}
