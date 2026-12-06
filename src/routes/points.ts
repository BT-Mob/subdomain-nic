import { Hono } from "hono";
import type { Env } from "../lib/env";
import { num } from "../lib/env";
import { requireUser, currentUser } from "../lib/middleware";
import { addPoints } from "../lib/points";
import { settleInviteReward } from "../lib/invite";

export const pointsRoutes = new Hono<{ Bindings: Env }>();
pointsRoutes.use("/*", (c, next) => requireUser(c, next));

/** Current balance + profile summary. */
pointsRoutes.get("/me", async (c) => {
  const user = currentUser(c);
  const transactions = await c.env.DB.prepare(
    "SELECT delta, reason, balance_after, created_at FROM point_transactions WHERE user_id = ? ORDER BY id DESC LIMIT 50"
  ).bind(user.id).all();
  return c.json({
    user: { id: user.id, nickname: user.nickname, email: user.email, invite_code: user.invite_code, points: user.points },
    transactions: transactions.results,
  });
});

/** Daily check-in. Streak resets if yesterday was not checked in. */
pointsRoutes.post("/checkin", async (c) => {
  const user = currentUser(c);
  const day = new Date().toISOString().slice(0, 10);

  const already = await c.env.DB.prepare(
    "SELECT id FROM checkins WHERE user_id = ? AND day = ?"
  ).bind(user.id, day).first();
  if (already) return c.json({ error: "already checked in today" }, 409);

  const yesterday = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);
  const prev = await c.env.DB.prepare(
    "SELECT streak FROM checkins WHERE user_id = ? AND day = ?"
  ).bind(user.id, yesterday).first<{ streak: number }>();

  const streak = (prev?.streak ?? 0) + 1;
  const base = num(c.env.CHECKIN_BASE_POINTS, 5);
  const reward = base + Math.min(streak - 1, 5); // small streak bonus capped at +5

  await c.env.DB.prepare(
    "INSERT INTO checkins (user_id, day, streak, reward) VALUES (?, ?, ?, ?)"
  ).bind(user.id, day, streak, reward).run();

  const balance = await addPoints(c.env.DB, user.id, reward, "checkin", "checkin", null);

  // Check-in counts as the milestone that pays out pending invite rewards.
  await settleInviteReward(c.env, c.env.DB, user.id);

  return c.json({ reward, streak, balance });
});

/** Check-in history. */
pointsRoutes.get("/checkins", async (c) => {
  const user = currentUser(c);
  const rows = await c.env.DB.prepare(
    "SELECT day, streak, reward, created_at FROM checkins WHERE user_id = ? ORDER BY id DESC LIMIT 100"
  ).bind(user.id).all();
  return c.json({ checkins: rows.results });
});

/** My invite code and claimed invites. */
pointsRoutes.get("/invites", async (c) => {
  const user = currentUser(c);
  const claims = await c.env.DB.prepare(
    `SELECT c.created_at, c.reward_paid, c.paid_at, u.nickname, u.email
     FROM invite_claims c JOIN users u ON u.id = c.invitee_id
     WHERE c.inviter_id = ? ORDER BY c.id DESC`
  ).bind(user.id).all();
  return c.json({ invite_code: user.invite_code, invites: claims.results });
});

/** Manually bind an invite code after login (one-time). */
pointsRoutes.post("/invites/bind", async (c) => {
  const user = currentUser(c);
  const body = await c.req.json<{ code?: string }>();
  const code = (body.code ?? "").trim().toUpperCase();
  if (!code) return c.json({ error: "invite code required" }, 400);

  const existing = await c.env.DB.prepare(
    "SELECT 1 FROM invite_claims WHERE invitee_id = ?"
  ).bind(user.id).first();
  if (existing) return c.json({ error: "invite already bound" }, 409);

  const inviter = await c.env.DB.prepare(
    "SELECT id FROM users WHERE invite_code = ? AND status = 'active'"
  ).bind(code).first<{ id: number }>();
  if (!inviter) return c.json({ error: "invalid invite code" }, 404);
  if (inviter.id === user.id) return c.json({ error: "cannot invite yourself" }, 400);

  await c.env.DB.prepare(
    "INSERT OR IGNORE INTO invite_claims (inviter_id, invitee_id, reward_paid) VALUES (?, ?, 0)"
  ).bind(inviter.id, user.id).run();
  await c.env.DB.prepare("UPDATE users SET invited_by = ? WHERE id = ? AND invited_by IS NULL")
    .bind(inviter.id, user.id).run();

  return c.json({ ok: true });
});
