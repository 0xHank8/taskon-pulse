export const SESSION_COOKIE = "tp_session";
export const SESSION_VERSION = 1;
export const SESSION_MAX_AGE_SECONDS = 90 * 24 * 60 * 60;
export const TOKEN_REFRESH_MARGIN_SECONDS = 5 * 60;
export const SESSION_AAD = "taskon-pulse/session/v1";

export const PUBLIC_GET_ROUTES = new Set([
  "/login",
  "/recover",
  "/auth/action",
  "/health",
]);

export const PUBLIC_POST_ROUTES = new Set([
  "/auth/login",
  "/auth/logout",
  "/auth/recover",
  "/auth/reset",
]);

export const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
