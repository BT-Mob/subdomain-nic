import type { Env } from "./env";
import { num } from "./env";
import { randomToken } from "./crypto";

/** Generate a short human-friendly invite code. */
export async function newInviteCode(): Promise<string> {
  const token = await randomToken(6);
  return token.replace(/-/g, "").replace(/_/g, "").slice(0, 8).toUpperCase();
}

/** Resolve an invite code to an inviter user row, or null. */
export async function findInviterByCode(
  db: D1Database,
  code: string
): Promise<{ id: number } | null> {
  const row = await db
    .prepare("SELECT id FROM users WHERE invite_code = ? AND status = 'active'")
    .bind(code.toUpperCase())
    .first<{ id: number }>();
  return row ?? null;
}

/**
 * Bind an invitee to an inviter at first login. Reward is paid later (see
 * settleInviteReward) to avoid self-serve invite farming.
 */
export async function bindInvite(
  db: D1Database,
  inviteeId: number,
  inviterId: number
): Promise<void> {
  if (inviteeId === inviterId) return;
  await db
    .prepare(
      `INSERT OR IGNORE INTO invite_claims (inviter_id, invitee_id, reward_paid)
       VALUES (?, ?, 0)`
    )
    .bind(inviterId, inviteeId)
    .run();
  await db
    .prepare("UPDATE users SET invited_by = ? WHERE id = ? AND invited_by IS NULL")
    .bind(inviterId, inviteeId)
    .run();
}

/** Pay the invite reward to the inviter once, after the invitee reaches a milestone. */
export async function settleInviteReward(
  env: Env,
  db: D1Database,
  inviteeId: number
): Promise<void> {
  const claim = await db
    .prepare(
      `SELECT id, inviter_id FROM invite_claims
       WHERE invitee_id = ? AND reward_paid = 0`
    )
    .bind(inviteeId)
    .first<{ id: number; inviter_id: number }>();
  if (!claim) return;

  const reward = num(env.INVITE_REWARD_POINTS, 20);
  const inviter = await db
    .prepare("SELECT id, points FROM users WHERE id = ?")
    .bind(claim.inviter_id)
    .first<{ id: number; points: number }>();
  if (!inviter) return;

  const newBalance = inviter.points + reward;
  await db
    .prepare("UPDATE users SET points = ? WHERE id = ?")
    .bind(newBalance, inviter.id)
    .run();
  await db
    .prepare(
      `INSERT INTO point_transactions (user_id, delta, balance_after, reason, ref_type, ref_id)
       VALUES (?, ?, ?, 'invite', 'invite_claim', ?)`
    )
    .bind(inviter.id, reward, newBalance, claim.id)
    .run();
  await db
    .prepare(
      `UPDATE invite_claims SET reward_paid = 1, paid_at = datetime('now') WHERE id = ?`
    )
    .bind(claim.id)
    .run();
}
