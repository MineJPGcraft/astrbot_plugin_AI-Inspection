import type { Context } from "hono";
import type { Env } from "./types";

const encoder = new TextEncoder();
const SESSION_COOKIE_NAME = "ai_insp_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60_000;

export function timingSafeEqual(a: string, b: string): boolean {
  const bytesA = encoder.encode(a);
  const bytesB = encoder.encode(b);
  const len = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < len; i++) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
  }
  return diff === 0;
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str: string): Uint8Array | null {
  try {
    const padded =
      str.replace(/-/g, "+").replace(/_/g, "/") +
      "=".repeat((4 - (str.length % 4)) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function getSigningSecret(env: Env): string {
  const s = (env.SESSION_SECRET || env.ADMIN_PASSWORD || "").trim();
  return s ? `ai-inspection-session:${s}` : "";
}

async function hmacSign(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
  return toBase64Url(new Uint8Array(sig));
}

export async function createSessionToken(
  env: Env,
  nowMs = Date.now()
): Promise<string> {
  const secret = getSigningSecret(env);
  if (!secret) {
    throw new Error("未配置 ADMIN_PASSWORD");
  }
  const payload = JSON.stringify({ sub: "admin", exp: nowMs + SESSION_TTL_MS });
  const encoded = toBase64Url(encoder.encode(payload));
  const sig = await hmacSign(secret, encoded);
  return `${encoded}.${sig}`;
}

export async function verifySessionToken(
  env: Env,
  token: string,
  nowMs = Date.now()
): Promise<boolean> {
  const secret = getSigningSecret(env);
  if (!secret || !token) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;
  const expected = await hmacSign(secret, encoded);
  if (!timingSafeEqual(sig, expected)) return false;

  const bytes = fromBase64Url(encoded);
  if (!bytes) return false;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as {
      sub?: string;
      exp?: number;
    };
    return parsed.sub === "admin" && typeof parsed.exp === "number" && parsed.exp > nowMs;
  } catch {
    return false;
  }
}

function readCookie(cookieHeader: string | undefined, name: string): string {
  if (!cookieHeader) return "";
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return "";
}

export function buildSessionCookieHeader(
  token: string,
  isSecure: boolean
): string {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (isSecure) parts.push("Secure");
  return parts.join("; ");
}

export function buildClearSessionCookieHeader(isSecure: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (isSecure) parts.push("Secure");
  return parts.join("; ");
}

export async function isAdminAuthenticated(
  c: Context<{ Bindings: Env }>,
  nowMs = Date.now()
): Promise<boolean> {
  const adminPassword = String(c.env.ADMIN_PASSWORD ?? "").trim();
  if (!adminPassword) return false;

  const authHeader = c.req.header("Authorization") ?? "";
  if (authHeader.startsWith("Bearer ")) {
    const bearer = authHeader.slice(7).trim();
    if (bearer && timingSafeEqual(bearer, adminPassword)) {
      return true;
    }
  }

  const cookieVal = readCookie(c.req.header("Cookie"), SESSION_COOKIE_NAME);
  if (cookieVal) {
    return verifySessionToken(c.env, cookieVal, nowMs);
  }
  return false;
}

export function isCronAuthorized(c: Context<{ Bindings: Env }>): {
  configured: boolean;
  authorized: boolean;
} {
  const cronSecret = String(c.env.CRON_SECRET ?? "").trim();
  if (!cronSecret) {
    return { configured: false, authorized: false };
  }
  const authHeader = c.req.header("Authorization") ?? "";
  const headerToken =
    (authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "") ||
    (c.req.header("X-Cron-Secret") ?? "").trim() ||
    (c.req.query("token") ?? "").trim();
  if (!headerToken) {
    return { configured: true, authorized: false };
  }
  return {
    configured: true,
    authorized: timingSafeEqual(headerToken, cronSecret),
  };
}
