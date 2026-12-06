import type { Env } from "../env";

export interface OidcProfile {
  subject: string;
  nickname: string | null;
  avatarUrl: string | null;
  email: string | null;
  emailVerified: boolean;
  raw: Record<string, unknown>;
}

/** Fetch UserInfo with the access token and map provider claims to local fields. */
export async function fetchUserInfo(env: Env, accessToken: string): Promise<OidcProfile> {
  const res = await fetch(env.OIDC_USERINFO_ENDPOINT, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`UserInfo failed: ${res.status} ${text}`);
  }
  const raw = (await res.json()) as Record<string, unknown>;

  const subject = str(raw.sub) ?? str(raw.user_id) ?? str(raw.id);
  if (!subject) throw new Error("UserInfo missing stable subject (sub)");

  const nickname =
    str(raw.name) ?? str(raw.nickname) ?? str(raw.preferred_username) ?? str(raw.username);
  const avatarUrl = str(raw.picture) ?? str(raw.avatar) ?? str(raw.avatar_url);
  const email = str(raw.email);
  const emailVerified =
    raw.email_verified === true || raw.email_verified === "true" || raw.email_verified === 1;

  return { subject, nickname, avatarUrl, email, emailVerified, raw };
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}
