import type { Context } from "hono";
import type { Env } from "./env";
import { resolveSession } from "./session";
import type { LocalUser } from "./types";
import { isAdminAuthed } from "./admin-session";

type Ctx = Context<{ Bindings: Env }>;

/** Require a logged-in front-end user. Attaches user to context. */
export async function requireUser(c: Ctx, next: () => Promise<void>) {
  const user = await resolveSession(c.env.DB, c.req.header("Cookie"));
  if (!user) return c.json({ error: "unauthorized" }, 401);
  if (user.status !== "active") return c.json({ error: "account suspended" }, 403);
  (c as unknown as { set: (k: string, v: unknown) => void }).set("user", user);
  await next();
}

/** Read the current user attached by requireUser. */
export function currentUser(c: Ctx): LocalUser {
  return (c as unknown as { get: (k: string) => LocalUser }).get("user");
}

/** Require a valid admin cookie (redirects to login for page routes). */
export async function requireAdmin(c: Ctx, next: () => Promise<void>) {
  const ok = await isAdminAuthed(c.env, c.req.header("Cookie"));
  if (!ok) return c.redirect("/admin/login", 302);
  await next();
}

/** Require a valid admin cookie (JSON 401 for API routes). */
export async function requireAdminApi(c: Ctx, next: () => Promise<void>) {
  const ok = await isAdminAuthed(c.env, c.req.header("Cookie"));
  if (!ok) return c.json({ error: "unauthorized" }, 401);
  await next();
}
