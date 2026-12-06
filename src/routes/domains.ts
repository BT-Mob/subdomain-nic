import { Hono } from "hono";
import type { Env } from "../lib/env";
import { num } from "../lib/env";
import { requireUser, currentUser } from "../lib/middleware";
import { debitPoints } from "../lib/points";
import {
  createDomain, syncRecordsToCf, syncNsToCf, releaseDomain, extendExpiry,
} from "../lib/domains";
import {
  isValidRecordType, isValidNsHost, validateRecordContent,
} from "../lib/validators";
import { createRecord, updateRecord, deleteRecord } from "../lib/cf-api";

export interface DomainRow {
  id: number;
  owner_id: number;
  prefix: string;
  fqdn: string;
  mode: "record" | "delegated";
  status: "active" | "grace" | "released";
  plan_days: number;
  expires_at: string;
  grace_until: string | null;
  created_at: string;
  updated_at: string;
}

export interface RecordRow {
  id: number;
  domain_id: number;
  type: string;
  record_name: string;
  content: string;
  ttl: number;
  proxied: number;
  cf_record_id: string | null;
  status: string;
}

export interface NsRow {
  id: number;
  domain_id: number;
  ns_host: string;
  cf_record_id: string | null;
}

export const domainRoutes = new Hono<{ Bindings: Env }>();
domainRoutes.use("/*", (c, next) => requireUser(c, next));

// List my domains with their records / NS.
domainRoutes.get("/", async (c) => {
  const user = currentUser(c);
  const domains = await c.env.DB.prepare(
    "SELECT * FROM domains WHERE owner_id = ? ORDER BY id DESC"
  ).bind(user.id).all<DomainRow>();

  const result = [];
  for (const d of domains.results) {
    const records = await c.env.DB.prepare(
      "SELECT id, type, record_name, content, ttl, proxied, status FROM dns_records WHERE domain_id = ?"
    ).bind(d.id).all<RecordRow>();
    const nss = await c.env.DB.prepare(
      "SELECT id, ns_host FROM delegated_ns WHERE domain_id = ?"
    ).bind(d.id).all<NsRow>();
    result.push({ ...d, records: records.results, nameservers: nss.results });
  }
  return c.json({ domains: result });
});

// Register a subdomain.
domainRoutes.post("/", async (c) => {
  const user = currentUser(c);
  const body = await c.req.json<{
    prefix?: string;
    mode?: "record" | "delegated";
    plan_days?: number;
    nameservers?: string[];
  }>();

  const mode = body.mode === "delegated" ? "delegated" : "record";
  const planDays = Math.max(1, Math.min(365, Number(body.plan_days ?? 30)));
  const registerCost = num(c.env.REGISTER_COST_POINTS, 0);

  if (mode === "delegated") {
    const nss = (body.nameservers ?? []).map((n) => n.trim().toLowerCase());
    if (nss.length < 1 || nss.length > 7) return c.json({ error: "1 to 7 nameservers required" }, 400);
    if (!nss.every(isValidNsHost)) return c.json({ error: "invalid nameserver hostname" }, 400);
  }

  let domain: DomainRow;
  try {
    domain = await createDomain(c.env, c.env.DB, user.id, body.prefix ?? "", mode, planDays);
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }

  if (registerCost > 0) {
    try {
      await debitPoints(c.env.DB, user.id, registerCost, "register", "domain", domain.id);
    } catch (e) {
      await releaseDomain(c.env, c.env.DB, domain);
      return c.json({ error: (e as Error).message }, 400);
    }
  }

  if (mode === "delegated") {
    const nss = (body.nameservers ?? []).map((n) => n.trim().toLowerCase());
    for (const host of nss) {
      await c.env.DB.prepare(
        "INSERT INTO delegated_ns (domain_id, ns_host) VALUES (?, ?)"
      ).bind(domain.id, host).run();
    }
    await syncNsToCf(c.env, c.env.DB, domain);
  }

  return c.json({ domain });
});

// Get one owned domain with children.
domainRoutes.get("/:id", async (c) => {
  const user = currentUser(c);
  const domain = await ownedDomain(c.env.DB, Number(c.req.param("id")), user.id);
  if (!domain) return c.json({ error: "not found" }, 404);
  const records = await c.env.DB.prepare(
    "SELECT id, type, record_name, content, ttl, proxied, status FROM dns_records WHERE domain_id = ?"
  ).bind(domain.id).all<RecordRow>();
  const nss = await c.env.DB.prepare(
    "SELECT id, ns_host FROM delegated_ns WHERE domain_id = ?"
  ).bind(domain.id).all<NsRow>();
  return c.json({ domain, records: records.results, nameservers: nss.results });
});

// Delete (release) a domain and its DNS records.
domainRoutes.delete("/:id", async (c) => {
  const user = currentUser(c);
  const domain = await ownedDomain(c.env.DB, Number(c.req.param("id")), user.id);
  if (!domain) return c.json({ error: "not found" }, 404);
  await releaseDomain(c.env, c.env.DB, domain);
  return c.json({ ok: true });
});

