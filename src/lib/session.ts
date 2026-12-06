import type { Env } from "./env";
import { randomToken, sha256Hex } from "./crypto";
import type { LocalUser } from "./types";

const SESSION_COOKIE = "session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/** Create a session row and return the Set-Cookie header. */
export async function createSession(
  env: Env,
  db: D1Database,
  user: LocalUser
): Promise<string> {
  const token = await randomToken(32);
  const tokenHash = await sha256Hex(token);
  const expires = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  await db
    .prepare("INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (?, ?, ?)")
    .bind(user.id, tokenHash, expires)
    .run();
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.floor(
    SESSION_TTL_MS / 1000
  )}`;
}

/** Resolve the current user from the session cookie, or null. */
export async function resolveSession(
  db: D1Database,
  cookieHeader: string | null | undefined
): Promise<LocalUser | null> {
  if (!cookieHeader) return null;
  const token = readCookie(cookieHeader, SESSION_COOKIE);
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await db
    .prepare(
      `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND datetime(s.expires_at) > datetime('now')`
    )
    .bind(tokenHash)
    .first<LocalUser>();
  return row ?? null;
}

/** Delete the current session (logout). */
export async function destroySession(
  db: D1Database,
  cookieHeader: string | null | undefined
): Promise<void> {
  if (!cookieHeader) return;
  const token = readCookie(cookieHeader, SESSION_COOKIE);
  if (!token) return;
  const tokenHash = await sha256Hex(token);
  await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(tokenHash).run();
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function readCookie(cookieHeader: string, name: string): string | null {
  const cookies = cookieHeader.split(";").map((c) => c.trim());
  const match = cookies.map((c) => c.match(/^([^=]+)=(.*)$/)).find((m) => m && m[1] === name);
  return match ? match[2] : null;
}
