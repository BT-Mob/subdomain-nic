import { encodeBase64Url } from "../encoding";

const encoder = new TextEncoder();

export interface PkcePair {
  verifier: string;
  challenge: string;
}

/** Generate a PKCE code verifier and its S256 challenge. */
export async function createPkce(): Promise<PkcePair> {
  const verifierBytes = new Uint8Array(64);
  crypto.getRandomValues(verifierBytes);
  const verifier = encodeBase64Url(verifierBytes);
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(verifier));
  const challenge = encodeBase64Url(new Uint8Array(digest));
  return { verifier, challenge };
}

/** Random URL-safe state value for CSRF protection. */
export async function randomState(): Promise<string> {
  const buf = new Uint8Array(32);
  crypto.getRandomValues(buf);
  return encodeBase64Url(buf);
}