// Renew a domain using points.
domainRoutes.post("/:id/renew", async (c) => {
  const user = currentUser(c);
  const domain = await ownedDomain(c.env.DB, Number(c.req.param("id")), user.id);
  if (!domain) return c.json({ error: "not found" }, 404);
  if (domain.status === "released") return c.json({ error: "domain released" }, 400);

  const body = await c.req.json<{ days?: number }>();
  const days = Math.max(1, Math.min(365, Number(body.days ?? 30)));
  const cost = days * num(c.env.RENEW_COST_PER_DAY, 1);

  const before = domain.expires_at;
  await debitPoints(c.env.DB, user.id, cost, "renew", "domain", domain.id);
  const after = extendExpiry(before, days);

  await c.env.DB.prepare(
    "UPDATE domains SET expires_at = ?, grace_until = NULL, status = 'active', updated_at = datetime('now') WHERE id = ?"
  ).bind(after, domain.id).run();
  await c.env.DB.prepare(
    "INSERT INTO renewals (domain_id, user_id, days, cost_points, before_expires, after_expires) VALUES (?, ?, ?, ?, ?, ?)"
  ).bind(domain.id, user.id, days, cost, before, after).run();

  return c.json({ ok: true, expires_at: after, cost_points: cost });
});

// --- DNS records (record mode only) ---

domainRoutes.post("/:id/records", async (c) => {
  const user = currentUser(c);
  const domain = await ownedDomain(c.env.DB, Number(c.req.param("id")), user.id);
  if (!domain) return c.json({ error: "not found" }, 404);
  if (domain.mode !== "record") return c.json({ error: "NS delegated domain has no local records" }, 400);

  const body = await c.req.json<{
    type?: string; record_name?: string; content?: string; ttl?: number; proxied?: boolean;
  }>();
  const type = (body.type ?? "").toUpperCase();
  const recordName = (body.record_name ?? "@").trim().toLowerCase();
  const content = (body.content ?? "").trim();
  const ttl = Math.max(60, Math.min(86400, Number(body.ttl ?? 300)));
  const proxied = body.proxied === true;

  if (!isValidRecordType(type)) return c.json({ error: "unsupported record type" }, 400);
  const contentError = validateRecordContent(type, content);
  if (contentError) return c.json({ error: contentError }, 400);

  const insert = await c.env.DB.prepare(
    `INSERT INTO dns_records (domain_id, type, record_name, content, ttl, proxied)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).bind(domain.id, type, recordName, content, ttl, proxied ? 1 : 0).run();
  const recordId = Number(insert.meta.last_row_id);

  const name = recordName === "@" ? domain.fqdn : `${recordName}.${domain.fqdn}`;
  const cfId = await createRecord(c.env, { type, name, content, ttl, proxied });
  await c.env.DB.prepare("UPDATE dns_records SET cf_record_id = ? WHERE id = ?").bind(cfId, recordId).run();

  return c.json({ id: recordId, type, record_name: recordName, content, ttl, proxied });
});

domainRoutes.put("/:id/records/:recordId", async (c) => {
  const user = currentUser(c);
  const domain = await ownedDomain(c.env.DB, Number(c.req.param("id")), user.id);
  if (!domain) return c.json({ error: "not found" }, 404);
  const record = await c.env.DB.prepare(
    "SELECT * FROM dns_records WHERE id = ? AND domain_id = ?"
  ).bind(Number(c.req.param("recordId")), domain.id).first<RecordRow>();
  if (!record) return c.json({ error: "record not found" }, 404);

  const body = await c.req.json<{ content?: string; ttl?: number; proxied?: boolean; record_name?: string }>();
  const content = (body.content ?? record.content).trim();
  const recordName = (body.record_name ?? record.record_name).trim().toLowerCase();
  const ttl = Math.max(60, Math.min(86400, Number(body.ttl ?? record.ttl)));
  const proxied = body.proxied ?? record.proxied === 1;

  const contentError = validateRecordContent(record.type, content);
  if (contentError) return c.json({ error: contentError }, 400);

  const name = recordName === "@" ? domain.fqdn : `${recordName}.${domain.fqdn}`;
  if (record.cf_record_id) {
    await updateRecord(c.env, record.cf_record_id, {
      type: record.type, name, content, ttl, proxied,
    });
  }
  await c.env.DB.prepare(
    "UPDATE dns_records SET content = ?, record_name = ?, ttl = ?, proxied = ? WHERE id = ?"
  ).bind(content, recordName, ttl, proxied ? 1 : 0, record.id).run();
  return c.json({ ok: true });
});

domainRoutes.delete("/:id/records/:recordId", async (c) => {
  const user = currentUser(c);
  const domain = await ownedDomain(c.env.DB, Number(c.req.param("id")), user.id);
  if (!domain) return c.json({ error: "not found" }, 404);
  const record = await c.env.DB.prepare(
    "SELECT * FROM dns_records WHERE id = ? AND domain_id = ?"
  ).bind(Number(c.req.param("recordId")), domain.id).first<RecordRow>();
  if (!record) return c.json({ error: "record not found" }, 404);
  if (record.cf_record_id) await deleteRecord(c.env, record.cf_record_id);
  await c.env.DB.prepare("DELETE FROM dns_records WHERE id = ?").bind(record.id).run();
  return c.json({ ok: true });
});

async function ownedDomain(db: D1Database, id: number, ownerId: number): Promise<DomainRow | null> {
  return db.prepare("SELECT * FROM domains WHERE id = ? AND owner_id = ?").bind(id, ownerId).first<DomainRow>();
}
