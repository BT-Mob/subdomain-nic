import type { Env } from "./env";

const API_BASE = "https://api.cloudflare.com/client/v4";

export interface CfRecord {
  id: string;
  type: string;
  name: string;
  content: string;
  ttl: number;
  proxied?: boolean;
}

interface CfApiResult<T> {
  success: boolean;
  errors: Array<{ code: number; message: string }>;
  result: T;
}

async function cfFetch(env: Env, path: string, init?: RequestInit): Promise<CfApiResult<CfRecord>> {
  const res = await fetch(`${API_BASE}/zones/${env.CF_ZONE_ID}/dns_records${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.CF_API_TOKEN}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const json = (await res.json()) as CfApiResult<CfRecord>;
  if (!json.success) {
    throw new Error(`Cloudflare API: ${json.errors.map((e) => e.message).join("; ")}`);
  }
  return json;
}

/** Create a DNS record. Returns the Cloudflare record id. */
export async function createRecord(
  env: Env,
  params: { type: string; name: string; content: string; ttl: number; proxied: boolean }
): Promise<string> {
  const body: Record<string, unknown> = {
    type: params.type,
    name: params.name,
    content: params.content,
    ttl: params.ttl,
  };
  // Only A / AAAA / CNAME can be proxied on Cloudflare.
  if (["A", "AAAA", "CNAME"].includes(params.type)) body.proxied = params.proxied;
  const result = await cfFetch(env, "", { method: "POST", body: JSON.stringify(body) });
  return result.result.id;
}

/** Update an existing record by its Cloudflare record id. */
export async function updateRecord(
  env: Env,
  recordId: string,
  params: { type: string; name: string; content: string; ttl: number; proxied: boolean }
): Promise<void> {
  const body: Record<string, unknown> = {
    type: params.type,
    name: params.name,
    content: params.content,
    ttl: params.ttl,
  };
  if (["A", "AAAA", "CNAME"].includes(params.type)) body.proxied = params.proxied;
  await cfFetch(env, `/${recordId}`, { method: "PUT", body: JSON.stringify(body) });
}

/** Delete a record by its Cloudflare record id. */
export async function deleteRecord(env: Env, recordId: string): Promise<void> {
  await cfFetch(env, `/${recordId}`, { method: "DELETE" });
}
