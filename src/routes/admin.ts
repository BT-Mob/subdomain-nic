import { Hono, type Context } from "hono";
import type { Env } from "../lib/env";
import { requireAdminApi } from "../lib/middleware";
import { releaseDomain } from "../lib/domains";
import type { DomainRow } from "./domains";

type Ctx = Context<{ Bindings: Env }>;

export const adminRoutes = new Hono<{ Bindings: Env }>();
adminRoutes.use("/*", (c, next) => requireAdminApi(c, next));

// List users with aggregate counts.
adminRoutes.get("/users", async (c) => {
  const users = await c.env.DB.prepare(
    `SELECT u.id, u.nickname, u.email, u.points, u.status, u.invite_code, u.created_at, u.last_login_at,
            (SELECT COUNT(*) FROM domains d WHERE d.owner_id = u.id) AS domain_count
     FROM users u ORDER BY u.id DESC LIMIT 200`
  ).all();
  return c.json({ users: users.results });
});

// List all domains.
adminRoutes.get("/domains", async (c) => {
  const domains = await c.env.DB.prepare(
    `SELECT d.*, u.nickname AS owner_name, u.email AS owner_email
     FROM domains d JOIN users u ON u.id = d.owner_id
     ORDER BY d.id DESC LIMIT 300`
  ).all();
  return c.json({ domains: domains.results });
});

// Adjust a user's points (admin).
adminRoutes.post("/users/:id/points", async (c) => {
  const body = await c.req.json<{ delta?: number; reason?: string }>();
  const userId = Number(c.req.param("id"));
  const delta = Math.trunc(Number(body.delta ?? 0));
  if (!delta) return c.json({ error: "delta required" }, 400);

  const user = await c.env.DB.prepare("SELECT id, points FROM users WHERE id = ?").bind(userId).first<{ id: number; points: number }>();
  if (!user) return c.json({ error: "user not found" }, 404);

  const newBalance = user.points + delta;
  if (newBalance < 0) return c.json({ error: "balance would go negative" }, 400);
  await c.env.DB.prepare("UPDATE users SET points = ? WHERE id = ?").bind(newBalance, userId).run();
  await c.env.DB.prepare(
    `INSERT INTO point_transactions (user_id, delta, balance_after, reason) VALUES (?, ?, ?, 'admin_adjust')`
  ).bind(userId, delta, newBalance).run();

  await audit(c, "points_adjust", `user=${userId} delta=${delta}`);
  return c.json({ ok: true, balance: newBalance });
});

// Ban / reactivate a user.
adminRoutes.post("/users/:id/status", async (c) => {
  const body = await c.req.json<{ status?: string }>();
  const userId = Number(c.req.param("id"));
  const status = body.status === "banned" ? "banned" : "active";
  await c.env.DB.prepare("UPDATE users SET status = ? WHERE id = ?").bind(status, userId).run();
  await audit(c, "user_status", `user=${userId} status=${status}`);
  return c.json({ ok: true });
});

// Force release a domain from the admin panel.
adminRoutes.delete("/domains/:id", async (c) => {
  const domain = await c.env.DB.prepare("SELECT * FROM domains WHERE id = ?")
    .bind(Number(c.req.param("id"))).first<DomainRow>();
  if (!domain) return c.json({ error: "not found" }, 404);
  await releaseDomain(c.env, c.env.DB, domain);
  await audit(c, "domain_release", `domain=${domain.fqdn}`);
  return c.json({ ok: true });
});

// Announcement / settings get.
adminRoutes.get("/settings", async (c) => {
  const rows = await c.env.DB.prepare("SELECT key, value FROM settings").all();
  return c.json({ settings: rows.results });
});

// Announcement / settings set.
adminRoutes.put("/settings", async (c) => {
  const body = await c.req.json<{ key: string; value: string }>();
  await c.env.DB.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).bind(body.key, body.value).run();
  return c.json({ ok: true });
});

// Audit log.
adminRoutes.get("/audit", async (c) => {
  const rows = await c.env.DB.prepare(
    "SELECT action, detail, created_at FROM admin_audit_log ORDER BY id DESC LIMIT 200"
  ).all();
  return c.json({ log: rows.results });
});

async function audit(c: Ctx, action: string, detail: string): Promise<void> {
  await c.env.DB.prepare(
    "INSERT INTO admin_audit_log (action, detail) VALUES (?, ?)"
  ).bind(action, detail).run();
}
