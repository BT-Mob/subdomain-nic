import { Hono } from "hono";
import type { Env } from "../lib/env";
import { createPkce, randomState } from "../lib/oidc/pkce";
import {
  stateCookieHeader,
  clearStateCookie,
  parseStateCookieAsync,
} from "../lib/oidc/state-cookie";
import { exchangeCode } from "../lib/oidc/token";
import { fetchUserInfo } from "../lib/oidc/userinfo";
import { findOrCreateUser } from "../lib/identity";
import { createSession, destroySession, clearSessionCookie } from "../lib/session";
import { settleInviteReward } from "../lib/invite";

export const authRoutes = new Hono<{ Bindings: Env }>();

// Step 1: redirect to the OIDC authorize endpoint with PKCE + state.
authRoutes.get("/login", async (c) => {
  const invite = c.req.query("invite") || undefined;
  const next = c.req.query("next") || "/";

  const { verifier, challenge } = await createPkce();
  const state = await randomState();
  const statePayload = { state, verifier, invite, next, issuedAt: Date.now() };

  const cookie = await stateCookieHeader(statePayload, c.env.COOKIE_SECRET);
  c.header("Set-Cookie", cookie);

  const params = new URLSearchParams({
    response_type: "code",
    client_id: c.env.OIDC_CLIENT_ID,
    redirect_uri: c.env.OIDC_REDIRECT_URI,
    scope: "openid profile email",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });

  return c.redirect(`${c.env.OIDC_AUTHORIZE_ENDPOINT}?${params.toString()}`, 302);
});

// Step 2: OIDC callback. Exchange code, load UserInfo, provision user, issue session.
authRoutes.get("/callback", async (c) => {
  const code = c.req.query("code");
  const state = c.req.query("state");
  const cookieHeader = c.req.header("Cookie");

  const statePayload = await parseStateCookieAsync(cookieHeader, c.env.COOKIE_SECRET);
  if (!code || !state || !statePayload || statePayload.state !== state) {
    return c.text("Invalid or expired login request", 400);
  }

  try {
    const token = await exchangeCode(c.env, code, statePayload.verifier);
    const profile = await fetchUserInfo(c.env, token.access_token);
    const { user, created } = await findOrCreateUser(
      c.env,
      c.env.DB,
      profile,
      statePayload.invite
    );

    if (user.status !== "active") {
      return c.text("Account suspended", 403);
    }

    const sessionCookie = await createSession(c.env, c.env.DB, user);
    c.header("Set-Cookie", sessionCookie);
    c.header("Set-Cookie", clearStateCookie(), { append: true });

    if (created) {
      await settleInviteReward(c.env, c.env.DB, user.id);
    }

    return c.redirect(statePayload.next || "/", 302);
  } catch (err) {
    console.error("OIDC callback error", err);
    return c.text("Login failed, please try again", 502);
  }
});

// Step 3: logout. Only ends the local session; the OP session is untouched.
authRoutes.post("/logout", async (c) => {
  await destroySession(c.env.DB, c.req.header("Cookie"));
  c.header("Set-Cookie", clearSessionCookie());
  return c.redirect("/", 302);
});
