import { encodeBase64Url, decodeBase64Url } from "./encoding";

const encoder = new TextEncoder();

/** Cryptographically secure random base64url token. */
export async function randomToken(bytes = 32): Promise<string> {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return encodeBase64Url(buf);
}

/** SHA-256 hex digest, used to store only a hash of session tokens. */
export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(input) as unknown as BufferSource
  );
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret) as unknown as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

/** Sign a string payload with HMAC-SHA256, returning `payload.signature`. */
export async function sign(payload: string, secret: string): Promise<string> {
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(payload) as unknown as BufferSource
  );
  return `${payload}.${encodeBase64Url(new Uint8Array(sig))}`;
}

/** Verify a `payload.signature` HMAC value. Returns payload when valid, else null. */
export async function verify(signed: string, secret: string): Promise<string | null> {
  const dot = signed.lastIndexOf(".");
  if (dot < 0) return null;
  const payload = signed.slice(0, dot);
  const sigB64 = signed.slice(dot + 1);
  let sig: Uint8Array;
  try {
    sig = decodeBase64Url(sigB64);
  } catch {
    return null;
  }
  const key = await hmacKey(secret);
  const ok = await crypto.subtle.verify(
    "HMAC",
    key,
    sig as unknown as BufferSource,
    encoder.encode(payload) as unknown as BufferSource
  );
  return ok ? payload : null;
}

/**
 * Constant-time comparison over equal-length buffers. Length mismatch returns
 * false without comparing bytes; secret length is not leaked through byte timing.
 */
export function timingSafeEqual(a: string, b: string): boolean {
  const ab = encoder.encode(a);
  const bb = encoder.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}
