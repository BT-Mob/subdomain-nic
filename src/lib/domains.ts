import type { Env } from "./env";
import { num } from "./env";
import { isValidPrefix, normalizePrefix } from "./validators";
import { createRecord, deleteRecord } from "./cf-api";
import type { DomainRow, RecordRow, NsRow } from "../routes/domains";

export function fqdnOf(env: Env, prefix: string): string {
  return `${prefix}.${env.BASE_DOMAIN}`.toLowerCase();
}

/** Register a subdomain. Creates local row first, then Cloudflare records are
 * provisioned per mode by the caller. Returns the new domain row. */
export async function createDomain(
  env: Env,
  db: D1Database,
  ownerId: number,
  prefixRaw: string,
  mode: "record" | "delegated",
  planDays: number
): Promise<DomainRow> {
  const prefix = normalizePrefix(prefixRaw);
  if (!isValidPrefix(prefix)) throw new Error("invalid reserved or malformed prefix");

  const fqdn = fqdnOf(env, prefix);
  const dup = await db.prepare("SELECT id FROM domains WHERE fqdn = ?").bind(fqdn).first();
  if (dup) throw new Error("subdomain already taken");

  const now = Date.now();
  const expires = new Date(now + planDays * 86400_000).toISOString();

  const insert = await db
    .prepare(
      `INSERT INTO domains (owner_id, prefix, fqdn, mode, status, plan_days, expires_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?)`
    )
    .bind(ownerId, prefix, fqdn, mode, planDays, expires)
    .run();

  return (await db.prepare("SELECT * FROM domains WHERE id = ?").bind(Number(insert.meta.last_row_id)).first<DomainRow>())!;
}

/** Provision ordinary Cloudflare records for a record-mode domain. */
export async function syncRecordsToCf(
  env: Env,
  db: D1Database,
  domain: DomainRow
): Promise<void> {
  const records = await db.prepare(
    "SELECT * FROM dns_records WHERE domain_id = ? AND status = 'active'"
  ).bind(domain.id).all<RecordRow>();

  for (const rec of records.results) {
    if (rec.cf_record_id) continue; // already synced
    const name = rec.record_name === "@" ? domain.fqdn : `${rec.record_name}.${domain.fqdn}`;
    const cfId = await createRecord(env, {
      type: rec.type,
      name,
      content: rec.content,
      ttl: rec.ttl,
      proxied: rec.proxied === 1,
    });
    await db.prepare("UPDATE dns_records SET cf_record_id = ? WHERE id = ?").bind(cfId, rec.id).run();
  }
}

/** Provision NS records for a delegated-mode domain. */
export async function syncNsToCf(env: Env, db: D1Database, domain: DomainRow): Promise<void> {
  const nss = await db.prepare(
    "SELECT * FROM delegated_ns WHERE domain_id = ?"
  ).bind(domain.id).all<NsRow>();

  for (const ns of nss.results) {
    if (ns.cf_record_id) continue;
    const cfId = await createRecord(env, {
      type: "NS",
      name: domain.fqdn,
      content: ns.ns_host,
      ttl: 300,
      proxied: false,
    });
    await db.prepare("UPDATE delegated_ns SET cf_record_id = ? WHERE id = ?").bind(cfId, ns.id).run();
  }
}

/** Delete every Cloudflare record/NS belonging to a domain, then remove local rows. */
export async function releaseDomain(env: Env, db: D1Database, domain: DomainRow): Promise<void> {
  const records = await db.prepare(
    "SELECT * FROM dns_records WHERE domain_id = ?"
  ).bind(domain.id).all<RecordRow>();
  for (const rec of records.results) {
    if (rec.cf_record_id) {
      try { await deleteRecord(env, rec.cf_record_id); } catch (e) { console.error("delete record", e); }
    }
  }
  const nss = await db.prepare("SELECT * FROM delegated_ns WHERE domain_id = ?").bind(domain.id).all<NsRow>();
  for (const ns of nss.results) {
    if (ns.cf_record_id) {
      try { await deleteRecord(env, ns.cf_record_id); } catch (e) { console.error("delete ns", e); }
    }
  }
  await db.prepare("DELETE FROM dns_records WHERE domain_id = ?").bind(domain.id).run();
  await db.prepare("DELETE FROM delegated_ns WHERE domain_id = ?").bind(domain.id).run();
  await db.prepare("UPDATE domains SET status = 'released', updated_at = datetime('now') WHERE id = ?")
    .bind(domain.id).run();
}

/** Extend expiry on renewal. Returns new expiry ISO string. */
export function extendExpiry(currentExpires: string, planDays: number): string {
  const base = Date.now() > new Date(currentExpires).getTime() ? Date.now() : new Date(currentExpires).getTime();
  return new Date(base + planDays * 86400_000).toISOString();
}

export function graceDays(env: Env): number {
  return num(env.GRACE_DAYS, 7);
}
