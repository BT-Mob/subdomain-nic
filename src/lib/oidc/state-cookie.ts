import { sign, verify } from "../crypto";

export interface OidcState {
  state: string;
  verifier: string;
  invite?: string;
  next?: string;
  issuedAt: number;
}

const COOKIE_NAME = "oidc_state";
const TTL_MS = 10 * 60 * 1000; // 10 minutes

export function encodeStateCookie(state: OidcState, secret: string): Promise<string> {
  return sign(JSON.stringify(state), secret);
}

export async function parseStateCookieAsync(
  cookieHeader: string | null | undefined,
  secret: string
): Promise<OidcState | null> {
  if (!cookieHeader) return null;
  const cookies = cookieHeader.split(";").map((c) => c.trim());
  const raw = cookies
    .map((c) => c.match(/^([^=]+)=(.*)$/))
    .find((m) => m && m[1] === COOKIE_NAME)?.[2];
  if (!raw) return null;
  const decoded = decodeURIComponent(raw);
  const payload = await verify(decoded, secret);
  if (!payload) return null;
  let state: OidcState;
  try {
    state = JSON.parse(payload);
  } catch {
    return null;
  }
  if (Date.now() - state.issuedAt > TTL_MS) return null;
  return state;
}

export function stateCookieHeader(state: OidcState, secret: string): Promise<string> {
  return encodeStateCookie(state, secret).then((signed) => {
    const value = encodeURIComponent(signed);
    return `${COOKIE_NAME}=${value}; Path=/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=600`;
  });
}

export function clearStateCookie(): string {
  return `${COOKIE_NAME}=; Path=/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}
