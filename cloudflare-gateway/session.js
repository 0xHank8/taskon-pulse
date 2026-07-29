import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  SESSION_VERSION,
  TOKEN_REFRESH_MARGIN_SECONDS,
} from "./constants.js";
import { decodeJwtPayload, decryptSession, encryptSession } from "./crypto.js";
import { refreshFirebaseToken } from "./firebase.js";

export function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

export function readCookie(request, name = SESSION_COOKIE) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    const key = part.slice(0, separator).trim();
    if (key === name) return part.slice(separator + 1).trim();
  }
  return "";
}

export function clearSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

export function validateFirebaseClaims(idToken, env, expected = {}) {
  const claims = decodeJwtPayload(idToken);
  const adminEmail = normalizeEmail(env.ADMIN_EMAIL);
  const tokenEmail = normalizeEmail(claims.email);
  const tokenUid = String(claims.user_id || claims.sub || "");
  const expectedIssuer = `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`;
  if (!env.FIREBASE_PROJECT_ID || claims.aud !== env.FIREBASE_PROJECT_ID || claims.iss !== expectedIssuer) {
    throw new Error("Firebase project mismatch");
  }
  if (!adminEmail || tokenEmail !== adminEmail || tokenUid !== String(env.ADMIN_FIREBASE_UID || "")) {
    throw new Error("Administrator mismatch");
  }
  if (claims.email_verified !== true) throw new Error("Administrator email is not verified");
  if (expected.uid && tokenUid !== expected.uid) throw new Error("Session user mismatch");
  if (expected.email && tokenEmail !== normalizeEmail(expected.email)) throw new Error("Session email mismatch");
  if (!Number.isFinite(Number(claims.exp)) || Number(claims.exp) <= Math.floor(Date.now() / 1000)) {
    throw new Error("Firebase ID token expired");
  }
  return { claims, uid: tokenUid, email: tokenEmail };
}

export function buildSession(authResult, env, now = Date.now()) {
  const { claims, uid, email } = validateFirebaseClaims(authResult.idToken, env);
  return {
    v: SESSION_VERSION,
    uid,
    email,
    refreshToken: authResult.refreshToken,
    idToken: authResult.idToken,
    issuedAt: now,
    idTokenExp: Number(claims.exp) * 1000,
    absoluteExpiresAt: now + SESSION_MAX_AGE_SECONDS * 1000,
  };
}

function validateSessionShape(session, env, now) {
  if (!session || session.v !== SESSION_VERSION) throw new Error("Unsupported session");
  if (!session.refreshToken || !session.idToken) throw new Error("Incomplete session");
  if (session.uid !== String(env.ADMIN_FIREBASE_UID || "")) throw new Error("Administrator mismatch");
  if (normalizeEmail(session.email) !== normalizeEmail(env.ADMIN_EMAIL)) throw new Error("Administrator mismatch");
  if (!Number.isFinite(session.issuedAt) || !Number.isFinite(session.absoluteExpiresAt)) throw new Error("Invalid session time");
  if (session.absoluteExpiresAt <= now || session.issuedAt > now + 60_000) throw new Error("Session expired");
}

export async function sessionCookieHeader(session, env, now = Date.now()) {
  const remaining = Math.max(0, Math.floor((session.absoluteExpiresAt - now) / 1000));
  const value = await encryptSession(session, env.SESSION_ENCRYPTION_KEY);
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${remaining}`;
}

export async function authenticateSession(request, env, now = Date.now()) {
  const cookie = readCookie(request);
  if (!cookie) return { authenticated: false, clearCookie: false };

  try {
    const decrypted = await decryptSession(
      cookie,
      env.SESSION_ENCRYPTION_KEY,
      env.SESSION_ENCRYPTION_KEY_PREVIOUS || "",
    );
    const session = decrypted.payload;
    validateSessionShape(session, env, now);

    const shouldRefresh =
      decrypted.rotated ||
      !Number.isFinite(session.idTokenExp) ||
      session.idTokenExp <= now + TOKEN_REFRESH_MARGIN_SECONDS * 1000;

    if (!shouldRefresh) {
      validateFirebaseClaims(session.idToken, env, session);
      return { authenticated: true, session, setCookie: "" };
    }

    const refreshed = await refreshFirebaseToken(env, session.refreshToken);
    const idToken = refreshed.id_token;
    const validated = validateFirebaseClaims(idToken, env, session);
    const updated = {
      ...session,
      uid: validated.uid,
      email: validated.email,
      idToken,
      refreshToken: refreshed.refresh_token || session.refreshToken,
      idTokenExp: Number(validated.claims.exp) * 1000,
    };
    return {
      authenticated: true,
      session: updated,
      setCookie: await sessionCookieHeader(updated, env, now),
    };
  } catch {
    return { authenticated: false, clearCookie: true };
  }
}
