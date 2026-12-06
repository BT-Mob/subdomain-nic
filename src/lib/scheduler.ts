import type { Env } from "./env";
import { graceDays, releaseDomain } from "./domains";
import type { DomainRow } from "../routes/domains";

/**
 * Daily scheduled scan:
 * 1. Active domains past expiry -> move to grace, set grace_until.
 * 2. Domains past grace_until -> release: delete CF records/NS, free the prefix.
 */
export async function scanDomains(env: Env): Promise<void> {
  const db = env.DB;
  const graceMs = graceDays(env) * 86400_000;
  const now = Date.now();

  // Active -> grace.
  const active = await db.prepare(
    "SELECT * FROM domains WHERE status = 'active' AND datetime(expires_at) <= datetime('now')"
  ).all<DomainRow>();
  for (const d of active.results) {
    const graceUntil = new Date(new Date(d.expires_at).getTime() + graceMs).toISOString();
    await db.prepare(
      "UPDATE domains SET status = 'grace', grace_until = ?, updated_at = datetime('now') WHERE id = ?"
    ).bind(graceUntil, d.id).run();
  }

  // Grace -> release.
  const expired = await db.prepare(
    "SELECT * FROM domains WHERE status = 'grace' AND datetime(grace_until) <= datetime('now')"
  ).all<DomainRow>();
  for (const d of expired.results) {
    await releaseDomain(env, db, d);
  }

  // Prune expired sessions.
  await db.prepare("DELETE FROM sessions WHERE datetime(expires_at) <= datetime('now')").run();

  console.log(`scan complete: ${active.results.length} to grace, ${expired.results.length} released`);
  void now;
}
