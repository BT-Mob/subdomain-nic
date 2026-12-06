export interface Env {
  DB: D1Database;

  // OIDC
  OIDC_ISSUER: string;
  OIDC_AUTHORIZE_ENDPOINT: string;
  OIDC_TOKEN_ENDPOINT: string;
  OIDC_USERINFO_ENDPOINT: string;
  OIDC_CLIENT_ID: string;
  OIDC_CLIENT_SECRET: string;
  OIDC_REDIRECT_URI: string;

  // Admin
  ADMIN_PASSWORD: string;

  // Session / cookie signing
  COOKIE_SECRET: string;

  // Cloudflare DNS runtime API
  CF_API_TOKEN: string;
  CF_ZONE_ID: string;

  // Non-secret vars
  BASE_DOMAIN: string;
  PROVIDER_NAME: string;
  SITE_NAME: string;
  GRACE_DAYS: string;
  NEW_USER_POINTS: string;
  INVITE_REWARD_POINTS: string;
  CHECKIN_BASE_POINTS: string;
  REGISTER_COST_POINTS: string;
  RENEW_COST_PER_DAY: string;
}

export function num(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
