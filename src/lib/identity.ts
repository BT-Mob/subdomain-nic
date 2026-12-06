import type { Env } from "./env";
import { num } from "./env";
import type { OidcProfile } from "./oidc/userinfo";
import type { LocalUser } from "./types";
import { newInviteCode, findInviterByCode, bindInvite } from "./invite";
import { addPoints } from "./points";

export type { LocalUser };

/** Find or create the local user for an OIDC profile. Returns the user row. */
export async function findOrCreateUser(
  env: Env,
  db: D1Database,
  profile: OidcProfile,
  inviteCode?: string
): Promise<{ user: LocalUser; created: boolean }> {
  const existing = await db
    .prepare(
      `SELECT u.* FROM identities i
       JOIN users u ON u.id = i.user_id
       WHERE i.provider = ? AND i.subject = ?`
    )
    .bind(env.PROVIDER_NAME, profile.subject)
    .first<LocalUser>();

  if (existing) {
    await db
      .prepare(
        `UPDATE identities SET last_login_at = datetime('now'), provider_email = ?, profile_json = ?
         WHERE provider = ? AND subject = ?`
      )
      .bind(profile.email, JSON.stringify(profile.raw), env.PROVIDER_NAME, profile.subject)
      .run();
    await db
      .prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?")
      .bind(existing.id)
      .run();
    return { user: existing, created: false };
  }

  const inviteCodeUpper = inviteCode?.trim().toUpperCase();
  let invitedBy: number | null = null;
  if (inviteCodeUpper) {
    const inviter = await findInviterByCode(db, inviteCodeUpper);
    if (inviter) invitedBy = inviter.id;
  }

  const code = await uniqueInviteCode(db);
  const insert = await db
    .prepare(
      `INSERT INTO users (nickname, avatar_url, email, email_verified, invite_code, invited_by, status)
       VALUES (?, ?, ?, ?, ?, ?, 'active')`
    )
    .bind(
      profile.nickname,
      profile.avatarUrl,
      profile.email,
      profile.emailVerified ? 1 : 0,
      code,
      invitedBy
    )
    .run();

  const userId = Number(insert.meta.last_row_id);

  await db
    .prepare(
      `INSERT INTO identities (user_id, provider, subject, provider_email, profile_json)
       VALUES (?, ?, ?, ?, ?)`
    )
    .bind(userId, env.PROVIDER_NAME, profile.subject, profile.email, JSON.stringify(profile.raw))
    .run();

  if (invitedBy) {
    await bindInvite(db, userId, invitedBy);
  }

  const bonus = num(env.NEW_USER_POINTS, 10);
  if (bonus > 0) {
    await addPoints(db, userId, bonus, "new_user");
  }

  const user = await db
    .prepare("SELECT * FROM users WHERE id = ?")
    .bind(userId)
    .first<LocalUser>();
  return { user: user!, created: true };
}

async function uniqueInviteCode(db: D1Database): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const code = await newInviteCode();
    const taken = await db.prepare("SELECT 1 FROM users WHERE invite_code = ?").bind(code).first();
    if (!taken) return code;
  }
  const code = (await newInviteCode()) + Date.now().toString(36).toUpperCase();
  return code.slice(0, 12);
}
