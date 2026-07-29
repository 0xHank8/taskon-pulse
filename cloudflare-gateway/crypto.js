import { SESSION_AAD } from "./constants.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function bytesToBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

export function base64UrlToBytes(value) {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = `${normalized}${"=".repeat((4 - (normalized.length % 4)) % 4)}`;
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function keyBytes(value) {
  const trimmed = String(value || "").trim();
  if (/^[a-f0-9]{64}$/iu.test(trimmed)) {
    return Uint8Array.from(trimmed.match(/.{2}/gu), (pair) => Number.parseInt(pair, 16));
  }
  const bytes = base64UrlToBytes(trimmed);
  if (bytes.byteLength !== 32) throw new Error("SESSION_ENCRYPTION_KEY must contain 32 bytes");
  return bytes;
}

async function importKey(value, usage) {
  return crypto.subtle.importKey("raw", keyBytes(value), { name: "AES-GCM" }, false, usage);
}

export async function encryptSession(payload, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await importKey(secret, ["encrypt"]);
  const plaintext = encoder.encode(JSON.stringify(payload));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(SESSION_AAD) },
    key,
    plaintext,
  );
  return `${bytesToBase64Url(iv)}.${bytesToBase64Url(new Uint8Array(ciphertext))}`;
}

async function decryptWithKey(value, secret) {
  const [ivValue, ciphertextValue, extra] = String(value || "").split(".");
  if (!ivValue || !ciphertextValue || extra) throw new Error("Invalid session cookie");
  const key = await importKey(secret, ["decrypt"]);
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: base64UrlToBytes(ivValue),
      additionalData: encoder.encode(SESSION_AAD),
    },
    key,
    base64UrlToBytes(ciphertextValue),
  );
  return JSON.parse(decoder.decode(plaintext));
}

export async function decryptSession(value, currentSecret, previousSecret = "") {
  try {
    return { payload: await decryptWithKey(value, currentSecret), rotated: false };
  } catch (currentError) {
    if (!previousSecret) throw currentError;
    return { payload: await decryptWithKey(value, previousSecret), rotated: true };
  }
}

export async function sha256Base64Url(value) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(String(value)));
  return bytesToBase64Url(new Uint8Array(digest));
}

export function decodeJwtPayload(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new Error("Invalid Firebase ID token");
  return JSON.parse(decoder.decode(base64UrlToBytes(parts[1])));
}
