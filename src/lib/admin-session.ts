import type { Env } from "./env";
import { sign, verify, timingSafeEqual } from "./crypto";
import { readCookie } from "./session";

const ADMIN_COOKIE = "admin_session";
const ADMIN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

interface AdminClaims {
  role: "admin";
  exp: number;
}

/** Verify the submitted password against ADMIN_PASSWORD in constant time. */
export function checkAdminPassword(env: Env, password: string): boolean {
  if (!env.ADMIN_PASSWORD) return false;
  return timingSafeEqual(password, env.ADMIN_PASSWORD);
}

/** Issue a signed admin cookie after a successful password check. */
export async function createAdminCookie(env: Env): Promise<string> {
  const claims: AdminClaims = { role: "admin", exp: Date.now() + ADMIN_TTL_MS };
  const signed = await sign(JSON.stringify(claims), env.COOKIE_SECRET);
  return `${ADMIN_COOKIE}=${encodeURIComponent(signed)}; Path=/admin; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.floor(
    ADMIN_TTL_MS / 1000
  )}`;
}

/** Return true when the request carries a valid, unexpired admin cookie. */
export async function isAdminAuthed(
  env: Env,
  cookieHeader: string | null | undefined
): Promise<boolean> {
  if (!cookieHeader) return false;
  const raw = readCookie(cookieHeader, ADMIN_COOKIE);
  if (!raw) return false;
  const payload = await verify(decodeURIComponent(raw), env.COOKIE_SECRET);
  if (!payload) return false;
  let claims: AdminClaims;
  try {
    claims = JSON.parse(payload);
  } catch {
    return false;
  }
  return claims.role === "admin" && claims.exp > Date.now();
}

export function clearAdminCookie(): string {
  return `${ADMIN_COOKIE}=; Path=/admin; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}
